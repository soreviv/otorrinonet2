'use server'

import { prisma } from '@/lib/prisma'
import { decrypt } from '@/lib/crypto'
import { checkRateLimit, clearRateLimit, recordFailure } from '@/lib/rate-limit'
import { generarCfdi, type DatosFiscales } from '@/lib/factura-com'
import { TIPOS_CONSULTA } from '@/lib/cobros-data'

/** Lo que el paciente escribe para identificarse. Se comprueba en CADA acción. */
export interface CredencialesAutofactura {
  expediente: string
  email: string
}

export interface PacienteAutofactura {
  expedienteNumber: string
  nombre: string
  apellidoPaterno: string
  apellidoMaterno: string | null
  email: string
  datosFiscales: {
    rfc: string | null
    razonSocialFiscal: string | null
    regimenFiscal: string | null
    cpFiscal: string | null
    usoCfdi: string | null
  }
}

export interface CobroPendiente {
  id: string
  appointmentId: string
  tipoConsulta: string
  tipoLabel: string
  montoTotal: number
  metodoPago: string
  cobradoAt: string
  fecha: string
}

// Un solo mensaje para todo: no revela si el expediente existe ni si está bloqueado.
const NO_COINCIDE =
  'Los datos no coinciden con ningún expediente. Revísalos; tras varios intentos hay que esperar 30 minutos.'

/** Estas acciones son públicas: nunca confiar en un id de paciente enviado por el navegador. */
async function identificarPaciente(cred: CredencialesAutofactura) {
  const expediente = typeof cred?.expediente === 'string' ? cred.expediente.trim() : ''
  const email = typeof cred?.email === 'string' ? cred.email.trim().toLowerCase() : ''
  if (!expediente || !email) return null

  const patient = await prisma.patient.findFirst({
    where: { expedienteNumber: { equals: expediente, mode: 'insensitive' }, status: 'activo' },
  })
  if (!patient) return null

  const rlKey = `autofactura:${patient.id}`
  if (checkRateLimit(rlKey).blocked) return null

  const registrado = patient.email ? decrypt(patient.email).trim().toLowerCase() : ''
  if (!registrado || registrado !== email) {
    recordFailure(rlKey)
    return null
  }
  clearRateLimit(rlKey)
  return { ...patient, email: registrado }
}

export async function buscarPacienteParaFactura(
  cred: CredencialesAutofactura,
): Promise<{ ok: true; paciente: PacienteAutofactura } | { ok: false; error: string }> {
  const patient = await identificarPaciente(cred)
  if (!patient) return { ok: false, error: NO_COINCIDE }

  return {
    ok: true,
    paciente: {
      expedienteNumber: patient.expedienteNumber,
      nombre: patient.nombre,
      apellidoPaterno: patient.apellidoPaterno,
      apellidoMaterno: patient.apellidoMaterno,
      email: patient.email,
      datosFiscales: {
        rfc: patient.rfc,
        razonSocialFiscal: patient.razonSocialFiscal,
        regimenFiscal: patient.regimenFiscal,
        cpFiscal: patient.cpFiscal,
        usoCfdi: patient.usoCfdi,
      },
    },
  }
}

export async function getCobrosFacturables(cred: CredencialesAutofactura): Promise<CobroPendiente[]> {
  const patient = await identificarPaciente(cred)
  if (!patient) return []

  const now = new Date()
  const inicioMes = new Date(now.getFullYear(), now.getMonth(), 1)

  const cobros = await prisma.cobro.findMany({
    where: {
      facturado: false,
      cobradoAt: { gte: inicioMes },
      appointment: { patientId: patient.id },
    },
    include: { appointment: { select: { scheduledAt: true } } },
    orderBy: { cobradoAt: 'desc' },
  })

  return cobros.map(c => {
    const tipoConfig = TIPOS_CONSULTA.find(t => t.value === c.tipoConsulta)
    return {
      id: c.id,
      appointmentId: c.appointmentId,
      tipoConsulta: c.tipoConsulta,
      tipoLabel: tipoConfig?.label ?? c.tipoConsulta,
      montoTotal: c.montoTotal,
      metodoPago: c.metodoPago,
      cobradoAt: c.cobradoAt.toISOString(),
      fecha: c.appointment.scheduledAt.toLocaleDateString('es-MX', {
        day: '2-digit', month: 'long', year: 'numeric',
        timeZone: 'America/Mexico_City',
      }),
    }
  })
}

export async function guardarDatosFiscales(
  cred: CredencialesAutofactura,
  datos: DatosFiscales,
): Promise<{ ok: boolean; error?: string }> {
  const patient = await identificarPaciente(cred)
  if (!patient) return { ok: false, error: NO_COINCIDE }

  const rfcRegex = /^[A-ZÑ&]{3,4}\d{6}[A-Z0-9]{3}$/i
  if (!rfcRegex.test(datos.rfc)) {
    return { ok: false, error: 'RFC inválido' }
  }
  if (!datos.razonSocial.trim()) {
    return { ok: false, error: 'Razón social requerida' }
  }
  if (!/^\d{5}$/.test(datos.cpFiscal)) {
    return { ok: false, error: 'Código postal fiscal inválido (5 dígitos)' }
  }

  try {
    await prisma.patient.update({
      where: { id: patient.id },
      data: {
        rfc: datos.rfc.toUpperCase(),
        razonSocialFiscal: datos.razonSocial.trim(),
        regimenFiscal: datos.regimenFiscal,
        cpFiscal: datos.cpFiscal,
        usoCfdi: datos.usoCfdi,
      },
    })
    return { ok: true }
  } catch {
    return { ok: false, error: 'Error al guardar datos fiscales' }
  }
}

export async function emitirCfdi(
  cobroId: string,
  cred: CredencialesAutofactura,
): Promise<{ ok: boolean; uuid?: string; pdfUrl?: string; error?: string }> {
  const patient = await identificarPaciente(cred)
  if (!patient) return { ok: false, error: NO_COINCIDE }

  const cobro = await prisma.cobro.findUnique({
    where: { id: cobroId },
    include: { appointment: { select: { scheduledAt: true, patientId: true } } },
  })
  if (!cobro || cobro.appointment.patientId !== patient.id) {
    return { ok: false, error: 'Cobro no encontrado' }
  }
  if (cobro.facturado) {
    return { ok: false, error: 'Este cobro ya fue facturado' }
  }
  if (!patient.rfc || !patient.regimenFiscal || !patient.cpFiscal) {
    return { ok: false, error: 'Datos fiscales incompletos' }
  }

  const tipoConfig = TIPOS_CONSULTA.find(t => t.value === cobro.tipoConsulta)
  const descripcion = `Honorarios médicos — ${tipoConfig?.label ?? cobro.tipoConsulta} — ORL`

  try {
    const cfdi = await generarCfdi(
      {
        rfc:           patient.rfc,
        razonSocial:   patient.razonSocialFiscal ?? `${patient.nombre} ${patient.apellidoPaterno}`,
        regimenFiscal: patient.regimenFiscal,
        cpFiscal:      patient.cpFiscal,
        usoCfdi:       patient.usoCfdi ?? 'D01',
      },
      { descripcion, montoTotal: cobro.montoTotal },
      cobro.metodoPago,
      patient.email,
    )

    await prisma.cobro.update({
      where: { id: cobroId },
      data: { facturado: true, cfdiUid: cfdi.uid, cfdiUuid: cfdi.uuid },
    })

    return { ok: true, uuid: cfdi.uuid, pdfUrl: cfdi.pdfUrl }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Error al emitir CFDI' }
  }
}
