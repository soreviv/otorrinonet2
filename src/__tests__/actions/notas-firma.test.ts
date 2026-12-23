import { beforeEach, describe, expect, it, vi } from 'vitest'
import { encrypt } from '@/lib/crypto'

const mocks = vi.hoisted(() => ({
  verifySession: vi.fn(),
  sendEmail: vi.fn(),
  logAction: vi.fn(),
  prisma: {
    prescription: { findFirst: vi.fn(), findMany: vi.fn(), updateMany: vi.fn() },
    patientConsent: { update: vi.fn() },
  },
}))

vi.mock('@/lib/prisma', () => ({ prisma: mocks.prisma }))
vi.mock('@/lib/dal', () => ({ verifySession: mocks.verifySession, requireMedico: vi.fn() }))
vi.mock('@/lib/audit', () => ({ logAction: mocks.logAction }))
vi.mock('@/lib/mailer', () => ({ sendSignedPrescriptionEmail: mocks.sendEmail }))
vi.mock('@/lib/clinic-config', () => ({
  getClinicConfigFromDB: vi.fn().mockResolvedValue({ doctorName: 'Dr. Prueba' }),
}))

import { signConsentInDB, signPrescriptionInDB } from '@/app/actions/notas'

const sesion = (role: string) => mocks.verifySession.mockResolvedValue({ userId: 'u1', name: 'Usuario', role })

function filaReceta(email: string | null) {
  return {
    recetaId: 'rx1', medicamento: 'Amoxicilina', nombreComercial: null, dosis: '500 mg',
    frecuencia: 'cada 8 h', duracion: '7 días', via: 'oral', instruccionesGenerales: null,
    patient: { nombre: 'Ana', apellidoPaterno: 'López', apellidoMaterno: null, email },
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.sendEmail.mockResolvedValue(undefined)
  mocks.prisma.prescription.findFirst.mockResolvedValue({ firmada: false })
  mocks.prisma.prescription.findMany.mockResolvedValue([filaReceta(encrypt('ana@ejemplo.com'))])
  sesion('medico')
})

describe('signPrescriptionInDB', () => {
  it.each(['recepcionista', 'enfermera'])('impide firmar a %s', async role => {
    sesion(role)
    await expect(signPrescriptionInDB('rx1')).rejects.toThrow('Solo el médico')
    expect(mocks.prisma.prescription.updateMany).not.toHaveBeenCalled()
    expect(mocks.sendEmail).not.toHaveBeenCalled()
  })

  it('el médico firma y queda registrado como firmante', async () => {
    const { firmaHash } = await signPrescriptionInDB('rx1', 'data:image/png;base64,AAAA')
    expect(firmaHash).toMatch(/^[0-9a-f]{64}$/)
    expect(mocks.prisma.prescription.updateMany).toHaveBeenCalledWith({
      where: { recetaId: 'rx1' },
      data: expect.objectContaining({ firmada: true, firmaHash, firmaUserId: 'u1' }),
    })
  })

  it('envía la receta al correo descifrado del paciente', async () => {
    await signPrescriptionInDB('rx1')
    expect(mocks.sendEmail).toHaveBeenCalledTimes(1)
    expect(mocks.sendEmail.mock.calls[0][0].patientEmail).toBe('ana@ejemplo.com')
  })

  it('firma sin enviar correo si el paciente no tiene', async () => {
    mocks.prisma.prescription.findMany.mockResolvedValue([filaReceta(null)])
    await signPrescriptionInDB('rx1')
    expect(mocks.prisma.prescription.updateMany).toHaveBeenCalled()
    expect(mocks.sendEmail).not.toHaveBeenCalled()
  })

  it('rechaza una receta que ya fue firmada', async () => {
    mocks.prisma.prescription.findFirst.mockResolvedValue({ firmada: true })
    await expect(signPrescriptionInDB('rx1')).rejects.toThrow('ya fue firmada')
    expect(mocks.prisma.prescription.updateMany).not.toHaveBeenCalled()
  })
})

describe('signConsentInDB', () => {
  it.each(['recepcionista', 'enfermera'])('impide registrar la aceptación a %s', async role => {
    sesion(role)
    await expect(signConsentInDB('c1')).rejects.toThrow('Solo el médico')
    expect(mocks.prisma.patientConsent.update).not.toHaveBeenCalled()
  })

  it('el médico registra la aceptación', async () => {
    await signConsentInDB('c1')
    expect(mocks.prisma.patientConsent.update).toHaveBeenCalledWith({
      where: { id: 'c1' },
      data: expect.objectContaining({ aceptado: true, fechaAceptacion: expect.any(Date) }),
    })
  })
})
