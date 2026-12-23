import { beforeEach, describe, expect, it, vi } from 'vitest'
import { encrypt } from '@/lib/crypto'
import { resetRateLimitStore } from '@/lib/rate-limit'

const mocks = vi.hoisted(() => ({
  generarCfdi: vi.fn(),
  prisma: {
    patient: { findFirst: vi.fn(), update: vi.fn() },
    cobro: { findMany: vi.fn(), findUnique: vi.fn(), update: vi.fn() },
  },
}))
vi.mock('@/lib/prisma', () => ({ prisma: mocks.prisma }))
vi.mock('@/lib/factura-com', () => ({ generarCfdi: mocks.generarCfdi }))

import {
  buscarPacienteParaFactura, emitirCfdi, getCobrosFacturables, guardarDatosFiscales,
} from '@/app/actions/autofactura'

const bien = { expediente: 'VIV-2026-0001', email: ' ANA@ejemplo.com ' }
const mal = { expediente: 'VIV-2026-0001', email: 'otra@ejemplo.com' }
const fiscales = { rfc: 'LOAA900101AB1', razonSocial: 'Ana López', regimenFiscal: '605', cpFiscal: '06600', usoCfdi: 'D01' }
const paciente = {
  id: 'p1', expedienteNumber: 'VIV-2026-0001', nombre: 'Ana', apellidoPaterno: 'López', apellidoMaterno: null,
  email: encrypt('ana@ejemplo.com'), rfc: 'LOAA900101AB1', razonSocialFiscal: 'Ana López',
  regimenFiscal: '605', cpFiscal: '06600', usoCfdi: 'D01',
}
const cobro = {
  id: 'c1', facturado: false, tipoConsulta: 'primera_vez', montoTotal: 100000, metodoPago: 'efectivo',
  appointment: { scheduledAt: new Date(), patientId: 'p1' },
}

beforeEach(() => {
  vi.resetAllMocks()
  resetRateLimitStore()
  mocks.prisma.patient.findFirst.mockResolvedValue(paciente)
  mocks.prisma.cobro.findMany.mockResolvedValue([])
  mocks.prisma.cobro.findUnique.mockResolvedValue(cobro)
  mocks.generarCfdi.mockResolvedValue({ uid: 'U', uuid: 'UUID', pdfUrl: '' })
})

describe('autofactura: identidad del paciente', () => {
  it('con expediente y correo correctos muestra sus datos, sin el id interno', async () => {
    const res = await buscarPacienteParaFactura(bien)
    expect(res).toMatchObject({ ok: true, paciente: { nombre: 'Ana', email: 'ana@ejemplo.com' } })
    expect(JSON.stringify(res)).not.toContain('"p1"')
  })

  // 'p1' es el id que antes bastaba para entrar
  it.each([['correo equivocado', mal], ['id interno', 'p1'], ['vacío', { expediente: '', email: '' }], ['nulo', null]])(
    'ninguna acción responde con %s', async (_n, cred) => {
      const c = cred as never
      expect((await buscarPacienteParaFactura(c)).ok).toBe(false)
      expect(await getCobrosFacturables(c)).toEqual([])
      expect((await guardarDatosFiscales(c, fiscales)).ok).toBe(false)
      expect((await emitirCfdi('c1', c)).ok).toBe(false)
      expect(mocks.prisma.cobro.findMany).not.toHaveBeenCalled()
      expect(mocks.prisma.patient.update).not.toHaveBeenCalled()
      expect(mocks.generarCfdi).not.toHaveBeenCalled()
    })

  it('un expediente sin correo registrado no se puede abrir', async () => {
    mocks.prisma.patient.findFirst.mockResolvedValue({ ...paciente, email: null })
    expect((await buscarPacienteParaFactura({ ...bien, email: '' })).ok).toBe(false)
    expect((await buscarPacienteParaFactura(bien)).ok).toBe(false)
  })

  it('el mensaje no revela si el expediente existe', async () => {
    const existe = await buscarPacienteParaFactura(mal)
    mocks.prisma.patient.findFirst.mockResolvedValue(null)
    expect(await buscarPacienteParaFactura(mal)).toEqual(existe)
  })

  it('tras 5 correos equivocados se bloquea aunque el sexto sea correcto', async () => {
    for (let i = 0; i < 5; i++) await buscarPacienteParaFactura(mal)
    expect((await buscarPacienteParaFactura(bien)).ok).toBe(false)
  })
})

describe('autofactura: facturar', () => {
  it('solo consulta los cobros del paciente identificado', async () => {
    await getCobrosFacturables(bien)
    expect(mocks.prisma.cobro.findMany.mock.calls[0][0].where.appointment).toEqual({ patientId: 'p1' })
  })

  it('factura un cobro propio y lo marca como facturado', async () => {
    expect(await emitirCfdi('c1', bien)).toMatchObject({ ok: true, uuid: 'UUID' })
    expect(mocks.generarCfdi.mock.calls[0][3]).toBe('ana@ejemplo.com')
    expect(mocks.prisma.cobro.update).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'c1' }, data: expect.objectContaining({ facturado: true }) }))
  })

  it.each([
    ['de otro paciente', { ...cobro, appointment: { ...cobro.appointment, patientId: 'p2' } }],
    ['ya facturado', { ...cobro, facturado: true }],
    ['inexistente', null],
  ])('no factura un cobro %s', async (_n, fila) => {
    mocks.prisma.cobro.findUnique.mockResolvedValue(fila)
    expect((await emitirCfdi('c1', bien)).ok).toBe(false)
    expect(mocks.generarCfdi).not.toHaveBeenCalled()
  })

  it('guarda los datos fiscales solo en el expediente identificado', async () => {
    expect(await guardarDatosFiscales(bien, fiscales)).toEqual({ ok: true })
    expect(mocks.prisma.patient.update.mock.calls[0][0].where).toEqual({ id: 'p1' })
  })
})
