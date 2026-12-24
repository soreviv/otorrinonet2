'use server'

import { randomUUID } from 'node:crypto'
import { prisma } from '@/lib/prisma'
import { verifySession, requireMedico } from '@/lib/dal'
import { getClinicConfigFromDB } from '@/lib/clinic-config'
import { logAction } from '@/lib/audit'
import { decrypt } from '@/lib/crypto'
import {
  sealNote, sealAddendum, sealPrescription, sealConsent,
  isNoteIntact, isAddendumIntact, isPrescriptionIntact, isConsentIntact,
  type MedicamentoSellable, type ConsentimientoSellable,
} from '@/lib/document-seal'
import { sendSignedPrescriptionEmail } from '@/lib/mailer'
import type { EvolutionNote, NoteAddendum, NoteDiagnostico, Prescription, PrescriptionMedication, ConsentForm, ConsentSignatures } from '@/lib/notas-types'

// ─── Helpers de nombre de paciente ───────────────────────────────────────────

function patientFullName(p: { nombre: string; apellidoPaterno: string; apellidoMaterno: string | null }): string {
  return [p.nombre, p.apellidoPaterno, p.apellidoMaterno].filter(Boolean).join(' ')
}

// ─── Mappers ──────────────────────────────────────────────────────────────────

interface MedicalNoteRow {
  id: string
  patientId: string
  motivoConsulta: string | null
  subjetivo: string | null
  objetivo: string | null
  analisis: string | null
  plan: string | null
  servicioAtencion: number | null
  sintomaticoRespTb: number | null
  primeraVezAnio: number | null
  primeraVezUneme: number | null
  firmada: boolean
  firmaHash: string | null
  fechaFirma: Date | null
  firmaUserId: string | null
  medicoId: string
  fecha: Date
}

function mapAddendum(a: {
  id: string
  noteId: string
  contenido: string
  authorId: string | null
  fecha: Date
  firmaHash: string | null
}, authorName: string): NoteAddendum {
  return {
    id: a.id,
    contenido: a.contenido,
    authorName,
    fecha: a.fecha.toISOString(),
    firmaHash: a.firmaHash,
    integro: isAddendumIntact(a),
  }
}

function mapEvolution(
  n: MedicalNoteRow,
  patientName: string,
  authorName: string,
  addendums: NoteAddendum[] = [],
  diagnosticos: NoteDiagnostico[] = [],
  vitals: EvolutionNote['vitals'] = null,
  integro: boolean | null = null,
): EvolutionNote {
  return {
    id: n.id,
    patientId: n.patientId,
    patientName,
    date: n.fecha.toISOString().split('T')[0],
    time: n.fecha.toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Mexico_City' }),
    consultationReason: n.motivoConsulta ?? n.subjetivo ?? '',
    findings: n.objetivo ?? '',
    updatedDiagnosis: n.analisis ?? '',
    plan: n.plan ?? '',
    servicioAtencion: n.servicioAtencion,
    sintomaticoRespTb: n.sintomaticoRespTb,
    primeraVezAnio: n.primeraVezAnio,
    primeraVezUneme: n.primeraVezUneme,
    diagnosticos,
    vitals,
    authorName,
    authorId: n.medicoId,
    signed: n.firmada,
    signedAt: n.fechaFirma?.toISOString() ?? null,
    firmaHash: n.firmaHash,
    firmaUserId: n.firmaUserId,
    integro,
    addendums,
    createdAt: n.fecha.toISOString(),
  }
}


function calcAge(dob: Date, referenceDate: Date): number {
  let age = referenceDate.getFullYear() - dob.getFullYear()
  const m = referenceDate.getMonth() - dob.getMonth()
  if (m < 0 || (m === 0 && referenceDate.getDate() < dob.getDate())) age--
  return age
}

