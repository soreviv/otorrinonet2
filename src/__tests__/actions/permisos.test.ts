import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const mocks = vi.hoisted(() => ({
  verifySession: vi.fn(),
  writeFile: vi.fn(),
  prisma: {
    medicalNote: { create: vi.fn(), findMany: vi.fn() },
    patientConsent: { create: vi.fn() },
    patient: { findUnique: vi.fn() },
    staffUser: { update: vi.fn() },
  },
}))
vi.mock('@/lib/prisma', () => ({ prisma: mocks.prisma }))
vi.mock('@/lib/dal', () => ({ verifySession: mocks.verifySession, requireMedico: vi.fn() }))
vi.mock('@/lib/session', () => ({ getSession: mocks.verifySession }))
vi.mock('@/lib/audit', () => ({ logAction: vi.fn() }))
vi.mock('@/lib/mailer', () => ({ sendSignedPrescriptionEmail: vi.fn() }))
vi.mock('@/lib/clinic-config', () => ({ getClinicConfigFromDB: vi.fn().mockResolvedValue({ clues: 'DFSSA000000' }) }))
vi.mock('fs/promises', () => {
  const m = { writeFile: mocks.writeFile, mkdir: vi.fn() }
  return { ...m, default: m }
})

import { createConsentForm, createEvolutionNote } from '@/app/actions/notas'
import { updateStaffUser } from '@/app/actions/configuracion'
import { GET as exportarGiis } from '@/app/api/dgis/exportar-cex/route'
import { POST as subirImagen } from '@/app/api/tienda/upload-imagen/route'

const sesion = (role: string) => mocks.verifySession.mockResolvedValue({ userId: 'u1', name: 'U', role })
const giis = () => exportarGiis(new NextRequest('http://localhost/api/dgis/exportar-cex?mes=2026-12'))

beforeEach(() => {
  vi.clearAllMocks()
  mocks.prisma.medicalNote.findMany.mockResolvedValue([])
})

describe.each(['recepcionista', 'enfermera'])('%s', role => {
  beforeEach(() => { sesion(role) })

  it('no puede crear notas ni consentimientos', async () => {
    await expect(createEvolutionNote('p1', { subjetivo: 'x' })).rejects.toThrow('Solo el médico')
    await expect(createConsentForm('p1', { type: 't', content: 'c' })).rejects.toThrow('Solo el médico')
    expect(mocks.prisma.medicalNote.create).not.toHaveBeenCalled()
    expect(mocks.prisma.patientConsent.create).not.toHaveBeenCalled()
  })

  it('no puede descargar el archivo GIIS', async () => {
    expect((await giis()).status).toBe(403)
    expect(mocks.prisma.medicalNote.findMany).not.toHaveBeenCalled()
  })

  it('no puede cambiar su rol, correo ni contraseña al editar su perfil', async () => {
    await updateStaffUser('u1', { name: 'Nuevo', role: 'medico', email: 'x@y.z', passwordHash: 'h', totpEnabled: false } as never)
    expect(mocks.prisma.staffUser.update.mock.calls[0][0].data).toEqual({ name: 'Nuevo' })
  })

  it('no puede editar el perfil de otra persona', async () => {
    await expect(updateStaffUser('u2', { name: 'X' })).rejects.toThrow('Sin autorización')
    expect(mocks.prisma.staffUser.update).not.toHaveBeenCalled()
  })
})

describe('archivo GIIS', () => {
  it('el médico sí lo descarga', async () => {
    sesion('medico')
    expect((await giis()).status).toBe(200)
  })
  it('sin sesión responde 401', async () => {
    mocks.verifySession.mockRejectedValue(new Error('NEXT_REDIRECT'))
    expect((await giis()).status).toBe(401)
  })
})

describe('subida de imágenes', () => {
  const subir = (nombre: string, type: string) => {
    const file = new File(['x'], nombre, { type })
    return subirImagen({ formData: async () => ({ get: () => file }) } as never)
  }
  it('la extensión sale del tipo de imagen, no del nombre enviado', async () => {
    sesion('medico')
    const res = await subir('pagina.html', 'image/png')
    expect((await res.json()).url).toMatch(/\.png$/)
  })
  it('una sesión revocada no puede subir', async () => {
    mocks.verifySession.mockRejectedValue(new Error('NEXT_REDIRECT'))
    expect((await subir('a.png', 'image/png')).status).toBe(401)
    expect(mocks.writeFile).not.toHaveBeenCalled()
  })
})
