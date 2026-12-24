import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'

const mocks = vi.hoisted(() => ({
  createSession: vi.fn(), getSession: vi.fn(), getPending: vi.fn(), issueCodes: vi.fn(), totpValid: vi.fn(),
  prisma: { staffUser: { findUnique: vi.fn(), update: vi.fn() } },
}))
vi.mock('next/navigation', () => ({
  redirect: (u: string) => { throw new Error(`REDIRECT ${u}`) },
  useRouter: () => ({ replace: vi.fn() }),
}))
vi.mock('qrcode', () => ({ default: { toDataURL: vi.fn().mockResolvedValue('data:image/png;base64,AA==') } }))
vi.mock('@/lib/prisma', () => ({ prisma: mocks.prisma }))
vi.mock('@/lib/session', () => ({
  createSession: mocks.createSession, createPendingSession: vi.fn(), getPendingSession: mocks.getPending,
  deletePendingSession: vi.fn(), deleteSession: vi.fn(), getSession: mocks.getSession,
}))
vi.mock('@/lib/audit', () => ({ logAction: vi.fn() }))
vi.mock('@/lib/mailer', () => ({ sendPasswordResetEmail: vi.fn(), sendRecoveryCodeUsedEmail: vi.fn() }))
vi.mock('@/lib/ntfy', () => ({ sendStaffPush: vi.fn() }))
vi.mock('@/lib/clinic-config', () => ({ getClinicConfigFromDB: vi.fn() }))
vi.mock('@/lib/totp', () => ({ isTotpValid: mocks.totpValid }))
vi.mock('@/lib/recovery-codes-store', () => ({
  issueRecoveryCodes: mocks.issueCodes, consumeRecoveryCode: vi.fn(), countRemainingRecoveryCodes: vi.fn(),
}))

import Setup2faPage from '@/app/login/setup-2fa/page'
import { confirmSetup2faAction, getSetup2faData } from '@/app/actions/auth'

const user = { id: 'u1', email: 'a@b.c', name: 'A', role: 'medico', activo: true, totpEnabled: false, totpSecret: 'SECRETO' }
const form = () => { const f = new FormData(); f.append('code', '123456'); return f }

beforeEach(() => {
  vi.clearAllMocks()
  mocks.getPending.mockResolvedValue({ userId: 'u1', pending: true })
  mocks.getSession.mockResolvedValue(null)
  mocks.prisma.staffUser.findUnique.mockResolvedValue(user)
  mocks.prisma.staffUser.update.mockResolvedValue({ sessionVersion: 1 })
  mocks.issueCodes.mockResolvedValue(['AAAAA-BBBBB'])
  mocks.totpValid.mockReturnValue(true)
})

describe('códigos de respaldo al activar el 2FA', () => {
  // Al cambiar cookies, Next vuelve a dibujar la página en la misma respuesta de la acción.
  it('siguen en pantalla cuando la página se redibuja ya con la sesión abierta', async () => {
    const view = render(await Setup2faPage())
    await act(async () => { fireEvent.submit(screen.getByLabelText('Código de verificación').closest('form')!) })
    expect(await screen.findByText('AAAAA-BBBBB')).toBeTruthy()

    mocks.getPending.mockResolvedValue(null)
    mocks.getSession.mockResolvedValue({ userId: 'u1', email: 'a@b.c' })
    mocks.prisma.staffUser.findUnique.mockResolvedValue({ ...user, totpEnabled: true })
    view.rerender(await Setup2faPage())

    expect(screen.getByText('AAAAA-BBBBB')).toBeTruthy()
  })
  it('sin contraseña ni sesión, manda al login', async () => {
    mocks.getPending.mockResolvedValue(null)
    await expect(Setup2faPage()).rejects.toThrow('REDIRECT /login')
  })
})

describe('con el 2FA ya activo, la contraseña sola no basta', () => {
  beforeEach(() => mocks.prisma.staffUser.findUnique.mockResolvedValue({ ...user, totpEnabled: true }))

  it('no entrega la clave del 2FA', async () => {
    expect(await getSetup2faData()).toBeNull()
  })
  it('la página manda a pedir el código', async () => {
    await expect(Setup2faPage()).rejects.toThrow('REDIRECT /login/verify-2fa')
  })
  it('no permite activarlo de nuevo ni cambia los códigos', async () => {
    expect(await confirmSetup2faAction(null, form())).toHaveProperty('error')
    expect(mocks.issueCodes).not.toHaveBeenCalled()
    expect(mocks.createSession).not.toHaveBeenCalled()
  })
})