function mapPrescription(
  rows: Array<MedicamentoSellable & { firmada: boolean; firmaHash: string | null }>,
  patientName: string,
  clinicCfg: Record<string, unknown>,
  patientData?: {
    fechaNacimiento: Date; sexo: string; alergias: string[]
  },
  vitals?: {
    peso: number | null; talla: number | null; temperatura: number | null;
    presionSistolica: number | null; presionDiastolica: number | null;
    frecuenciaCardiaca: number | null; frecuenciaRespiratoria: number | null;
    saturacionOxigeno: number | null; glucosa: number | null;
  } | null,
): Prescription {
  const first = rows[0]
  const medications: PrescriptionMedication[] = rows.map(r => ({
    name: r.medicamento,
    brandName: r.nombreComercial ?? undefined,
    presentation: r.presentacion ?? '',
    dose: r.dosis,
    frequency: r.frecuencia,
    duration: r.duracion ?? '',
    instructions: r.indicaciones ?? '',
    route: r.via ?? undefined,
  }))

  let patientBMI: number | undefined
  if (vitals?.peso && vitals?.talla) {
    const tallam = vitals.talla / 100
    patientBMI = Math.round((vitals.peso / (tallam * tallam)) * 10) / 10
  }

  const bp =
    vitals?.presionSistolica && vitals?.presionDiastolica
      ? `${vitals.presionSistolica}/${vitals.presionDiastolica} mmHg`
      : undefined

  return {
    id: first.recetaId,
    patientId: first.patientId,
    patientName,
    date: first.createdAt.toISOString().split('T')[0],
    status: first.firmada ? 'firmada' : 'borrador',
    medications,
    doctorName: (clinicCfg.doctorName as string) ?? '',
    doctorLicense: (clinicCfg.doctorLicense as string) ?? '',
    doctorSpecialtyLicense: (clinicCfg.doctorSpecialtyLicense as string) ?? '',
    doctorUniversity: (clinicCfg.doctorUniversity as string) ?? '',
    doctorUniversityLogoUrl: (clinicCfg.doctorUniversityLogoUrl as string) ?? null,
    doctorSpecialtyUniversity: (clinicCfg.doctorSpecialtyUniversity as string) ?? '',
    doctorSpecialtyUniversityLogoUrl: (clinicCfg.doctorSpecialtyUniversityLogoUrl as string) ?? null,
    clinicName: (clinicCfg.clinicName as string) ?? '',
    clinicAddress: (clinicCfg.clinicAddress as string) ?? '',
    clinicPhone: (clinicCfg.clinicPhone as string) ?? '',
    clinicEmail: (clinicCfg.clinicEmail as string) ?? null,
    clinicLogoUrl: (clinicCfg.clinicLogoUrl as string) ?? null,
    clinicCofepris: (clinicCfg.clinicCofepris as string) ?? '',
    signatureData: first.firmaImagen ?? null,
    signedAt: first.fechaFirma?.toISOString() ?? null,
    signatureTimestamp: first.fechaFirma?.toISOString() ?? null,
    firmaHash: first.firmaHash ?? null,
    integro: isPrescriptionIntact(rows),
    createdAt: first.createdAt.toISOString(),
    diagnosis: first.instruccionesGenerales ?? undefined,
    patientBirthDate: patientData ? patientData.fechaNacimiento.toISOString() : undefined,
    patientAge: patientData ? calcAge(patientData.fechaNacimiento, first.createdAt) : undefined,
    patientSex: patientData?.sexo,
    patientAllergies: patientData?.alergias?.length ? patientData.alergias : undefined,
    patientWeight: vitals?.peso ?? undefined,
    patientHeight: vitals?.talla ?? undefined,
    patientBMI,
    patientTemperature: vitals?.temperatura ?? undefined,
    patientBloodPressure: bp,
    patientHeartRate: vitals?.frecuenciaCardiaca ?? undefined,
    patientRespiratoryRate: vitals?.frecuenciaRespiratoria ?? undefined,
    patientOxygenSaturation: vitals?.saturacionOxigeno ?? undefined,
    patientGlucose: vitals?.glucosa ?? undefined,
    doctorSignatureImageUrl: (clinicCfg.doctorSignatureImageUrl as string) || undefined,
  } as Prescription
}

function mapConsent(c: ConsentimientoSellable & {
  aceptado: boolean; firmaHash: string | null
}, patientName: string, authorName: string): ConsentForm {
  return {
    id: c.id,
    patientId: c.patientId,
    patientName,
    procedure: c.tipoConsentimiento,
    consentText: c.consentTexto ?? '',
    status: c.aceptado
      ? (c.signatureMethod === 'correo' ? 'firmado-correo' : 'firmado-presencial')
      : 'pendiente',
    patientSignatureData: c.signatureData ?? null,
    signedAt: c.fechaAceptacion?.toISOString() ?? null,
    signatureMethod: c.signatureMethod === 'correo' ? 'correo' : c.aceptado ? 'presencial' : null,
    signerName: c.nombreFirmante,
    signerRelation: c.parentescoRepresentante,
    witnesses: [
      { name: c.nombreTestigo1, signature: c.firmaTestigo1 },
      { name: c.nombreTestigo2, signature: c.firmaTestigo2 },
    ].flatMap(t => (t.name && t.signature ? [{ name: t.name, signature: t.signature }] : [])),
    firmaHash: c.firmaHash,
    integro: isConsentIntact(c),
    authorName,
    createdAt: c.createdAt.toISOString(),
  }
}

