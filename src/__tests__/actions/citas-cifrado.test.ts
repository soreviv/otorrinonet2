import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

// El cifrado NO se simula: se comprueba lo que de verdad quedaría en la base de datos.
const mocks = vi.hoisted(() => ({
  prisma: {
    $executeRaw: vi.fn(),
    $transaction: vi.fn(),
    clinicConfig: { findUnique: vi.fn() },
    appointment: { findFirst: vi.fn(), findUnique: vi.fn(), findMany: vi.fn(), create: vi.fn(), update: vi.fn() },
    patient: { findMany: vi.fn(), count: vi.fn(), create: vi.fn(), update: vi.fn() },
  },
  mailer: {
    sendAppointmentConfirmationToPatient: vi.fn(),
    sendAppointmentNotificationToDoctor: vi.fn(),
    sendAppointmentReschedule: vi.fn(),
    sendAppointmentCancellation: vi.fn(),
    sendAppointmentChangeToClinic: vi.fn(),
    sendReminderEmail: vi.fn(),
    sendNpsEmail: vi.fn(),
  },
}))

vi.mock('@/lib/prisma', () => ({ prisma: mocks.prisma }))
vi.mock('@/lib/mailer', () => mocks.mailer)
vi.mock('@/lib/turnstile', () => ({ verifyTurnstileToken: vi.fn().mockResolvedValue(true) }))
vi.mock('@/lib/clinic-config', () => ({ getClinicConfigFromDB: vi.fn().mockResolvedValue({}) }))
vi.mock('@/lib/ntfy', () => ({ sendStaffPush: vi.fn() }))
vi.mock('@/lib/dal', () => ({ verifySession: vi.fn().mockResolvedValue({ userId: 'u1', role: 'medico' }) }))
vi.mock('@/lib/audit', () => ({ logAction: vi.fn() }))
vi.mock('@/app/actions/configuracion', () => ({ getPublicBlockedDates: vi.fn().mockResolvedValue([]) }))

import { submitAppointmentRequest, cancelAppointmentByToken, rescheduleAppointmentByToken } from '@/app/actions/appointments'
import { getAppointments } from '@/app/actions/agenda'
import { POST as reminder } from '@/app/api/cron/reminder/route'
import { POST as nps } from '@/app/api/cron/nps/route'
import { decrypt, encrypt } from '@/lib/crypto'

const EMAIL = 'ana@example.com'
const PHONE = '5512345678'
const DIA = new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10)

const cita = (over = {}) => ({
  id: 'a1', status: 'pendiente', actionToken: 'tok', patientId: null, patient: null, service: null, cobro: null,
  serviceId: null, notes: 'Dolor de oído', bookingSource: 'portal', patientConfirmed: false,
  patientName: 'Ana García', patientEmail: encrypt(EMAIL), patientPhone: encrypt(PHONE),
  appointmentType: 'primera_vez', scheduledAt: new Date(`${DIA}T17:00:00Z`), createdAt: new Date(), ...over,
})

const cron = () => new NextRequest('http://localhost/api/cron', {
  method: 'POST', headers: { authorization: 'Bearer secreto-de-prueba' },
})

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubEnv('CRON_SECRET', 'secreto-de-prueba')
  for (const fn of Object.values(mocks.mailer)) fn.mockResolvedValue(undefined)
  const p = mocks.prisma
  p.$transaction.mockImplementation((fn: (tx: unknown) => unknown) => fn(p))
  p.clinicConfig.findUnique.mockResolvedValue({ appointmentDurationMin: 30 })
  p.appointment.findFirst.mockResolvedValue(null)
  p.appointment.create.mockResolvedValue({ id: 'a1' })
  p.appointment.update.mockResolvedValue({})
  p.patient.findMany.mockResolvedValue([])
  p.patient.count.mockResolvedValue(0)
  p.patient.create.mockResolvedValue({ id: 'p1' })
})

describe('correo y teléfono de las citas', () => {
  it('se guardan cifrados y el correo de confirmación sale a la dirección real', async () => {
    const res = await submitAppointmentRequest({
      date: DIA, time: '10:00', patientName: 'Ana García López', phone: PHONE, email: EMAIL,
      reason: 'Dolor de oído', captchaToken: 't',
    })
    expect(res).toEqual({ ok: true })

    const { data } = mocks.prisma.appointment.create.mock.calls[0][0]
    expect(JSON.stringify(data)).not.toContain(EMAIL)
    expect(JSON.stringify(data)).not.toContain(PHONE)
    expect(decrypt(data.patientEmail)).toBe(EMAIL)
    expect(decrypt(data.patientPhone)).toBe(PHONE)
    expect(mocks.mailer.sendAppointmentConfirmationToPatient.mock.calls[0][0].patientEmail).toBe(EMAIL)
  })

  it('se leen en claro en la agenda del personal', async () => {
    mocks.prisma.appointment.findMany.mockResolvedValue([cita()])
    expect((await getAppointments())[0]).toMatchObject({ email: EMAIL, phone: PHONE })
  })

  it('cancelar avisa al paciente y al consultorio con el correo real', async () => {
    mocks.prisma.appointment.findUnique.mockResolvedValue(cita())
    await cancelAppointmentByToken('tok')
    await vi.waitFor(() => expect(mocks.mailer.sendAppointmentChangeToClinic).toHaveBeenCalled())
    expect(mocks.mailer.sendAppointmentCancellation.mock.calls[0][0].patientEmail).toBe(EMAIL)
    expect(mocks.mailer.sendAppointmentChangeToClinic.mock.calls[0][0].patientEmail).toBe(EMAIL)
  })

  it('reagendar avisa al paciente y al consultorio con el correo real', async () => {
    mocks.prisma.appointment.findUnique.mockResolvedValue(cita())
    expect(await rescheduleAppointmentByToken('tok', DIA, '12:00')).toEqual({ ok: true })
    await vi.waitFor(() => expect(mocks.mailer.sendAppointmentChangeToClinic).toHaveBeenCalled())
    expect(mocks.mailer.sendAppointmentReschedule.mock.calls[0][0].patientEmail).toBe(EMAIL)
    expect(mocks.mailer.sendAppointmentChangeToClinic.mock.calls[0][0].patientEmail).toBe(EMAIL)
  })

  it.each([
    ['recordatorio', reminder, mocks.mailer.sendReminderEmail],
    ['encuesta', nps, mocks.mailer.sendNpsEmail],
  ])('el %s automático sale a la dirección real', async (_nombre, ruta, enviar) => {
    mocks.prisma.appointment.findMany.mockResolvedValue([cita()])
    expect(await (await ruta(cron())).json()).toMatchObject({ sent: 1, errors: [] })
    expect(enviar.mock.calls[0][0].patientEmail).toBe(EMAIL)
  })

  it('una cita antigua sin cifrar se sigue leyendo', async () => {
    mocks.prisma.appointment.findMany.mockResolvedValue([cita({ patientEmail: EMAIL, patientPhone: PHONE })])
    expect((await getAppointments())[0]).toMatchObject({ email: EMAIL, phone: PHONE })
  })
})
