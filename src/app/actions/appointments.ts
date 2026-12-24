'use server'

import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { fromZonedTime, formatInTimeZone } from 'date-fns-tz'
import { verifyTurnstileToken } from '@/lib/turnstile'
import { prisma } from '@/lib/prisma'
import type { Prisma } from '@/generated/prisma'
import { getClinicConfigFromDB } from '@/lib/clinic-config'
import { decrypt, encrypt } from '@/lib/crypto'
import { findExistingPatient } from '@/lib/patient-matching'
import { parseHispanicFullName, formatExpedienteNumber } from '@/lib/patient-utils'
import {
  sendAppointmentConfirmationToPatient,
  sendAppointmentNotificationToDoctor,
  sendAppointmentReschedule,
  sendAppointmentCancellation,
  sendAppointmentChangeToClinic,
  type AppointmentEmailData,
} from '@/lib/mailer'
import { sendStaffPush } from '@/lib/ntfy'

const CDMX = 'America/Mexico_City'

const HORARIO_OCUPADO = 'Ese horario ya no está disponible. Por favor elige otro.'

type Tx = Prisma.TransactionClient

async function horarioOcupado(db: Tx, inicio: Date, durationMs: number, exceptoId?: string): Promise<boolean> {
  const cita = await db.appointment.findFirst({
    where: {
      scheduledAt: {
        gte: new Date(inicio.getTime() - durationMs + 1),
        lte: new Date(inicio.getTime() + durationMs - 1),
      },
      status: { in: ['pendiente', 'confirmada'] },
      ...(exceptoId ? { id: { not: exceptoId } } : {}),
    },
  })
  return cita !== null
}

/**
 * Comprueba y guarda bajo un candado de PostgreSQL, para que dos personas que piden
 * el mismo horario a la vez no lo obtengan ambas. Devuelve false si está ocupado.
 */