// ─── Lectura ──────────────────────────────────────────────────────────────────

export async function getNotasData(patientId: string) {
  const session = await verifySession()

  const [patient, evolutionNotes, prescriptionRows, consents, clinicCfg, latestVitals] = await Promise.all([
    prisma.patient.findUnique({ where: { id: patientId } }),
    prisma.medicalNote.findMany({
      where: { patientId, tipo: 'nota_evolucion' },
      orderBy: { fecha: 'desc' },
      include: {
        medico: { select: { id: true, name: true } },
        vitals: { orderBy: { createdAt: 'desc' } }, // todos: el sello los cubre
        addendums: { orderBy: { fecha: 'asc' } },
        diagnoses: {
          include: { cie10: { select: { descripcion: true } } },
          orderBy: { createdAt: 'asc' },
        },
      },
    }),
    prisma.prescription.findMany({
      where: { patientId },
      orderBy: { createdAt: 'desc' },
    }),
    prisma.patientConsent.findMany({
      where: { patientId },
      orderBy: { createdAt: 'desc' },
    }),
    getClinicConfigFromDB(),
    prisma.vitals.findFirst({
      where: { patientId },
      orderBy: { createdAt: 'desc' },
      select: { peso: true, talla: true, temperatura: true, presionSistolica: true, presionDiastolica: true, frecuenciaCardiaca: true, frecuenciaRespiratoria: true, saturacionOxigeno: true, glucosa: true },
    }),
  ])

  if (!patient) return null

  const pName = patientFullName(patient)
  void logAction({ action: 'vista', resource: 'patient', resourceId: patientId, userId: session.userId })

  // Resolver autores de addendums
  const addendumAuthorIds = Array.from(new Set(
    evolutionNotes.flatMap(n => n.addendums.map(a => a.authorId).filter((x): x is string => !!x)),
  ))
  const addendumAuthors = addendumAuthorIds.length
    ? await prisma.staffUser.findMany({
        where: { id: { in: addendumAuthorIds } },
        select: { id: true, name: true },
      })
    : []
  const authorNameById = new Map(addendumAuthors.map(u => [u.id, u.name]))

  // Agrupar recetas por recetaId
  const recetaMap = new Map<string, typeof prescriptionRows>()
  for (const row of prescriptionRows) {
    if (!recetaMap.has(row.recetaId)) recetaMap.set(row.recetaId, [])
    recetaMap.get(row.recetaId)!.push(row)
  }
  const patientClinical = patient
    ? { fechaNacimiento: patient.fechaNacimiento, sexo: patient.sexo, alergias: patient.alergias }
    : undefined
  const prescriptions = Array.from(recetaMap.values()).map(rows =>
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    mapPrescription(rows, pName, clinicCfg as any, patientClinical ?? undefined, latestVitals)
  )

  return {
    patient: { id: patient.id, name: pName, expedienteNumber: patient.expedienteNumber },
    clinicConfig: clinicCfg,
    evolutionNotes: evolutionNotes.map(n => {
      const addendums = n.addendums.map(a =>
        mapAddendum(a, authorNameById.get(a.authorId ?? '') ?? 'Sistema'),
      )
      const diagnosticos: NoteDiagnostico[] = n.diagnoses.map(d => ({
        codigo: d.cie10Codigo,
        descripcion: d.cie10.descripcion,
        tipo: d.tipoDiagnostico,
      }))
      const v = n.vitals?.[0] || null
      return mapEvolution(n, pName, n.medico?.name ?? session.name, addendums, diagnosticos, v, isNoteIntact(n))
    }),
    prescriptions,
    consentForms: consents.map(c => mapConsent(c, pName, session.name)),
  }
}

// ─── Crear notas ──────────────────────────────────────────────────────────────

