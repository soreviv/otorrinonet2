'use server'

import { prisma } from '@/lib/prisma'
import { decrypt } from '@/lib/crypto'
import { verifySession } from '@/lib/dal'
import { logAction } from '@/lib/audit'
import { formatInTimeZone } from 'date-fns-tz'
import type { Appointment, Service } from '@/lib/agenda-types'

const CDMX = 'America/Mexico_City'

export async function getAppointments(): Promise<Appointment[]> {
  await verifySession()
  const apts = await prisma.appointment.findMany({
    include: { patient: true, service: true, cobro: true },
    orderBy: { scheduledAt: 'asc' },
  })

  return apts.map(apt => {
    const patientName = apt.patient
      ? [apt.patient.nombre, apt.patient.apellidoPaterno, apt.patient.apellidoMaterno].filter(Boolean).join(' ')
      : apt.patientName ?? 'Paciente portal'

    const phone = apt.patient
      ? (apt.patient.telefono ? decrypt(apt.patient.telefono) : '')
      : decrypt(apt.patientPhone ?? '')

    const email = apt.patient
      ? (apt.patient.email ? decrypt(apt.patient.email) : '')
      : decrypt(apt.patientEmail ?? '')

    return {
      id: apt.id,
      patientName,
      phone,
      email,
      serviceId: apt.serviceId ?? null,
      serviceName: apt.service?.name ?? '—',
      date: formatInTimeZone(apt.scheduledAt, CDMX, 'yyyy-MM-dd'),
      time: formatInTimeZone(apt.scheduledAt, CDMX, 'HH:mm'),
      reason: apt.notes ?? '',
      status: apt.status as Appointment['status'],
      privacyAccepted: true,
      bookingSource: apt.bookingSource,
      patientConfirmed: apt.patientConfirmed,
      createdAt: apt.createdAt.toISOString(),
      cobro: apt.cobro ? {
        id: apt.cobro.id,
        tipoConsulta: apt.cobro.tipoConsulta,
        montoTotal: apt.cobro.montoTotal,
        metodoPago: apt.cobro.metodoPago,
        notasExtra: apt.cobro.notasExtra,
        facturado: apt.cobro.facturado,
        cobradoAt: apt.cobro.cobradoAt.toISOString(),
      } : null,
    }
  })
}

export async function getServices(): Promise<Service[]> {
  await verifySession()
  const services = await prisma.service.findMany({ where: { active: true }, orderBy: { name: 'asc' } })
  return services.map(s => ({
    id: s.id,
    name: s.name,
    duration: s.durationMins,
    description: s.description ?? '',
  }))
}

export async function updateAppointmentStatus(
  id: string,
  status: 'confirmada' | 'cancelada' | 'completada',
): Promise<void> {
  const session = await verifySession()
  await prisma.appointment.update({ where: { id }, data: { status } })
  await logAction({
    action: 'modificacion',
    resource: 'appointment',
    resourceId: id,
    userId: session.userId,
    details: { status },
  })
}
