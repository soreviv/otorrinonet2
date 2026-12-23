import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ConsentFormDetail } from '@/components/notas/ConsentFormDetail'
import { PrescriptionDetail } from '@/components/notas/PrescriptionDetail'
import type { ConsentForm, Prescription } from '@/lib/notas-types'

afterEach(cleanup)

const consent = {
  id: 'c1', patientId: 'p1', patientName: 'Ana López', procedure: 'Septoplastia', consentText: 'Texto',
  status: 'pendiente', patientSignatureData: null, signedAt: null, signatureMethod: null,
  emailSentAt: null, authorName: 'Dr. Prueba', createdAt: '2026-12-23T00:00:00.000Z',
} as ConsentForm

const receta = {
  id: 'rx1', patientName: 'Ana López', status: 'borrador', medications: [], createdAt: '2026-12-23T00:00:00.000Z',
} as unknown as Prescription

describe('botones de firma', () => {
  it('el consentimiento solo se puede firmar si se permite (médico)', () => {
    const { rerender } = render(<ConsentFormDetail consent={consent} />)
    expect(screen.queryByText('Firma presencial')).toBeNull()
    expect(screen.getByText(/Solo el médico puede registrar/)).toBeTruthy()

    rerender(<ConsentFormDetail consent={consent} onSignPresential={vi.fn()} />)
    expect(screen.getByText('Firma presencial')).toBeTruthy()
  })

  it('la receta solo se puede firmar si se permite (médico)', () => {
    const { rerender } = render(<PrescriptionDetail prescription={receta} />)
    expect(screen.queryByRole('button', { name: 'Firmar receta' })).toBeNull()
    expect(screen.getByText(/Solo el médico puede firmar/)).toBeTruthy()

    rerender(<PrescriptionDetail prescription={receta} onSign={vi.fn()} />)
    expect(screen.getByRole('button', { name: 'Firmar receta' })).toBeTruthy()
  })
})