export async function createEvolutionNote(
  patientId: string,
  data: {
    motivoConsulta?: string
    subjetivo?: string
    objetivo?: string
    analisis?: string
    plan?: string
    servicioAtencion?: number
    sintomaticoRespTb?: number
    primeraVezAnio?: number
    primeraVezUneme?: number
    diagnosticos?: { codigo: string; descripcion: string; tipo?: string }[]
    vitals?: {
      presionSistolica?: number; presionDiastolica?: number
      frecuenciaCardiaca?: number; temperatura?: number
      saturacionOxigeno?: number; peso?: number; talla?: number
      circunferenciaCintura?: number
    }
  },
): Promise<EvolutionNote> {
  const session = await verifySession()
  if (session.role !== 'medico') throw new Error('Solo el médico puede crear notas.')

  const [patient, note] = await Promise.all([
    prisma.patient.findUnique({ where: { id: patientId } }),
    prisma.medicalNote.create({
      data: {
        patientId,
        medicoId: session.userId,
        tipo: 'nota_evolucion',
        motivoConsulta: data.motivoConsulta || null,
        subjetivo: data.subjetivo || null,
        objetivo: data.objetivo || null,
        analisis: data.analisis || null,
        plan: data.plan || null,
        servicioAtencion: data.servicioAtencion ?? null,
        sintomaticoRespTb: data.sintomaticoRespTb ?? null,
        primeraVezAnio: data.primeraVezAnio ?? null,
        primeraVezUneme: data.primeraVezUneme ?? null,
      },
    }),
  ])

  // Diagnósticos CIE-10
  if (data.diagnosticos?.length) {
    await prisma.medicalNoteDiagnosis.createMany({
      data: data.diagnosticos.map(d => ({
        noteId: note.id,
        cie10Codigo: d.codigo,
        tipoDiagnostico: d.tipo ?? 'presuntivo',
      })),
    })
  }

  // Signos vitales
  const vitalsData = data.vitals
  if (vitalsData && Object.values(vitalsData).some(x => x != null)) {
    await prisma.vitals.create({
      data: {
        patientId,
        registradoPorId: session.userId,
        presionSistolica: vitalsData.presionSistolica ?? null,
        presionDiastolica: vitalsData.presionDiastolica ?? null,
        frecuenciaCardiaca: vitalsData.frecuenciaCardiaca ?? null,
        temperatura: vitalsData.temperatura ?? null,
        saturacionOxigeno: vitalsData.saturacionOxigeno ?? null,
        peso: vitalsData.peso ?? null,
        talla: vitalsData.talla ?? null,
        circunferenciaCintura: vitalsData.circunferenciaCintura ?? null,
        medicalNoteId: note.id,
      },
    })
  }

  void logAction({ action: 'creacion', resource: 'medical_note', resourceId: note.id, userId: session.userId })
  const pName = patient ? patientFullName(patient) : ''
  const noteWithVitals = await prisma.medicalNote.findUnique({
    where: { id: note.id },
    include: { vitals: { orderBy: { createdAt: 'desc' }, take: 1 } },
  })
  const finalV = noteWithVitals?.vitals?.[0] || null
  return mapEvolution(note, pName, session.name, [], [], finalV)
}

// ─── Edición pre-firma ────────────────────────────────────────────────────────

