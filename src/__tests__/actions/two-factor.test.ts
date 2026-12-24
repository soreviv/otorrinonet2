import { describe, it, expect, vi, beforeEach } from 'vitest'

// ─── Mocks ────────────────────────────────────────────────────────────────────

vi.mock('next/navigation', () => ({ redirect: vi.fn() }))
vi.mock('next/headers', () => ({ headers: vi.fn().mockResolvedValue(new Headers()) }))

vi.mock('@/lib/mailer', () => ({
  sendPasswordResetEmail: vi.fn().mockResolvedValue(undefined),
  sendRecoveryCodeUsedEmail: vi.fn().mockResolvedValue(undefined),
}))
vi.mock('@/lib/ntfy', () => ({ sendStaffPush: vi.fn().mockResolvedValue(undefined) }))
vi.mock('@/lib/clinic-config', () => ({ getClinicConfigFromDB: vi.fn().mockResolvedValue({}) }))
vi.mock('@/lib/audit', () => ({ logAction: vi.fn().mockResolvedValue(undefined) }))

vi.mock('@/lib/session', () => ({
  createSession: vi.fn().mockResolvedValue(undefined),
  createPendingSession: vi.fn().mockResolvedValue(undefined),
  getPendingSession: vi.fn(),
  deletePendingSession: vi.fn().mockResolvedValue(undefined),
  deleteSession: vi.fn().mockResolvedValue(undefined),
}))

vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: vi.fn().mockReturnValue({ blocked: false }),
  recordFailure: vi.fn(),
  clearRateLimit: vi.fn(),
}))

vi.mock('otplib', () => ({
  generateSecret: vi.fn().mockReturnValue('SECRET'),
  generateURI: vi.fn().mockReturnValue('otpauth://x'),
  verifySync: vi.fn(),
}))

vi.mock('bcryptjs', () => ({ default: { compare: vi.fn(), hash: vi.fn() } }))

vi.mock('@/lib/recovery-codes-store', () => ({
  issueRecoveryCodes: vi.fn().mockResolvedValue(['AAAAA-BBBBB', 'CCCCC-DDDDD']),
  consumeRecoveryCode: vi.fn(),
  countRemainingRecoveryCodes: vi.fn().mockResolvedValue(9),
  clearTwoFactor: vi.fn().mockResolvedValue(undefined),
}))

vi.mock('@/lib/dal', () => ({ verifySession: vi.fn() }))

const mockPrisma = vi.hoisted(() => ({
  staffUser: {
    findUnique: vi.fn(),
    update: vi.fn().mockResolvedValue({ sessionVersion: 3 }),
  },
}))
vi.mock('@/lib/prisma', () => ({ prisma: mockPrisma }))

import { confirmSetup2faAction, verify2faAction } from '@/app/actions/auth'
import { regenerateRecoveryCodesAction, resetMyTwoFactorAction } from '@/app/actions/seguridad'
import { resetStaffUserTwoFactor } from '@/app/actions/configuracion'
import { getPendingSession, createSession, deleteSession } from '@/lib/session'
import { checkRateLimit, recordFailure } from '@/lib/rate-limit'
import { verifySync } from 'otplib'
import bcrypt from 'bcryptjs'
import { issueRecoveryCodes, consumeRecoveryCode, clearTwoFactor } from '@/lib/recovery-codes-store'
import { sendRecoveryCodeUsedEmail } from '@/lib/mailer'
import { sendStaffPush } from '@/lib/ntfy'
import { verifySession } from '@/lib/dal'

// ─── Helpers ──────────────────────────────────────────────────────────────────

function fd(code: string): FormData {
  const f = new FormData()
  f.append('code', code)
  return f
}

const user = {
  id: 'user-1',
  email: 'doctor@ejemplo.com',
  name: 'Dr. Prueba',
  role: 'medico',
  activo: true,
  totpSecret: 'SECRET',
  totpEnabled: true,
  passwordHash: '$hash',
  sessionVersion: 3,
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(checkRateLimit).mockReturnValue({ blocked: false })
  vi.mocked(getPendingSession).mockResolvedValue({ userId: 'user-1' } as never)
  mockPrisma.staffUser.findUnique.mockResolvedValue(user)
  mockPrisma.staffUser.update.mockResolvedValue({ sessionVersion: 3 })
})

// ─── Activación de 2FA ────────────────────────────────────────────────────────

describe('confirmSetup2faAction', () => {
  it('al activar 2FA devuelve los códigos de respaldo para mostrarlos una vez', async () => {
    mockPrisma.staffUser.findUnique.mockResolvedValue({ ...user, totpEnabled: false })
    vi.mocked(verifySync).mockReturnValue({ valid: true } as never)

    const res = await confirmSetup2faAction(null, fd('123456'))

    expect(res).toEqual({ ok: true, recoveryCodes: ['AAAAA-BBBBB', 'CCCCC-DDDDD'] })
    expect(issueRecoveryCodes).toHaveBeenCalledWith('user-1')
    expect(createSession).toHaveBeenCalled()
  })

  it('código TOTP incorrecto: no crea códigos y cuenta el fallo', async () => {
    mockPrisma.staffUser.findUnique.mockResolvedValue({ ...user, totpEnabled: false })
    vi.mocked(verifySync).mockReturnValue({ valid: false } as never)

    const res = await confirmSetup2faAction(null, fd('000000'))

    expect(res).toEqual({ error: 'Código incorrecto. Intenta de nuevo.' })
    expect(issueRecoveryCodes).not.toHaveBeenCalled()
    expect(recordFailure).toHaveBeenCalledWith('2fa:user-1')
  })
})

// ─── Verificación al entrar ───────────────────────────────────────────────────

