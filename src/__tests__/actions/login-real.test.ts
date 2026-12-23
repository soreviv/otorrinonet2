// @vitest-environment node
// 2FA con otplib, bcrypt y límite de intentos reales: solo se simulan BD, cookies y avisos.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import bcrypt from 'bcryptjs'
import { generateSecret, generateSync } from 'otplib'
import { resetRateLimitStore } from '@/lib/rate-limit'

const mocks = vi.hoisted(() => ({
  createSession: vi.fn(), createPending: vi.fn(), getPending: vi.fn(),
  prisma: { staffUser: { findUnique: vi.fn(), update: vi.fn() } },
}))
vi.mock('next/navigation', () => ({ redirect: (u: string) => { throw new Error(`REDIRECT ${u}`) } }))
vi.mock('@/lib/prisma', () => ({ prisma: mocks.prisma }))
vi.mock('@/lib/session', () => ({
  createSession: mocks.createSession, createPendingSession: mocks.createPending,
  getPendingSession: mocks.getPending, deletePendingSession: vi.fn(), deleteSession: vi.fn(),
}))
vi.mock('@/lib/audit', () => ({ logAction: vi.fn() }))
vi.mock('@/lib/mailer', () => ({ sendPasswordResetEmail: vi.fn(), sendRecoveryCodeUsedEmail: vi.fn() }))
vi.mock('@/lib/ntfy', () => ({ sendStaffPush: vi.fn() }))
vi.mock('@/lib/clinic-config', () => ({ getClinicConfigFromDB: vi.fn() }))

import { loginAction, verify2faAction } from '@/app/actions/auth'

const secret = generateSecret()
const passwordHash = bcrypt.hashSync('Correcta-123', 4)
const user = { id: 'u1', email: 'a@b.c', name: 'A', role: 'medico', activo: true, totpEnabled: true, totpSecret: secret, passwordHash }
const form = (d: Record<string, string>) => { const f = new FormData(); Object.entries(d).forEach(([k, v]) => f.append(k, v)); return f }
const login = (password: string) => loginAction(null, form({ email: 'A@b.c ', password }))
const codigo = (segundosAtras = 0) => generateSync({ secret, epoch: Math.floor(Date.now() / 1000) - segundosAtras })

beforeEach(() => {
  vi.clearAllMocks()
  resetRateLimitStore()
  mocks.prisma.staffUser.findUnique.mockResolvedValue(user)
  mocks.prisma.staffUser.update.mockResolvedValue({ sessionVersion: 1 })
  mocks.getPending.mockResolvedValue({ userId: 'u1', pending: true })
})

describe('contraseña', () => {
  it('correcta: pasa al 2FA sin abrir todavía la sesión', async () => {
    await expect(login('Correcta-123')).rejects.toThrow('REDIRECT /login/verify-2fa')
    expect(mocks.createPending).toHaveBeenCalledWith('u1')
    expect(mocks.createSession).not.toHaveBeenCalled()
  })
  it('un usuario desactivado no entra', async () => {
    mocks.prisma.staffUser.findUnique.mockResolvedValue({ ...user, activo: false })
    expect(await login('Correcta-123')).toEqual({ error: 'Credenciales incorrectas.' })
  })
  it('tras 5 fallos se bloquea aunque la sexta sea correcta', async () => {
    for (let i = 0; i < 5; i++) expect(await login('mala')).toEqual({ error: 'Credenciales incorrectas.' })
    expect(await login('Correcta-123')).toHaveProperty('error', expect.stringMatching(/Demasiados/))
    expect(mocks.createPending).not.toHaveBeenCalled()
  })
})

describe('código de la app', () => {
  it('el código vigente abre la sesión', async () => {
    expect(await verify2faAction(null, form({ code: codigo() }))).toEqual({ ok: true })
    expect(mocks.createSession).toHaveBeenCalledOnce()
  })
  // otplib lanza un error ante longitudes inválidas; la acción debe responder, no romperse
  it.each([['viejo', () => codigo(600)], ['vacío', () => ''], ['corto', () => '12'], ['con letras', () => 'abcdef']])(
    'un código %s no abre la sesión', async (_n, c) => {
      expect(await verify2faAction(null, form({ code: c() }))).toHaveProperty('error')
      expect(mocks.createSession).not.toHaveBeenCalled()
    })
  it('sin haber puesto la contraseña no se acepta ningún código', async () => {
    mocks.getPending.mockResolvedValue(null)
    expect(await verify2faAction(null, form({ code: codigo() }))).toHaveProperty('error')
    expect(mocks.createSession).not.toHaveBeenCalled()
  })
  it('tras 5 fallos se bloquea aunque el sexto sea correcto', async () => {
    for (let i = 0; i < 5; i++) await verify2faAction(null, form({ code: codigo(600) }))
    expect(await verify2faAction(null, form({ code: codigo() }))).toHaveProperty('error', expect.stringMatching(/Demasiados/))
    expect(mocks.createSession).not.toHaveBeenCalled()
  })
})