export async function updateEvolutionNote(
  noteId: string,
  data: {
    motivoConsulta?: string
    subjetivo?: string
    objetivo?: string
    analisis?: string
    plan?: string
    servicioAtencion?: number
    sintomaticoRespTb?: number
    primeraVezAnio?: number
    primeraVezUneme?: number
    vitals?: {
      presionSistolica?: number; presionDiastolica?: number
      frecuenciaCardiaca?: number; temperatura?: number
      saturacionOxigeno?: number; peso?: number; talla?: number
      circunferenciaCintura?: number
    }
  },
): Promise<EvolutionNote> {
  const session = await verifySession()
  if (session.role !== 'medico') throw new Error('Solo el médico puede modificar notas.')

  const existing = await prisma.medicalNote.findUnique({
    where: { id: noteId },
    select: { firmada: true, medicoId: true, patientId: true },
  })
  if (!existing) throw new Error('Nota no encontrada.')
  if (existing.firmada) {
    throw new Error('Esta nota ya fue firmada y no se puede modificar. Use un adendum.')
  }

  const [patient, updated] = await Promise.all([
    prisma.patient.findUnique({ where: { id: existing.patientId } }),
    prisma.medicalNote.update({
      where: { id: noteId },
      data: {
        motivoConsulta: data.motivoConsulta ?? null,
        subjetivo: data.subjetivo ?? null,
        objetivo: data.objetivo ?? null,
        analisis: data.analisis ?? null,
        plan: data.plan ?? null,
        servicioAtencion: data.servicioAtencion ?? null,
        sintomaticoRespTb: data.sintomaticoRespTb ?? null,
        primeraVezAnio: data.primeraVezAnio ?? null,
        primeraVezUneme: data.primeraVezUneme ?? null,
      },
      include: {
        medico: { select: { name: true } },
        vitals: {
          orderBy: { createdAt: 'desc' },
          take: 1,
        },
      },
    }),
  ])

  // Actualizar o crear signos vitales vinculados
  let finalV: EvolutionNote['vitals'] = updated.vitals?.[0] || null
  const vitalsData = data.vitals
  if (vitalsData) {
    const existingVitals = updated.vitals?.[0]
    const hasValues = Object.values(vitalsData).some(x => x != null)

    const vFields = {
      presionSistolica: vitalsData.presionSistolica ?? null,
      presionDiastolica: vitalsData.presionDiastolica ?? null,
      frecuenciaCardiaca: vitalsData.frecuenciaCardiaca ?? null,
      temperatura: vitalsData.temperatura ?? null,
      saturacionOxigeno: vitalsData.saturacionOxigeno ?? null,
      peso: vitalsData.peso ?? null,
      talla: vitalsData.talla ?? null,
      circunferenciaCintura: vitalsData.circunferenciaCintura ?? null,
    }

    if (existingVitals) {
      if (hasValues) {
        finalV = await prisma.vitals.update({
          where: { id: existingVitals.id },
          data: vFields,
        })
      } else {
        await prisma.vitals.delete({ where: { id: existingVitals.id } })
        finalV = null
      }
    } else if (hasValues) {
      finalV = await prisma.vitals.create({
        data: {
          patientId: existing.patientId,
          medicalNoteId: noteId,
          registradoPorId: session.userId,
          ...vFields,
        },
      })
    }
  }

  void logAction({ action: 'modificacion', resource: 'medical_note', resourceId: noteId, userId: session.userId })
  const pName = patient ? patientFullName(patient) : ''
  return mapEvolution(updated, pName, updated.medico?.name ?? session.name, [], [], finalV)
}

export async function createPrescription(
  patientId: string,
  medications: PrescriptionMedication[],
  diagnosis?: string,
): Promise<Prescription> {
  const session = await requireMedico()
  const recetaId = randomUUID()

  const [patient, , clinicCfg, latestVitals] = await Promise.all([
    prisma.patient.findUnique({ where: { id: patientId } }),
    prisma.prescription.createMany({
      data: medications.map(med => ({
        recetaId,
        patientId,
        medicoId: session.userId,
        medicamento: med.name,
        nombreComercial: med.brandName ?? null,
        presentacion: med.presentation ?? null,
        dosis: med.dose,
        via: med.route ?? null,
        frecuencia: med.frequency,
        duracion: med.duration ?? null,
        indicaciones: med.instructions ?? null,
        instruccionesGenerales: diagnosis ?? null,
      })),
    }),
    getClinicConfigFromDB(),
    prisma.vitals.findFirst({
      where: { patientId },
      orderBy: { createdAt: 'desc' },
      select: { peso: true, talla: true, temperatura: true, presionSistolica: true, presionDiastolica: true, frecuenciaCardiaca: true, frecuenciaRespiratoria: true, saturacionOxigeno: true, glucosa: true },
    }),
  ])

  const rows = await prisma.prescription.findMany({ where: { recetaId } })
  void logAction({ action: 'creacion', resource: 'prescription', resourceId: recetaId, userId: session.userId })
  const pName = patient ? patientFullName(patient) : ''
  const patientClinical = patient
    ? { fechaNacimiento: patient.fechaNacimiento, sexo: patient.sexo, alergias: patient.alergias }
    : undefined
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return mapPrescription(rows, pName, clinicCfg as any, patientClinical, latestVitals)
}

export async function createConsentForm(
  patientId: string,
  data: { type: string; content: string },
): Promise<ConsentForm> {
  const session = await verifySession()
  if (session.role !== 'medico') throw new Error('Solo el médico puede crear consentimientos.')

  const [patient, consent] = await Promise.all([
    prisma.patient.findUnique({ where: { id: patientId } }),
    prisma.patientConsent.create({
      data: {
        patientId,
        medicoId: session.userId,
        tipoConsentimiento: data.type,
        consentTexto: data.content,
      },
    }),
  ])

  const pName = patient ? patientFullName(patient) : ''
  return mapConsent(consent, pName, session.name)
}

