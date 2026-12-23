import { beforeEach, describe, expect, it, vi } from 'vitest'
import { encrypt } from '@/lib/crypto'

const mocks = vi.hoisted(() => ({
  verifySession: vi.fn(),
  sendEmail: vi.fn(),
  logAction: vi.fn(),
  prisma: {
    $transaction: vi.fn(),
    prescription: { findMany: vi.fn(), updateMany: vi.fn() },
    patientConsent: { findUnique: vi.fn(), update: vi.fn() },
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

const PNG = 'data:image/png;base64,iVBORw0KGgo='
const firmas = {
  signerName: 'Ana López', signerRelation: '', signature: PNG,
  witnesses: [{ name: 'Luis Gómez', signature: PNG }, { name: 'Eva Ruiz', signature: PNG }] as [
    { name: string; signature: string }, { name: string; signature: string }],
}
const consentimiento = {
  id: 'c1', patientId: 'p1', medicoId: 'u1', tipoConsentimiento: 'Septoplastia', version: '1.0', consentTexto: 'Texto',
  aceptado: false, firmaHash: null, createdAt: new Date('2026-12-23T10:00:00Z'),
  patient: { nombre: 'Ana', apellidoPaterno: 'López', apellidoMaterno: null },
}

function filaReceta(email: string | null, firmada = false) {
  return {
    id: 'm1', patientId: 'p1', medicoId: 'u1', presentacion: null, indicaciones: null, firmaImagen: null,
    fechaFirma: null, firmaUserId: null, firmaHash: null, createdAt: new Date('2026-12-23T10:00:00Z'), firmada,
    recetaId: 'rx1', medicamento: 'Amoxicilina', nombreComercial: null, dosis: '500 mg',
    frecuencia: 'cada 8 h', duracion: '7 días', via: 'oral', instruccionesGenerales: null,
    patient: { nombre: 'Ana', apellidoPaterno: 'López', apellidoMaterno: null, email },
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.sendEmail.mockResolvedValue(undefined)
  mocks.prisma.$transaction.mockImplementation(fn => fn(mocks.prisma))
  mocks.prisma.patientConsent.findUnique.mockResolvedValue(consentimiento)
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

  it('rechaza una receta que no existe', async () => {
    mocks.prisma.prescription.findMany.mockResolvedValue([])
    await expect(signPrescriptionInDB('rx1')).rejects.toThrow('no encontrada')
  })

  it('rechaza una receta que ya fue firmada', async () => {
    mocks.prisma.prescription.findMany.mockResolvedValue([filaReceta(null, true)])
    await expect(signPrescriptionInDB('rx1')).rejects.toThrow('ya fue firmada')
    expect(mocks.prisma.prescription.updateMany).not.toHaveBeenCalled()
  })
})

describe('signConsentInDB', () => {
  it.each(['recepcionista', 'enfermera'])('impide registrar la aceptación a %s', async role => {
    sesion(role)
    await expect(signConsentInDB('c1', firmas)).rejects.toThrow('Solo el médico')
    expect(mocks.prisma.patientConsent.update).not.toHaveBeenCalled()
  })

  it('guarda las tres firmas con un sello que verifica', async () => {
    const r = await signConsentInDB('c1', firmas)
    expect(mocks.prisma.patientConsent.update).toHaveBeenCalledWith({
      where: { id: 'c1' },
      data: expect.objectContaining({
        aceptado: true, firmaUserId: 'u1', signatureData: PNG,
        nombreTestigo1: 'Luis Gómez', firmaTestigo1: PNG, nombreTestigo2: 'Eva Ruiz', firmaTestigo2: PNG,
        firmaHash: expect.stringMatching(/^[0-9a-f]{64}$/),
      }),
    })
    expect(r).toMatchObject({ status: 'firmado-presencial', integro: true, signerName: 'Ana López' })
    expect(r.witnesses).toHaveLength(2)
  })

  it.each([
    ['firma del paciente', { ...firmas, signature: '' }],
    ['firma con HTML', { ...firmas, signature: 'data:image/png;base64,AAAA"><script>' }],
    ['firma de un testigo', { ...firmas, witnesses: [firmas.witnesses[0], { name: 'Eva Ruiz', signature: '' }] }],
    ['nombre de un testigo', { ...firmas, witnesses: [{ name: ' ', signature: PNG }, firmas.witnesses[1]] }],
  ])('rechaza si falta o es inválida: %s', async (_, datos) => {
    await expect(signConsentInDB('c1', datos as typeof firmas)).rejects.toThrow()
    expect(mocks.prisma.patientConsent.update).not.toHaveBeenCalled()
  })

  it('no permite volver a firmar', async () => {
    mocks.prisma.patientConsent.findUnique.mockResolvedValue({ ...consentimiento, aceptado: true })
    await expect(signConsentInDB('c1', firmas)).rejects.toThrow('ya fue firmado')
    expect(mocks.prisma.patientConsent.update).not.toHaveBeenCalled()
  })
})
