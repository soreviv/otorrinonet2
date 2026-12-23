import { describe, expect, it } from 'vitest'
import {
  isAddendumIntact, isConsentIntact, isNoteIntact, isPrescriptionIntact,
  sealAddendum, sealConsent, sealNote, sealPrescription,
} from '@/lib/document-seal'

const f = new Date('2026-12-23T10:00:00.123Z')

const nota = {
  id: 'n1', patientId: 'p1', medicoId: 'm1', tipo: 'nota_evolucion', subtipo: null, fecha: f,
  motivoConsulta: 'Dolor', padecimientoActual: null, habitusExterior: null, exploracionFisica: null,
  signosVitalesTexto: null, subjetivo: 'S', objetivo: 'O', analisis: 'A', plan: 'P', pronostico: null,
  indicacionTerapeutica: null, planEstudios: null, diagnosticoPreoperatorio: null, operacionPlaneada: null,
  operacionRealizada: null, diagnosticoPostoperatorio: null, descripcionTecnicaQuirurgica: null,
  hallazgosTransoperatorios: null, complicaciones: null, sangradoAproximado: null,
  servicioAtencion: 1, sintomaticoRespTb: 0, primeraVezAnio: 1, primeraVezUneme: 0,
  firmaUserId: 'm1', fechaFirma: f,
}
const diagnoses = [
  { cie10Codigo: 'J00X', tipoDiagnostico: 'definitivo' },
  { cie10Codigo: 'H669', tipoDiagnostico: 'presuntivo' },
]
const vital = {
  id: 'v1', peso: 70.5, talla: 170, temperatura: 36.6, presionSistolica: 120, presionDiastolica: 80,
  frecuenciaCardiaca: 70, frecuenciaRespiratoria: 16, saturacionOxigeno: 97, glucosa: null, circunferenciaCintura: 90,
}
const medicamento = {
  id: 'a', recetaId: 'rx1', patientId: 'p1', medicoId: 'm1', medicamento: 'Amoxicilina', nombreComercial: null,
  presentacion: 'Cápsulas', dosis: '500 mg', via: 'oral', frecuencia: 'cada 8 h', duracion: '7 días',
  indicaciones: null, instruccionesGenerales: 'Otitis', firmaImagen: null, createdAt: f, firmaUserId: 'm1', fechaFirma: f,
}
const consentimiento = {
  id: 'c1', patientId: 'p1', medicoId: 'm1', tipoConsentimiento: 'Septoplastia', version: '1.0', consentTexto: 'Texto',
  nombreFirmante: 'Ana', parentescoRepresentante: null, signatureData: 'x', nombreTestigo1: 'Luis', firmaTestigo1: 'y',
  nombreTestigo2: 'Eva', firmaTestigo2: 'z', signatureMethod: 'presencial', fechaAceptacion: f, firmaUserId: 'm1', createdAt: f,
}
const adendum = { id: 'd1', noteId: 'n1', contenido: 'Aclaración', authorId: 'm1', fecha: f }

const alterar = (v: unknown) => (v instanceof Date ? new Date(v.getTime() + 1) : typeof v === 'number' ? v + 1 : `${v ?? ''}*`)
/** Una copia por campo, con solo ese campo alterado. */
const alteraciones = <T extends object>(doc: T): [string, T][] =>
  Object.entries(doc).map(([k, v]) => [k, { ...doc, [k]: alterar(v) }])

describe('nota', () => {
  const doc = { ...nota, diagnoses, vitals: [vital] }
  const firmada = { ...doc, firmada: true, firmaHash: sealNote(doc) }

  it('íntegra, aunque la BD devuelva los diagnósticos en otro orden', () => {
    expect(isNoteIntact(firmada)).toBe(true)
    expect(isNoteIntact({ ...firmada, diagnoses: [...diagnoses].reverse() })).toBe(true)
  })
  it.each(alteraciones(nota))('detecta cambio en %s', (_, n) => {
    expect(isNoteIntact({ ...firmada, ...n })).toBe(false)
  })
  it.each(alteraciones(vital))('detecta cambio en signos vitales: %s', (_, v) => {
    expect(isNoteIntact({ ...firmada, vitals: [v] })).toBe(false)
  })
  it('detecta diagnósticos o signos vitales quitados y agregados', () => {
    expect(isNoteIntact({ ...firmada, diagnoses: diagnoses.slice(1) })).toBe(false)
    expect(isNoteIntact({ ...firmada, vitals: [] })).toBe(false)
    expect(isNoteIntact({ ...firmada, vitals: [vital, { ...vital, id: 'v2' }] })).toBe(false)
  })
  it('detecta una nota firmada a la que le falta el sello; un borrador no aplica', () => {
    expect(isNoteIntact({ ...firmada, firmaHash: null })).toBe(false)
    expect(isNoteIntact({ ...firmada, firmada: false, firmaHash: null })).toBeNull()
  })
})

describe('receta', () => {
  const filas = [medicamento, { ...medicamento, id: 'b', medicamento: 'Ibuprofeno' }]
  const firmar = (rows: typeof filas) => rows.map(r => ({ ...r, firmada: true, firmaHash: sealPrescription(filas) }))

  it('íntegra en cualquier orden', () => {
    expect(isPrescriptionIntact(firmar(filas))).toBe(true)
    expect(isPrescriptionIntact(firmar([...filas].reverse()))).toBe(true)
  })
  it.each(alteraciones(medicamento))('detecta cambio en %s', (_, m) => {
    expect(isPrescriptionIntact(firmar([m, filas[1]]))).toBe(false)
  })
  it('detecta medicamentos quitados o agregados', () => {
    expect(isPrescriptionIntact(firmar([filas[0]]))).toBe(false)
    const extra = { ...medicamento, id: 'c', firmada: false, firmaHash: null }
    expect(isPrescriptionIntact([...firmar(filas), extra])).toBe(false)
  })
})

describe('consentimiento y adendum', () => {
  const firmado = { ...consentimiento, aceptado: true, firmaHash: sealConsent(consentimiento) }
  it('íntegros', () => {
    expect(isConsentIntact(firmado)).toBe(true)
    expect(isAddendumIntact({ ...adendum, firmaHash: sealAddendum(adendum) })).toBe(true)
  })
  it.each(alteraciones(consentimiento))('detecta cambio en consentimiento: %s', (_, c) => {
    expect(isConsentIntact({ ...firmado, ...c })).toBe(false)
  })
  it.each(alteraciones(adendum))('detecta cambio en adendum: %s', (_, a) => {
    expect(isAddendumIntact({ ...a, firmaHash: sealAddendum(adendum) })).toBe(false)
  })
  it('no aplica a pendientes ni al aviso de privacidad', () => {
    expect(isConsentIntact({ ...firmado, aceptado: false })).toBeNull()
    expect(isConsentIntact({ ...firmado, tipoConsentimiento: 'aviso_privacidad', firmaHash: null })).toBeNull()
  })
})