// ─── Firma electrónica ────────────────────────────────────────────────────────

export async function signEvolutionNoteInDB(id: string): Promise<EvolutionNote> {
  const session = await verifySession()
  if (session.role !== 'medico') throw new Error('Solo el médico puede firmar notas.')

  const fechaFirma = new Date()
  // Serializable: lo que se sella es exactamente lo que queda guardado
  const { patient, signed, hash } = await prisma.$transaction(async tx => {
    const nota = await tx.medicalNote.findUnique({
      where: { id },
      include: {
        patient: true,
        medico: { select: { name: true } },
        addendums: { orderBy: { fecha: 'asc' } },
        diagnoses: {
          include: { cie10: { select: { descripcion: true } } },
          orderBy: { createdAt: 'asc' },
        },
        vitals: { orderBy: { createdAt: 'desc' } },
      },
    })
    if (!nota) throw new Error('Nota no encontrada.')
    if (nota.firmada) throw new Error('Esta nota ya fue firmada.')

    const firma = { firmada: true, fechaFirma, firmaUserId: session.userId }
    const hash = sealNote({ ...nota, ...firma })
    await tx.medicalNote.update({ where: { id }, data: { ...firma, firmaHash: hash } })
    return { patient: nota.patient, signed: { ...nota, ...firma, firmaHash: hash }, hash }
  }, { isolationLevel: 'Serializable' })

  void logAction({
    action: 'firma',
    resource: 'medical_note',
    resourceId: id,
    userId: session.userId,
    details: { firmaHash: hash, fechaFirma: fechaFirma.toISOString() },
  })

  const pName = patient ? patientFullName(patient) : ''
  const addAuthorIds = Array.from(new Set(signed.addendums.map(a => a.authorId).filter((x): x is string => !!x)))
  const addAuthors = addAuthorIds.length
    ? await prisma.staffUser.findMany({ where: { id: { in: addAuthorIds } }, select: { id: true, name: true } })
    : []
  const nameById = new Map(addAuthors.map(u => [u.id, u.name]))
  const addendums = signed.addendums.map(a => mapAddendum(a, nameById.get(a.authorId ?? '') ?? 'Sistema'))
  const diagnosticos: NoteDiagnostico[] = signed.diagnoses.map(d => ({
    codigo: d.cie10Codigo,
    descripcion: d.cie10.descripcion,
    tipo: d.tipoDiagnostico,
  }))
  const v = signed.vitals?.[0] || null

  return mapEvolution(signed, pName, signed.medico?.name ?? session.name, addendums, diagnosticos, v, isNoteIntact(signed))
}

export async function signPrescriptionInDB(recetaId: string, firmaImagen?: string): Promise<{ firmaHash: string }> {
  const session = await verifySession()
  if (session.role !== 'medico') throw new Error('Solo el médico puede firmar recetas.')

  const fechaFirma = new Date()
  const { rows, hash } = await prisma.$transaction(async tx => {
    const rows = await tx.prescription.findMany({
      where: { recetaId },
      include: { patient: { select: { nombre: true, apellidoPaterno: true, apellidoMaterno: true, email: true } } },
    })
    if (!rows.length) throw new Error('Receta no encontrada.')
    if (rows.some(r => r.firmada)) throw new Error('Esta receta ya fue firmada')

    const firma = { firmada: true, firmaImagen: firmaImagen ?? null, fechaFirma, firmaUserId: session.userId }
    const hash = sealPrescription(rows.map(r => ({ ...r, ...firma })))
    await tx.prescription.updateMany({ where: { recetaId }, data: { ...firma, firmaHash: hash } })
    return { rows, hash }
  }, { isolationLevel: 'Serializable' })
  void logAction({ action: 'firma', resource: 'prescription', resourceId: recetaId, userId: session.userId })

  // Fire-and-forget — email de receta firmada al paciente
  const first = rows[0]
  if (first?.patient.email) {
    const cfg = await getClinicConfigFromDB()
    sendSignedPrescriptionEmail(
      {
        patientName: patientFullName(first.patient),
        patientEmail: decrypt(first.patient.email),
        doctorName: cfg.doctorName,
        fecha: fechaFirma.toISOString().split('T')[0],
        prescriptionId: recetaId,
        firmaHash: hash,
        diagnostico: first.instruccionesGenerales ?? undefined,
        medications: rows.map(r => ({
          name: r.medicamento,
          brandName: r.nombreComercial ?? undefined,
          dose: r.dosis,
          frequency: r.frecuencia,
          duration: r.duracion ?? undefined,
          route: r.via ?? undefined,
        })),
      },
      cfg,
    ).catch(err => console.error('[mailer] Error enviando email de receta firmada:', err))
  }

  return { firmaHash: hash }
}

