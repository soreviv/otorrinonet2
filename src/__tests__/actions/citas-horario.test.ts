// Reglas de horario contra una agenda en memoria que SÍ aplica los filtros de la consulta.
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Cita = { id: string; scheduledAt: Date; status: string; actionToken: string }
const m = vi.hoisted(() => ({ citas: [] as Cita[], feriados: [] as { date: string }[], bloqueos: [] as { startDate: Date; endDate: Date }[], turno: Promise.resolve() as Promise<unknown>, patientCreate: vi.fn() }))
type Where = { scheduledAt: { gte: Date; lte: Date }; status: { in: string[] }; id?: { not: string } }

vi.mock('@/lib/prisma', () => {
  const pausa = () => new Promise(r => setTimeout(r, 2))
  const db = {
    $executeRaw: async () => 1,
    clinicConfig: { findUnique: async () => ({ appointmentDurationMin: 30, diasFeriados: m.feriados }) },
    blockedPeriod: { findMany: async () => m.bloqueos },
    appointment: {
      findFirst: async ({ where: w }: { where: Where }) => {
        await pausa()
        return m.citas.find(c => c.scheduledAt >= w.scheduledAt.gte && c.scheduledAt <= w.scheduledAt.lte
          && w.status.in.includes(c.status) && c.id !== w.id?.not) ?? null
      },
      findUnique: async ({ where }: { where: { actionToken: string } }) => m.citas.find(c => c.actionToken === where.actionToken) ?? null,
      create: async ({ data }: { data: Cita }) => { await pausa(); m.citas.push({ ...data, id: `c${m.citas.length}` }) },
      update: async ({ where, data }: { where: { id: string }; data: Partial<Cita> }) => { Object.assign(m.citas.find(c => c.id === where.id)!, data) },
    },
    patient: { findMany: async () => [], count: async () => 0, create: m.patientCreate },
  }
  // El candado de PostgreSQL deja pasar una transacción a la vez
  const $transaction = (fn: (tx: typeof db) => Promise<unknown>) => (m.turno = m.turno.catch(() => {}).then(() => fn(db)))
  return { prisma: { ...db, $transaction } }
})
vi.mock('@/lib/dal', () => ({ verifySession: vi.fn() }))
vi.mock('@/lib/audit', () => ({ logAction: vi.fn() }))
vi.mock('@/lib/turnstile', () => ({ verifyTurnstileToken: vi.fn().mockResolvedValue(true) }))
vi.mock('@/lib/clinic-config', () => ({ getClinicConfigFromDB: vi.fn().mockResolvedValue({}) }))
vi.mock('@/lib/ntfy', () => ({ sendStaffPush: vi.fn() }))
vi.mock('@/lib/mailer', () => {
  const f = vi.fn().mockResolvedValue(undefined)
  return { sendAppointmentConfirmationToPatient: f, sendAppointmentNotificationToDoctor: f, sendAppointmentReschedule: f, sendAppointmentCancellation: f, sendAppointmentChangeToClinic: f }
})

import { rescheduleAppointmentByToken, submitAppointmentRequest } from '@/app/actions/appointments'

const dia = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10)
const F = dia(10)
const agendar = (time: string, date = F) => submitAppointmentRequest({
  date, time, patientName: 'Ana López', phone: '5512345678', email: 'ana@ejemplo.com', reason: 'Dolor de oído', captchaToken: 't' })
const existente = (hora: string, status = 'pendiente', id = 'x') =>
  m.citas.push({ id, status, actionToken: `t-${id}`, scheduledAt: new Date(`${F}T${hora}:00-06:00`) })

beforeEach(() => {
  m.citas.length = 0; m.feriados = []; m.bloqueos = []; m.turno = Promise.resolve()
  m.patientCreate.mockResolvedValue({ id: 'p1' })
})

describe('horario de las citas', () => {
  it.each([['10:00', false], ['09:45', false], ['10:15', false], ['09:30', true], ['10:30', true]])(
    'con una cita a las 10:00, pedir las %s → aceptada: %s', async (hora, ok) => {
      existente('10:00')
      expect((await agendar(hora)).ok).toBe(ok)
    })
  it('una cita cancelada libera el horario', async () => {
    existente('10:00', 'cancelada')
    expect((await agendar('10:00')).ok).toBe(true)
  })
  it('guarda la hora del consultorio (CDMX)', async () => {
    await agendar('10:00')
    expect(m.citas[0].scheduledAt.toISOString()).toBe(`${F}T16:00:00.000Z`)
  })
  it('si dos personas piden el mismo horario a la vez, solo una lo obtiene', async () => {
    const r = await Promise.all([agendar('10:00'), agendar('10:00'), agendar('10:15')])
    expect(r.filter(x => x.ok)).toHaveLength(1)
    expect(m.citas).toHaveLength(1)
  })
  it('dos reagendamientos simultáneos al mismo horario: solo uno pasa', async () => {
    existente('08:00', 'pendiente', 'a'); existente('09:00', 'pendiente', 'b')
    const r = await Promise.all([rescheduleAppointmentByToken('t-a', F, '12:00'), rescheduleAppointmentByToken('t-b', F, '12:00')])
    expect(r.filter(x => x.ok)).toHaveLength(1)
  })
  it('reagendar unos minutos no choca con la propia cita', async () => {
    existente('10:00')
    expect((await rescheduleAppointmentByToken('t-x', F, '10:15')).ok).toBe(true)
  })
  it('rechaza días feriados y todos los días de un bloqueo, también al reagendar', async () => {
    m.feriados = [{ date: dia(5) }]
    m.bloqueos = [{ startDate: new Date(`${dia(20)}T12:00:00Z`), endDate: new Date(`${dia(22)}T12:00:00Z`) }]
    existente('10:00')
    for (const n of [5, 20, 21, 22]) {
      expect((await agendar('12:00', dia(n))).ok).toBe(false)
      expect((await rescheduleAppointmentByToken('t-x', dia(n), '12:00')).ok).toBe(false)
    }
    expect((await agendar('12:00', dia(23))).ok).toBe(true)
  })
  it('rechaza fechas pasadas o inexistentes, también al reagendar', async () => {
    existente('10:00')
    for (const [f, h] of [[dia(-2), '10:00'], ['2027-13-45', '10:00'], [F, '99:99']]) {
      expect((await agendar(h, f)).ok).toBe(false)
      expect((await rescheduleAppointmentByToken('t-x', f, h)).ok).toBe(false)
    }
    expect(m.citas).toHaveLength(1)
  })
})
