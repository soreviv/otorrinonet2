import { hmacDocumento } from '@/lib/crypto'

/**
 * Sello de integridad de documentos clínicos firmados.
 *
 * Es un HMAC-SHA256 sobre TODO el contenido del documento más quién y cuándo firmó, así que
 * cualquier cambio posterior en la base de datos hace que ya no coincida. Es un sello interno:
 * no equivale a la constancia de conservación NOM-151 que emite un tercero acreditado.
 *
 * Si se agrega un campo clínico al esquema, incluirlo aquí subiendo VERSION y conservando el
 * cálculo anterior: los documentos ya firmados deben seguir verificando.
 */
const VERSION = 1

function sellar(tipo: string, contenido: unknown[]): string {
  return hmacDocumento(JSON.stringify([VERSION, tipo, ...contenido]))
}

const iso = (d: Date | null) => d?.toISOString() ?? null
const porClave = <T>(xs: T[], clave: (x: T) => string) =>
  [...xs].sort((a, b) => (clave(a) < clave(b) ? -1 : clave(a) > clave(b) ? 1 : 0))

interface Firma {
  firmaUserId: string | null
  fechaFirma: Date | null
}

const CAMPOS_NOTA = [
  'motivoConsulta', 'padecimientoActual', 'habitusExterior', 'exploracionFisica', 'signosVitalesTexto',
  'subjetivo', 'objetivo', 'analisis', 'plan', 'pronostico', 'indicacionTerapeutica', 'planEstudios',
  'diagnosticoPreoperatorio', 'operacionPlaneada', 'operacionRealizada', 'diagnosticoPostoperatorio',
  'descripcionTecnicaQuirurgica', 'hallazgosTransoperatorios', 'complicaciones', 'sangradoAproximado',
  'servicioAtencion', 'sintomaticoRespTb', 'primeraVezAnio', 'primeraVezUneme',
] as const

const CAMPOS_VITALES = [
  'peso', 'talla', 'temperatura', 'presionSistolica', 'presionDiastolica', 'frecuenciaCardiaca',
  'frecuenciaRespiratoria', 'saturacionOxigeno', 'glucosa', 'circunferenciaCintura',
] as const

export type NotaSellable = Firma & {
  id: string; patientId: string; medicoId: string; tipo: string; subtipo: string | null; fecha: Date
  diagnoses: { cie10Codigo: string; tipoDiagnostico: string }[]
  vitals: ({ id: string } & Record<(typeof CAMPOS_VITALES)[number], number | null>)[]
} & Record<(typeof CAMPOS_NOTA)[number], string | number | null>

export function sealNote(n: NotaSellable): string {
  return sellar('nota', [
    n.id, n.patientId, n.medicoId, n.tipo, n.subtipo, iso(n.fecha),
    CAMPOS_NOTA.map(c => n[c]),
    porClave(n.diagnoses.map(d => [d.cie10Codigo, d.tipoDiagnostico]), d => d.join('|')),
    porClave(n.vitals, v => v.id).map(v => [v.id, ...CAMPOS_VITALES.map(c => v[c])]),
    n.firmaUserId, iso(n.fechaFirma),
  ])
}

export interface AdendumSellable {
  id: string; noteId: string; contenido: string; authorId: string | null; fecha: Date
}

export function sealAddendum(a: AdendumSellable): string {
  return sellar('adendum', [a.id, a.noteId, a.contenido, a.authorId, iso(a.fecha)])
}

export interface MedicamentoSellable extends Firma {
  id: string; recetaId: string; patientId: string; medicoId: string
  medicamento: string; nombreComercial: string | null; presentacion: string | null
  dosis: string; via: string | null; frecuencia: string; duracion: string | null
  indicaciones: string | null; instruccionesGenerales: string | null
  firmaImagen: string | null; createdAt: Date
}

/** Una receta es un registro por medicamento: el sello cubre todos juntos. */
export function sealPrescription(rows: MedicamentoSellable[]): string {
  return sellar('receta', porClave(rows, r => r.id).map(r => [
    r.id, r.recetaId, r.patientId, r.medicoId,
    r.medicamento, r.nombreComercial, r.presentacion, r.dosis, r.via, r.frecuencia, r.duracion,
    r.indicaciones, r.instruccionesGenerales, iso(r.createdAt),
    r.firmaImagen, r.firmaUserId, iso(r.fechaFirma),
  ]))
}

export interface ConsentimientoSellable {
  id: string; patientId: string; medicoId: string | null
  tipoConsentimiento: string; version: string; consentTexto: string | null
  nombreFirmante: string | null; parentescoRepresentante: string | null; signatureData: string | null
  nombreTestigo1: string | null; firmaTestigo1: string | null
  nombreTestigo2: string | null; firmaTestigo2: string | null
  signatureMethod: string | null; fechaAceptacion: Date | null; firmaUserId: string | null
  createdAt: Date
}

export function sealConsent(c: ConsentimientoSellable): string {
  return sellar('consentimiento', [
    c.id, c.patientId, c.medicoId, c.tipoConsentimiento, c.version, c.consentTexto,
    c.nombreFirmante, c.parentescoRepresentante, c.signatureData,
    c.nombreTestigo1, c.firmaTestigo1, c.nombreTestigo2, c.firmaTestigo2,
    c.signatureMethod, iso(c.fechaAceptacion), c.firmaUserId, iso(c.createdAt),
  ])
}

// ─── Verificación ─────────────────────────────────────────────────────────────
// true = íntegro · false = cambió después de firmarse (o le falta el sello) · null = no aplica

export function isNoteIntact(n: NotaSellable & { firmada: boolean; firmaHash: string | null }): boolean | null {
  return n.firmada ? n.firmaHash === sealNote(n) : null
}

export function isAddendumIntact(a: AdendumSellable & { firmaHash: string | null }): boolean {
  return a.firmaHash === sealAddendum(a)
}

export function isPrescriptionIntact(
  rows: (MedicamentoSellable & { firmada: boolean; firmaHash: string | null })[],
): boolean | null {
  if (!rows.some(r => r.firmada)) return null
  const sello = sealPrescription(rows)
  return rows.every(r => r.firmada && r.firmaHash === sello)
}

export function isConsentIntact(
  c: ConsentimientoSellable & { aceptado: boolean; firmaHash: string | null },
): boolean | null {
  // El aviso de privacidad se acepta en línea, sin firma dibujada ni sello
  if (!c.aceptado || c.tipoConsentimiento === 'aviso_privacidad') return null
  return c.firmaHash === sealConsent(c)
}
