import { afterEach, describe, expect, it, vi } from 'vitest'
import { printPrescription } from '@/lib/print-prescription'
import { printEvolutionNote } from '@/lib/print-evolution-note'
import { printConsent } from '@/lib/print-consent'
import { printLabOrder } from '@/lib/print-lab-order'
import type { Prescription, EvolutionNote, ConsentForm } from '@/lib/notas-types'
import type { LabOrderRecord } from '@/app/actions/lab-orders'
import type { CLINIC_CONFIG } from '@/lib/clinic-config'

vi.mock('@/lib/prisma', () => ({ prisma: {} }))
vi.mock('qrcode', () => ({ default: { toDataURL: vi.fn().mockResolvedValue('data:image/png;base64,QR') } }))

const doctor = {
  doctorName: 'Dr. Prueba', doctorLicense: '111', doctorSpecialtyLicense: '222',
  doctorUniversity: 'Universidad A', doctorUniversityLogoUrl: 'data:image/png;base64,LOGOA',
  doctorSpecialtyUniversity: 'Universidad B', doctorSpecialtyUniversityLogoUrl: 'data:image/png;base64,LOGOB',
  clinicName: 'Consultorio', clinicAddress: '', clinicPhone: '', clinicEmail: '',
}
const receta = (extra = {}) => ({
  id: 'r1', patientId: 'p1', patientName: 'Paciente Ficticio', date: '2026-12-24', status: 'firmada',
  medications: [], signatureData: null, signedAt: null, signatureTimestamp: null, createdAt: '', ...doctor, ...extra,
}) as unknown as Prescription

function ventana() {
  const write = vi.fn()
  vi.spyOn(window, 'open').mockReturnValue({
    document: { write, close: vi.fn(), querySelector: () => null, readyState: 'loading' },
    addEventListener: vi.fn(), focus: vi.fn(), print: vi.fn(),
  } as unknown as Window)
  return () => write.mock.calls.map(c => c[0]).join('')
}
afterEach(() => vi.restoreAllMocks())

describe('universidades en los impresos', () => {
  it('la receta muestra ambas universidades con su escudo', async () => {
    const html = ventana()
    await printPrescription(receta())
    for (const t of ['Licenciatura: Universidad A', 'Especialidad: Universidad B', 'LOGOA', 'LOGOB']) expect(html()).toContain(t)
  })
  it('sin datos de especialidad no deja etiquetas ni escudos vacíos', async () => {
    const html = ventana()
    await printPrescription(receta({ doctorSpecialtyUniversity: '', doctorSpecialtyUniversityLogoUrl: null }))
    expect(html()).toContain('Licenciatura: Universidad A')
    expect(html()).not.toContain('Especialidad:')
    expect(html().match(/class="uni-logo"/g)).toHaveLength(1)
  })
})

describe('el resto de la papelería lleva solo el logo del consultorio', () => {
  const cfg = { ...doctor, clinicLogoUrl: 'data:image/png;base64,LOGOCONSULTORIO' } as unknown as typeof CLINIC_CONFIG
  const base = { patientName: 'Paciente Ficticio', date: '2026-12-24', createdAt: '2026-12-24', authorName: 'Dr. Prueba' }

  it.each([
    ['nota de evolución', () => printEvolutionNote({
      ...base, addendums: [], diagnosticos: [], time: '10:00', consultationReason: '', findings: '', updatedDiagnosis: '', plan: '',
    } as unknown as EvolutionNote, cfg)],
    ['consentimiento', () => printConsent({
      ...base, procedure: 'Procedimiento', consentText: 'Texto', status: 'pendiente', witnesses: [],
    } as unknown as ConsentForm, cfg)],
    ['orden de estudios', () => printLabOrder({
      order: { ...base, estudios: ['Biometría hemática'] } as unknown as LabOrderRecord, patientName: 'Paciente Ficticio', tipoEstudio: 'laboratorio', clinic: cfg,
    })],
  ])('%s', (_n, imprimir) => {
    const html = ventana()
    imprimir()
    expect(html()).toContain('LOGOCONSULTORIO')
    expect(html()).toContain('width: 128px; height: 92px') // la ® debe leerse impresa
    expect(html()).not.toMatch(/LOGOA|LOGOB|Universidad/)
  })
})
