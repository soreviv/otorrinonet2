// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { SignJWT } from 'jose'

const mocks = vi.hoisted(() => ({ jar: new Map<string, string>(), findUnique: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (k: string) => (mocks.jar.has(k) ? { value: mocks.jar.get(k) } : undefined),
    set: (k: string, v: string) => { mocks.jar.set(k, v) },
    delete: (k: string) => { mocks.jar.delete(k) },
  }),
}))
vi.mock('next/navigation', () => ({ redirect: (u: string) => { throw new Error(`REDIRECT ${u}`) } }))
vi.mock('@/lib/prisma', () => ({ prisma: { staffUser: { findUnique: mocks.findUnique } } }))

import { requireMedico, verifySession } from '@/lib/dal'
import { createPendingSession, createSession, getPendingSession } from '@/lib/session'

const datos = { userId: 'u1', email: 'a@b.c', name: 'A', role: 'medico' as const, sessionVersion: 2 }
const usuario = { sessionVersion: 2, activo: true, role: 'medico' }

beforeEach(() => {
  vi.stubEnv('SESSION_SECRET', 'secreto-de-prueba-de-32-caracteres!!')
  mocks.jar.clear()
  mocks.findUnique.mockResolvedValue(usuario)
})

describe('sesión del personal', () => {
  it('una sesión vigente entra', async () => {
    await createSession(datos)
    expect(await verifySession()).toMatchObject({ userId: 'u1', role: 'medico' })
  })
  it.each([
    ['revocada', { ...usuario, sessionVersion: 3 }], ['de un usuario desactivado', { ...usuario, activo: false }],
    ['de un usuario borrado', null],
  ])('una sesión %s se rechaza', async (_n, fila) => {
    await createSession(datos)
    mocks.findUnique.mockResolvedValue(fila)
    await expect(verifySession()).rejects.toThrow('REDIRECT /login')
  })
  it('sin cookie se rechaza', async () => {
    await expect(verifySession()).rejects.toThrow('REDIRECT /login')
  })
  it('una cookie firmada con otra clave se rechaza', async () => {
    mocks.jar.set('session', await new SignJWT(datos).setProtectedHeader({ alg: 'HS256' })
      .setExpirationTime('1h').sign(new TextEncoder().encode('otra-clave')))
    await expect(verifySession()).rejects.toThrow('REDIRECT /login')
  })
  it('una cookie vencida se rechaza', async () => {
    mocks.jar.set('session', await new SignJWT(datos).setProtectedHeader({ alg: 'HS256' })
      .setExpirationTime(Math.floor(Date.now() / 1000) - 60)
      .sign(new TextEncoder().encode(process.env.SESSION_SECRET)))
    await expect(verifySession()).rejects.toThrow('REDIRECT /login')
  })
  it('haber puesto la contraseña sin completar el 2FA no abre el panel', async () => {
    await createPendingSession('u1')
    expect(await getPendingSession()).toMatchObject({ userId: 'u1' })
    await expect(verifySession()).rejects.toThrow('REDIRECT /login')
    mocks.jar.set('session', mocks.jar.get('session-pending')!)
    await expect(verifySession()).rejects.toThrow('REDIRECT /login')
  })
  it('si le quitan el rol de médico, pierde el acceso de inmediato', async () => {
    await createSession(datos)
    mocks.findUnique.mockResolvedValue({ ...usuario, role: 'recepcionista' })
    expect((await verifySession()).role).toBe('recepcionista')
    await expect(requireMedico()).rejects.toThrow('REDIRECT /staff/agenda')
  })
})