const FIRMA_PNG = /^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/
const MAX_FIRMA = 300_000

function validarFirma(firma: string, de: string): string {
  if (typeof firma !== 'string' || firma.length > MAX_FIRMA || !FIRMA_PNG.test(firma)) {
    throw new Error(`Falta la firma de ${de} o no es válida.`)
  }
  return firma
}

function validarNombre(nombre: string, de: string): string {
  const limpio = typeof nombre === 'string' ? nombre.trim() : ''
  if (limpio.length < 3 || limpio.length > 200) throw new Error(`Escribe el nombre completo de ${de}.`)
  return limpio
}

export async function signConsentInDB(id: string, data: ConsentSignatures): Promise<ConsentForm> {
  const session = await verifySession()
  if (session.role !== 'medico') throw new Error('Solo el médico puede registrar la aceptación del consentimiento.')

  const [t1, t2] = data.witnesses
  const firma = {
    aceptado: true,
    fechaAceptacion: new Date(),
    firmaUserId: session.userId,
    signatureMethod: 'presencial',
    nombreFirmante: validarNombre(data.signerName, 'quien firma'),
    parentescoRepresentante: data.signerRelation.trim().slice(0, 100) || null,
    signatureData: validarFirma(data.signature, 'el paciente o su representante'),
    nombreTestigo1: validarNombre(t1.name, 'el primer testigo'),
    firmaTestigo1: validarFirma(t1.signature, 'el primer testigo'),
    nombreTestigo2: validarNombre(t2.name, 'el segundo testigo'),
    firmaTestigo2: validarFirma(t2.signature, 'el segundo testigo'),
  }

  const { patient, ...signed } = await prisma.$transaction(async tx => {
    const consent = await tx.patientConsent.findUnique({ where: { id }, include: { patient: true } })
    if (!consent) throw new Error('Consentimiento no encontrado.')
    if (consent.aceptado) throw new Error('Este consentimiento ya fue firmado.')

    const firmaHash = sealConsent({ ...consent, ...firma })
    await tx.patientConsent.update({ where: { id }, data: { ...firma, firmaHash } })
    return { ...consent, ...firma, firmaHash }
  }, { isolationLevel: 'Serializable' })

  void logAction({
    action: 'firma', resource: 'patient_consent', resourceId: id, userId: session.userId,
    details: { firmaHash: signed.firmaHash },
  })
  return mapConsent(signed, patientFullName(patient), session.name)
}

// ─── Adenda ───────────────────────────────────────────────────────────────────

export async function createAddendum(noteId: string, contenido: string): Promise<NoteAddendum> {
  const session = await verifySession()
  if (session.role !== 'medico') throw new Error('Solo el médico puede agregar adendums.')

  const trimmed = contenido.trim()
  if (trimmed.length < 5) throw new Error('El contenido del adendum es demasiado corto.')
  if (trimmed.length > 5000) throw new Error('El adendum excede 5000 caracteres.')

  const note = await prisma.medicalNote.findUnique({
    where: { id: noteId },
    select: { id: true, firmada: true },
  })
  if (!note) throw new Error('Nota no encontrada.')
  if (!note.firmada) {
    throw new Error('Solo se pueden agregar adendums a notas firmadas. Edite la nota directamente.')
  }

  const datos = {
    id: randomUUID(),
    noteId,
    contenido: trimmed,
    authorId: session.userId,
    fecha: new Date(),
  }
  const hash = sealAddendum(datos)
  const addendum = await prisma.medicalNoteAddendum.create({ data: { ...datos, firmaHash: hash } })

  void logAction({
    action: 'creacion',
    resource: 'addendum',
    resourceId: addendum.id,
    userId: session.userId,
    details: { noteId, firmaHash: hash },
  })

  return mapAddendum(addendum, session.name)
}