async function guardarSiLibre(
  inicio: Date, durationMs: number, guardar: (tx: Tx) => Promise<unknown>, exceptoId?: string,
): Promise<boolean> {
  return prisma.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('agenda-citas'))`
    if (await horarioOcupado(tx, inicio, durationMs, exceptoId)) return false
    await guardar(tx)
    return true
  })
}

const AppointmentPayloadSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Fecha inválida'),
  time: z.string().regex(/^\d{2}:\d{2}$/, 'Hora inválida'),
  patientName: z.string().min(2, 'Nombre muy corto').max(120),
  phone: z.string().min(8).max(20),
  email: z.string().email('Correo inválido'),
  reason: z.string().min(5, 'Describa su motivo').max(1000),
  appointmentType: z.string().optional(),
  captchaToken: z.string().min(1),
})

export type AppointmentRequestPayload = z.infer<typeof AppointmentPayloadSchema>

export async function submitAppointmentRequest(
  payload: AppointmentRequestPayload
): Promise<{ ok: boolean; error?: string }> {
  // 1. Validación Zod
  const parsed = AppointmentPayloadSchema.safeParse(payload)
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? 'Datos inválidos' }
  }
  const data = parsed.data

  // 2. Captcha
  const valid = await verifyTurnstileToken(data.captchaToken, { action: 'agendar_cita' })
  if (!valid) return { ok: false, error: 'Verificación de seguridad fallida. Intenta de nuevo.' }

  // 3. Fecha no en el pasado (zona horaria CDMX, margen de 30 min)
  const scheduledAt = fromZonedTime(`${data.date}T${data.time}`, CDMX)
  const now = new Date()
  if (Number.isNaN(scheduledAt.getTime())) return { ok: false, error: 'Fecha u hora inválida.' }
  if (scheduledAt.getTime() < now.getTime() - 30 * 60 * 1000) {
    return { ok: false, error: 'No es posible agendar citas en el pasado.' }
  }

  // 4. Días bloqueados (feriados + bloqueos dinámicos)
  const [clinicRow, blockedDates] = await Promise.all([
    prisma.clinicConfig.findUnique({ where: { id: 'singleton' } }),
    import('./configuracion').then(m => m.getPublicBlockedDates())
  ])
  if (blockedDates.includes(data.date)) {
    return { ok: false, error: 'El consultorio no tiene disponibilidad ese día.' }
  }

  const cfg = await getClinicConfigFromDB()

  // 5. Sin solapamiento — una cita ocupa appointmentDurationMin minutos
  const durationMs = (clinicRow?.appointmentDurationMin ?? 30) * 60 * 1000
  if (await horarioOcupado(prisma, scheduledAt, durationMs)) {
    return { ok: false, error: HORARIO_OCUPADO }
  }

  // 6. Crear o reutilizar expediente del paciente
  const patientId = await findOrCreatePortalPatient(data.patientName, data.email, data.phone)

  // 7. Crear cita
  const actionToken = randomUUID()
  const guardada = await guardarSiLibre(scheduledAt, durationMs, tx => tx.appointment.create({
    data: {
      scheduledAt,
      status: 'pendiente',
      notes: data.reason || null,
      bookingSource: 'portal',
      patientName: data.patientName,
      patientEmail: encrypt(data.email),
      patientPhone: encrypt(data.phone),
      appointmentType: data.appointmentType ?? 'primera_vez',
      actionToken,
      patientId,
    },
  }))
  if (!guardada) return { ok: false, error: HORARIO_OCUPADO }

  // Fire-and-forget — los errores de email no bloquean la respuesta al paciente
  const emailData: AppointmentEmailData = {
    patientName: data.patientName,
    patientEmail: data.email,
    fecha: data.date,
    hora: data.time,
    appointmentType: data.appointmentType ?? 'primera_vez',
    actionToken,
    motivo: data.reason || null,
  }
  Promise.all([
    sendAppointmentConfirmationToPatient(emailData, cfg),
    sendAppointmentNotificationToDoctor(emailData, cfg),
  ]).catch(err => console.error('[mailer] Error enviando emails de cita:', err))

  sendStaffPush({
    title: 'Nueva cita agendada',
    message: `${data.patientName} — ${data.date} ${data.time}`,
    tags: ['calendar'],
    click: `${process.env.NEXT_PUBLIC_APP_URL ?? ''}/staff/agenda`,
  })

  return { ok: true }
}

export async function confirmAppointmentByToken(
  token: string,
): Promise<{ ok: boolean; error?: string }> {
  if (!token) return { ok: false, error: 'Token inválido.' }

  const appointment = await prisma.appointment.findUnique({ where: { actionToken: token } })
  if (!appointment) return { ok: false, error: 'Enlace inválido o expirado.' }
  if (appointment.status === 'cancelada') return { ok: false, error: 'Esta cita ya fue cancelada.' }

  if (!appointment.patientConfirmed) {
    await prisma.appointment.update({
      where: { id: appointment.id },
      data: { patientConfirmed: true },
    })
  }
  return { ok: true }
}

export async function cancelAppointmentByToken(
  token: string,
): Promise<{ ok: boolean; error?: string }> {
  if (!token) return { ok: false, error: 'Token inválido.' }

  const appointment = await prisma.appointment.findUnique({ where: { actionToken: token } })
  if (!appointment) return { ok: false, error: 'Enlace inválido o expirado.' }
  if (appointment.status === 'cancelada') return { ok: true }

  await prisma.appointment.update({
    where: { id: appointment.id },
    data: { status: 'cancelada' },
  })

  const patientEmail = appointment.patientEmail && decrypt(appointment.patientEmail)
  if (patientEmail && appointment.patientName) {
    const cfg = await getClinicConfigFromDB()
    sendAppointmentCancellation(
      {
        patientName: appointment.patientName,
        patientEmail,
        fecha: formatInTimeZone(appointment.scheduledAt, CDMX, 'yyyy-MM-dd'),
        hora: formatInTimeZone(appointment.scheduledAt, CDMX, 'HH:mm'),
      },
      cfg,
      'patient',
    ).catch(err => console.error('[mailer] Error enviando email de cancelación:', err))
  }

  notifyClinicOfPatientChange({
    kind: 'cancelada',
    patientName: appointment.patientName,
    patientEmail,
    scheduledAt: appointment.scheduledAt,
  })

  return { ok: true }
}

export async function rescheduleAppointmentByToken(
  token: string,
  newDate: string,
  newTime: string,
): Promise<{ ok: boolean; error?: string }> {
  if (!token) return { ok: false, error: 'Token inválido.' }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(newDate)) return { ok: false, error: 'Fecha inválida.' }
  if (!/^\d{2}:\d{2}$/.test(newTime)) return { ok: false, error: 'Hora inválida.' }

  const appointment = await prisma.appointment.findUnique({ where: { actionToken: token } })
  if (!appointment) return { ok: false, error: 'Enlace inválido o expirado.' }
  if (appointment.status === 'cancelada') return { ok: false, error: 'Esta cita ya fue cancelada.' }

  const newScheduledAt = fromZonedTime(`${newDate}T${newTime}`, CDMX)
  if (Number.isNaN(newScheduledAt.getTime())) return { ok: false, error: 'Fecha u hora inválida.' }
  if (newScheduledAt.getTime() < Date.now() - 30 * 60 * 1000) {
    return { ok: false, error: 'No es posible agendar citas en el pasado.' }
  }

  const [clinicRow, blockedDates] = await Promise.all([
    prisma.clinicConfig.findUnique({ where: { id: 'singleton' } }),
    import('./configuracion').then(m => m.getPublicBlockedDates())
  ])
  if (blockedDates.includes(newDate)) {
    return { ok: false, error: 'El consultorio no tiene disponibilidad ese día.' }
  }

  const durationMs   = (clinicRow?.appointmentDurationMin ?? 30) * 60 * 1000
  const cfg = await getClinicConfigFromDB()

  const guardada = await guardarSiLibre(newScheduledAt, durationMs, tx => tx.appointment.update({
    where: { id: appointment.id },
    data: { scheduledAt: newScheduledAt, status: 'pendiente', patientConfirmed: false },
  }), appointment.id)
  if (!guardada) return { ok: false, error: HORARIO_OCUPADO }

  const patientEmail = appointment.patientEmail && decrypt(appointment.patientEmail)
  if (patientEmail && appointment.patientName) {
    const emailData: AppointmentEmailData = {
      patientName: appointment.patientName,
      patientEmail,
      fecha: newDate,
      hora: newTime,
      appointmentType: appointment.appointmentType ?? 'primera_vez',
      actionToken: token,
    }
    sendAppointmentReschedule(emailData, cfg).catch(err =>
      console.error('[mailer] Error enviando email de reagendamiento:', err),
    )
  }

  notifyClinicOfPatientChange({
    kind: 'reagendada',
    patientName: appointment.patientName,
    patientEmail,
    scheduledAt: appointment.scheduledAt,
    nuevaFecha: newDate,
    nuevaHora: newTime,
  })

  return { ok: true }
}

// ─── Helpers internos ─────────────────────────────────────────────────────────

/**
 * Avisa al consultorio (correo + push ntfy) que el paciente canceló o reagendó desde
 * su enlace. Fire-and-forget: nunca lanza, para no revertir una acción ya guardada.
 */
function notifyClinicOfPatientChange(data: {
  kind: 'cancelada' | 'reagendada'
  patientName: string | null
  patientEmail: string | null
  scheduledAt: Date
  nuevaFecha?: string
  nuevaHora?: string
}): void {
  try {
    const fecha  = formatInTimeZone(data.scheduledAt, CDMX, 'yyyy-MM-dd')
    const hora   = formatInTimeZone(data.scheduledAt, CDMX, 'HH:mm')
    const nombre = data.patientName ?? 'Paciente'

    getClinicConfigFromDB()
      .then(cfg => sendAppointmentChangeToClinic(
        {
          kind: data.kind,
          patientName: nombre,
          patientEmail: data.patientEmail,
          fecha,
          hora,
          nuevaFecha: data.nuevaFecha,
          nuevaHora: data.nuevaHora,
        },
        cfg,
      ))
      .catch(err => console.error(`[mailer] Error enviando aviso de cita ${data.kind} al consultorio:`, err))

    sendStaffPush(data.kind === 'cancelada'
      ? {
          title: 'Cita cancelada por el paciente',
          message: `${nombre} — ${fecha} ${hora}`,
          tags: ['x'],
          click: `${process.env.NEXT_PUBLIC_APP_URL ?? ''}/staff/agenda`,
        }
      : {
          title: 'Cita reagendada por el paciente',
          message: `${nombre} — de ${fecha} ${hora} a ${data.nuevaFecha} ${data.nuevaHora}`,
          tags: ['calendar'],
          click: `${process.env.NEXT_PUBLIC_APP_URL ?? ''}/staff/agenda`,
        })
  } catch (err) {
    console.error(`[notify] Error preparando aviso de cita ${data.kind}:`, err)
  }
}

// parseHispanicFullName y formatExpedienteNumber se importan desde @/lib/patient-utils

// ─── Preregistro del paciente ─────────────────────────────────────────────────

const PreregistroSchema = z.object({
  token:           z.string().min(1),
  fechaNacimiento: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Fecha inválida'),
  sexo:            z.enum(['masculino', 'femenino', 'otro']),
  curp:            z.string().max(18).optional(),
  domicilio:       z.string().max(300).optional(),
  alergias:        z.array(z.string().max(100)).max(20).optional(),
  medicamentos:    z.string().max(1000).optional(),
  antecedentes:    z.string().max(2000).optional(),
  ipAddress:       z.string().optional(),
})

export type PreregistroPayload = z.infer<typeof PreregistroSchema>

export async function submitPreregistro(
  payload: PreregistroPayload,
): Promise<{ ok: boolean; error?: string }> {
  const parsed = PreregistroSchema.safeParse(payload)
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? 'Datos inválidos.' }
  const d = parsed.data

  const appointment = await prisma.appointment.findUnique({ where: { actionToken: d.token } })
  if (!appointment) return { ok: false, error: 'Enlace inválido o expirado.' }
  if (appointment.status === 'cancelada') return { ok: false, error: 'Esta cita ya fue cancelada.' }
  if (!appointment.patientId) return { ok: false, error: 'No se encontró el expediente asociado a esta cita.' }

  // Idempotencia: si ya completó el preregistro, retornar éxito
  if (appointment.preregistroAt) return { ok: true }

  const fechaNac = new Date(d.fechaNacimiento + 'T12:00:00')

  await prisma.$transaction([
    // Actualizar datos del paciente
    prisma.patient.update({
      where: { id: appointment.patientId },
      data: {
        fechaNacimiento: fechaNac,
        sexo: d.sexo,
        curp:     d.curp      ? encrypt(d.curp)      : undefined,
        direccion: d.domicilio ? encrypt(d.domicilio) : undefined,
        alergias: d.alergias ?? [],
        antecedentesPersonalesPatologicos: d.antecedentes
          ? (d.medicamentos ? `Medicamentos: ${d.medicamentos}\n\n${d.antecedentes}` : d.antecedentes)
          : (d.medicamentos ? `Medicamentos: ${d.medicamentos}` : undefined),
      },
    }),
    // Registrar aceptación del aviso de privacidad
    prisma.patientConsent.create({
      data: {
        patientId:          appointment.patientId,
        tipoConsentimiento: 'aviso_privacidad',
        version:            '2.0',
        aceptado:           true,
        fechaAceptacion:    new Date(),
        ipAddress:          d.ipAddress ?? null,
      },
    }),
    // Marcar preregistro completado
    prisma.appointment.update({
      where: { id: appointment.id },
      data:  { preregistroAt: new Date() },
    }),
  ])

  return { ok: true }
}

async function findOrCreatePortalPatient(fullName: string, email: string, phone: string): Promise<string | null> {
  try {
    // 1. Evitar expedientes duplicados: buscar si ya existe un paciente con este correo o celular
    const existing = await findExistingPatient({ email, phone })
    if (existing) {
      // Reutilizar el expediente existente. Si no tenía teléfono o correo registrado, completarlo
      const updates: { telefono?: string; email?: string } = {}
      if (!existing.patient.telefono && phone) {
        updates.telefono = encrypt(phone)
      }
      if (!existing.patient.email && email) {
        updates.email = encrypt(email)
      }
      if (Object.keys(updates).length > 0) {
        await prisma.patient.update({
          where: { id: existing.patient.id },
          data: updates,
        })
      }
      return existing.patient.id
    }

    // 2. Si no existe expediente previo, crear uno nuevo
    const { nombre, apellidoPaterno, apellidoMaterno } = parseHispanicFullName(fullName)
    const year = new Date().getFullYear()
    const count = await prisma.patient.count()
    const expedienteNumber = formatExpedienteNumber(year, count + 1)

    const patient = await prisma.patient.create({
      data: {
        expedienteNumber,
        nombre,
        apellidoPaterno,
        apellidoMaterno: apellidoMaterno ?? null,
        fechaNacimiento: new Date('2000-01-01'),
        sexo: 'otro',
        telefono: phone ? encrypt(phone) : null,
        email: email ? encrypt(email) : null,
        status: 'activo',
      },
    })
    return patient.id
  } catch (err) {
    // No bloquear la cita si la creación del expediente falla
    console.error('[appointments] Error creando o asociando expediente desde portal:', err)
    return null
  }
}