describe('verify2faAction', () => {
  it('entra con el código TOTP de la app', async () => {
    vi.mocked(verifySync).mockReturnValue({ valid: true } as never)

    const res = await verify2faAction(null, fd('123456'))

    expect(res).toEqual({ ok: true })
    expect(consumeRecoveryCode).not.toHaveBeenCalled()
    expect(createSession).toHaveBeenCalled()
  })

  it('entra con un código de respaldo válido, lo gasta y avisa por correo y push', async () => {
    vi.mocked(consumeRecoveryCode).mockResolvedValue(true)

    const res = await verify2faAction(null, fd('aaaaa-bbbbb'))

    expect(res).toEqual({ ok: true, usedRecoveryCode: true, remaining: 9 })
    expect(consumeRecoveryCode).toHaveBeenCalledWith('user-1', 'aaaaa-bbbbb')
    expect(verifySync).not.toHaveBeenCalled()
    expect(createSession).toHaveBeenCalled()
    await vi.waitFor(() => expect(sendRecoveryCodeUsedEmail).toHaveBeenCalledWith('doctor@ejemplo.com', 'Dr. Prueba', 9, {}))
    expect(sendStaffPush).toHaveBeenCalledWith(expect.objectContaining({ title: 'Inicio de sesión con código de respaldo' }))
  })

  it('rechaza un código de respaldo inválido o ya usado y cuenta el fallo', async () => {
    vi.mocked(consumeRecoveryCode).mockResolvedValue(false)

    const res = await verify2faAction(null, fd('AAAAA-BBBBB'))

    expect(res).toEqual({ error: 'Código incorrecto. Intenta de nuevo.' })
    expect(createSession).not.toHaveBeenCalled()
    expect(recordFailure).toHaveBeenCalledWith('2fa:user-1')
  })

  it('bloquea tras demasiados intentos, aunque el código sea correcto', async () => {
    vi.mocked(checkRateLimit).mockReturnValue({ blocked: true })
    vi.mocked(verifySync).mockReturnValue({ valid: true } as never)

    const res = await verify2faAction(null, fd('123456'))

    expect(res).toHaveProperty('error')
    expect(createSession).not.toHaveBeenCalled()
  })

  it('no acepta códigos de respaldo si el 2FA no está activo', async () => {
    mockPrisma.staffUser.findUnique.mockResolvedValue({ ...user, totpEnabled: false })
    vi.mocked(consumeRecoveryCode).mockResolvedValue(true)

    const res = await verify2faAction(null, fd('AAAAA-BBBBB'))

    expect(res).toHaveProperty('error')
    expect(consumeRecoveryCode).not.toHaveBeenCalled()
  })
})

// ─── Seguridad de mi cuenta ───────────────────────────────────────────────────

describe('Seguridad de mi cuenta', () => {
  beforeEach(() => {
    vi.mocked(verifySession).mockResolvedValue({ userId: 'user-1', role: 'recepcionista' } as never)
  })

  it('generar códigos nuevos exige la contraseña correcta', async () => {
    vi.mocked(bcrypt.compare).mockResolvedValue(false as never)

    const res = await regenerateRecoveryCodesAction('mala')

    expect(res).toEqual({ error: 'Contraseña incorrecta.' })
    expect(issueRecoveryCodes).not.toHaveBeenCalled()
    expect(recordFailure).toHaveBeenCalledWith('reauth:user-1')
  })

  it('con la contraseña correcta genera códigos nuevos', async () => {
    vi.mocked(bcrypt.compare).mockResolvedValue(true as never)

    const res = await regenerateRecoveryCodesAction('buena')

    expect(res).toEqual({ ok: true, recoveryCodes: ['AAAAA-BBBBB', 'CCCCC-DDDDD'] })
  })

  it('reconfigurar mi app borra el 2FA y cierra la sesión', async () => {
    vi.mocked(bcrypt.compare).mockResolvedValue(true as never)

    const res = await resetMyTwoFactorAction('buena')

    expect(res).toEqual({ ok: true })
    expect(clearTwoFactor).toHaveBeenCalledWith('user-1')
    expect(deleteSession).toHaveBeenCalled()
  })

  it('reconfigurar mi app con contraseña incorrecta no cambia nada', async () => {
    vi.mocked(bcrypt.compare).mockResolvedValue(false as never)

    await resetMyTwoFactorAction('mala')

    expect(clearTwoFactor).not.toHaveBeenCalled()
    expect(deleteSession).not.toHaveBeenCalled()
  })
})

// ─── Reinicio por el médico ───────────────────────────────────────────────────

describe('resetStaffUserTwoFactor', () => {
  it('solo el médico puede reiniciar el 2FA de otra persona', async () => {
    vi.mocked(verifySession).mockResolvedValue({ userId: 'user-2', role: 'recepcionista' } as never)
    await expect(resetStaffUserTwoFactor('user-3')).rejects.toThrow('Sin autorización')
    expect(clearTwoFactor).not.toHaveBeenCalled()
  })

  it('el médico no puede usarlo sobre su propia cuenta', async () => {
    vi.mocked(verifySession).mockResolvedValue({ userId: 'user-1', role: 'medico' } as never)
    await expect(resetStaffUserTwoFactor('user-1')).rejects.toThrow()
    expect(clearTwoFactor).not.toHaveBeenCalled()
  })

  it('el médico reinicia el 2FA de otra persona', async () => {
    vi.mocked(verifySession).mockResolvedValue({ userId: 'user-1', role: 'medico' } as never)
    mockPrisma.staffUser.findUnique.mockResolvedValue({ id: 'user-3' })

    await resetStaffUserTwoFactor('user-3')

    expect(clearTwoFactor).toHaveBeenCalledWith('user-3')
  })
})
