export type PrescriptionStatus = 'borrador' | 'firmada'

export type ConsentStatus = 'pendiente' | 'firmado-presencial' | 'firmado-correo' | 'rechazado'

export type SignatureMethod = 'presencial' | 'correo' | null

export interface NoteAddendum {
  id: string
  contenido: string
  authorName: string
  fecha: string
  firmaHash: string | null
  /** false = el contenido cambió después de firmarse */
  integro?: boolean | null
}

export interface NoteDiagnostico {
  codigo: string
  descripcion: string
  tipo: string
}

export interface EvolutionNote {
  id: string
  patientId: string
  patientName: string
  date: string
  time: string
  consultationReason: string
  findings: string
  updatedDiagnosis: string
  plan: string
  servicioAtencion: number | null
  sintomaticoRespTb: number | null
  primeraVezAnio: number | null
  primeraVezUneme: number | null
  diagnosticos: NoteDiagnostico[]
  authorName: string
  authorId: string | null
  signed: boolean
  signedAt: string | null
  firmaHash: string | null
  firmaUserId: string | null
  /** false = el contenido cambió después de firmarse */
  integro?: boolean | null
  addendums: NoteAddendum[]
  vitals?: {
    presionSistolica: number | null
    presionDiastolica: number | null
    frecuenciaCardiaca: number | null
    temperatura: number | null
    saturacionOxigeno: number | null
    peso: number | null
    talla: number | null
    circunferenciaCintura: number | null
  } | null
  createdAt: string
}

export interface PrescriptionMedication {
  /** Denominación genérica — obligatorio NOM */
  name: string
  /** Denominación distintiva / nombre comercial — opcional */
  brandName?: string
  /** Forma farmacéutica y concentración, ej. "Tabletas 500mg" */
  presentation: string
  dose: string
  frequency: string
  duration: string
  instructions: string
  /** Vía de administración, ej. "Oral", "Sublingual", "Tópica" */
  route?: string
}

export interface Prescription {
  id: string
  patientId: string
  patientName: string
  date: string
  status: PrescriptionStatus
  medications: PrescriptionMedication[]
  doctorName: string
  doctorLicense: string
  doctorSpecialtyLicense: string
  doctorUniversity: string
  doctorUniversityLogoUrl?: string | null
  doctorSpecialtyUniversity?: string
  doctorSpecialtyUniversityLogoUrl?: string | null
  clinicName: string
  clinicAddress: string
  clinicPhone: string
  clinicEmail?: string | null
  clinicLogoUrl?: string | null
  clinicCofepris?: string
  signatureData: string | null
  signedAt: string | null
  signatureTimestamp: string | null
  firmaHash?: string | null
  /** false = el contenido cambió después de firmarse */
  integro?: boolean | null
  createdAt: string
  /** Diagnóstico médico (instruccionesGenerales en BD) */
  diagnosis?: string
  /** Fecha de nacimiento del paciente */
  patientBirthDate?: string
  /** Edad calculada al momento de expedir la receta */
  patientAge?: number
  /** Sexo del paciente */
  patientSex?: string
  /** Alergias conocidas */
  patientAllergies?: string[]
  /** Último peso registrado (kg) */
  patientWeight?: number
  /** Última talla registrada (cm) */
  patientHeight?: number
  /** IMC calculado */
  patientBMI?: number
  /** Última temperatura registrada (°C) */
  patientTemperature?: number
  /** Presión arterial, ej. "120/80 mmHg" */
  patientBloodPressure?: string
  /** Frecuencia cardíaca (lpm) */
  patientHeartRate?: number
  /** Frecuencia respiratoria (rpm) */
  patientRespiratoryRate?: number
  /** Saturación de oxígeno (%) */
  patientOxygenSaturation?: number
  /** Glucosa (mg/dL) */
  patientGlucose?: number
  /** Firma precargada en configuración (data URL) */
  doctorSignatureImageUrl?: string
}

export interface ConsentWitness {
  name: string
  signature: string
}

/** Lo que se captura en pantalla al firmar un consentimiento. Firmas: data URL PNG. */
export interface ConsentSignatures {
  signerName: string
  /** Vacío si firma el propio paciente */
  signerRelation: string
  signature: string
  witnesses: [ConsentWitness, ConsentWitness]
}

export interface ConsentForm {
  id: string
  patientId: string
  patientName: string
  procedure: string
  consentText: string
  status: ConsentStatus
  patientSignatureData: string | null
  signedAt: string | null
  signatureMethod: SignatureMethod
  signerName: string | null
  signerRelation: string | null
  witnesses: ConsentWitness[]
  firmaHash: string | null
  /** false = el contenido cambió después de firmarse */
  integro?: boolean | null
  authorName: string
  createdAt: string
}

export interface CurrentPatient {
  id: string
  name: string
  expedienteNumber: string
}

export interface DocumentListProps {
  currentPatient: CurrentPatient
  evolutionNotes: EvolutionNote[]
  prescriptions: Prescription[]
  consentForms: ConsentForm[]
  onViewNote?: (id: string) => void
  onViewPrescription?: (id: string) => void
  onViewConsent?: (id: string) => void
  onPrintNote?: (id: string) => void
  onPrintPrescription?: (id: string) => void
  onPrintConsent?: (id: string) => void
  onNewNote?: () => void
  onNewPrescription?: () => void
  onNewConsent?: () => void
  onBack?: () => void
}

export interface PrescriptionDetailProps {
  prescription: Prescription
  onSign?: (id: string, signatureData: string) => void
  onPrint?: (id: string) => Promise<void> | void
  onBack?: () => void
}

export interface ConsentFormDetailProps {
  consent: ConsentForm
  onSignPresential?: (id: string, data: ConsentSignatures) => Promise<void>
  onPrint?: (id: string) => void
  onBack?: () => void
}
