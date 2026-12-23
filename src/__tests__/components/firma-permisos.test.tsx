import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ConsentFormDetail } from '@/components/notas/ConsentFormDetail'
import { PrescriptionDetail } from '@/components/notas/PrescriptionDetail'
import type { ConsentForm, Prescription } from '@/lib/notas-types'

afterEach(cleanup)

const consent = {
  id: 'c1', patientId: 'p1', patientName: 'Ana López', procedure: 'Septoplastia', consentText: 'Texto',
  status: 'pendiente', patientSignatureData: null, signedAt: null, signatureMethod: null,
  signerName: null, signerRelation: null, witnesses: [], firmaHash: null, authorName: 'Dr. Prueba', createdAt: '2026-12-23T00:00:00.000Z',
} as ConsentForm

const receta = {
  id: 'rx1', patientName: 'Ana López', status: 'borrador', medications: [], createdAt: '2026-12-23T00:00:00.000Z',
} as unknown as Prescription

describe('botones de firma', () => {
  it('el consentimiento solo se puede firmar si se permite (médico)', () => {
    const { rerender } = render(<ConsentFormDetail consent={consent} />)
    expect(screen.queryByRole('button', { name: /Guardar firmas/ })).toBeNull()
    expect(screen.getByText(/Solo el médico puede registrar/)).toBeTruthy()

    rerender(<ConsentFormDetail consent={consent} onSignPresential={vi.fn()} />)
    // Deshabilitado mientras falten firmas
    expect(screen.getByRole('button', { name: /Guardar firmas/ })).toHaveProperty('disabled', true)
  })

  it('la receta solo se puede firmar si se permite (médico)', () => {
    const { rerender } = render(<PrescriptionDetail prescription={receta} />)
    expect(screen.queryByRole('button', { name: 'Firmar receta' })).toBeNull()
    expect(screen.getByText(/Solo el médico puede firmar/)).toBeTruthy()

    rerender(<PrescriptionDetail prescription={receta} onSign={vi.fn()} />)
    expect(screen.getByRole('button', { name: 'Firmar receta' })).toBeTruthy()
  })

  it('muestra las firmas guardadas y avisa si el documento cambió', () => {
    const firmado = {
      ...consent, status: 'firmado-presencial' as const, patientSignatureData: 'data:image/png;base64,AAAA',
      signerName: 'Ana López', witnesses: [{ name: 'Luis', signature: 'data:image/png;base64,AAAA' }, { name: 'Eva', signature: 'data:image/png;base64,AAAA' }],
    }
    const { rerender } = render(<ConsentFormDetail consent={{ ...firmado, integro: true }} />)
    expect(screen.getAllByRole('img')).toHaveLength(3)
    expect(screen.queryByRole('alert')).toBeNull()

    rerender(<ConsentFormDetail consent={{ ...firmado, integro: false }} />)
    expect(screen.getByRole('alert').textContent).toMatch(/cambió después de firmarse/)
  })
})
