'use client'

import { useState } from 'react'
import type { ConsentSignatures } from '@/lib/notas-types'
import { SignaturePad } from './SignaturePad'

interface Props {
  patientName: string
  onSubmit: (data: ConsentSignatures) => Promise<void>
}

const inputCls =
  'w-full px-3 py-2 rounded-lg text-sm bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-600 text-slate-800 dark:text-slate-200'

export function ConsentSignForm({ patientName, onSubmit }: Props) {
  const [isRepresentative, setIsRepresentative] = useState(false)
  const [representative, setRepresentative] = useState('')
  const [relation, setRelation] = useState('')
  const [signature, setSignature] = useState<string | null>(null)
  const [names, setNames] = useState(['', ''])
  const [witnessSignatures, setWitnessSignatures] = useState<(string | null)[]>([null, null])
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const replace = <T,>(xs: T[], i: number, value: T) => xs.map((x, j) => (j === i ? value : x))

  const complete =
    !!signature &&
    (!isRepresentative || (representative.trim().length >= 3 && !!relation.trim())) &&
    names.every(n => n.trim().length >= 3) &&
    witnessSignatures.every(Boolean)

  async function handleSubmit() {
    if (!complete || saving) return
    setSaving(true)
    setError(null)
    try {
      await onSubmit({
        signerName: isRepresentative ? representative : patientName,
        signerRelation: isRepresentative ? relation : '',
        signature: signature!,
        witnesses: [
          { name: names[0], signature: witnessSignatures[0]! },
          { name: names[1], signature: witnessSignatures[1]! },
        ],
      })
    } catch {
      setError('No se pudo guardar. El consentimiento sigue sin firmar; inténtalo de nuevo.')
      setSaving(false)
    }
  }

  return (
    <div className="space-y-5">
      <fieldset className="space-y-2">
        <legend className="text-xs font-semibold text-slate-600 dark:text-slate-300">Paciente o representante legal</legend>
        <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
          <input type="checkbox" checked={isRepresentative} onChange={e => setIsRepresentative(e.target.checked)} />
          Firma un representante legal (por ejemplo, si el paciente es menor de edad)
        </label>
        {isRepresentative ? (
          <div className="grid sm:grid-cols-2 gap-2">
            <input className={inputCls} aria-label="Nombre del representante" placeholder="Nombre completo" maxLength={200}
              value={representative} onChange={e => setRepresentative(e.target.value)} />
            <input className={inputCls} aria-label="Parentesco" placeholder="Parentesco (ej. madre)" maxLength={100}
              value={relation} onChange={e => setRelation(e.target.value)} />
          </div>
        ) : (
          <p className="text-sm font-semibold text-slate-800 dark:text-slate-200">{patientName}</p>
        )}
        <SignaturePad label="Firma del paciente o representante" onChange={setSignature} />
      </fieldset>

      {[0, 1].map(i => (
        <fieldset key={i} className="space-y-2">
          <legend className="text-xs font-semibold text-slate-600 dark:text-slate-300">Testigo {i + 1}</legend>
          <input className={inputCls} aria-label={`Nombre del testigo ${i + 1}`} placeholder="Nombre completo" maxLength={200}
            value={names[i]} onChange={e => setNames(xs => replace(xs, i, e.target.value))} />
          <SignaturePad label={`Firma del testigo ${i + 1}`} onChange={s => setWitnessSignatures(xs => replace(xs, i, s))} />
        </fieldset>
      ))}

      {error && <p role="alert" className="text-xs text-red-600 dark:text-red-400">{error}</p>}
      <button
        type="button"
        onClick={handleSubmit}
        disabled={!complete || saving}
        className="w-full px-4 py-2.5 rounded-lg text-xs font-semibold bg-sky-600 hover:bg-sky-700 disabled:bg-slate-200 dark:disabled:bg-slate-700 disabled:text-slate-400 dark:disabled:text-slate-500 text-white transition-colors shadow-sm"
      >
        {saving ? 'Guardando…' : 'Guardar firmas y sellar'}
      </button>
      <p className="text-[10px] text-slate-400 dark:text-slate-500 text-center">
        Se requieren las tres firmas. Después de guardar, el documento ya no se puede modificar.
      </p>
    </div>
  )
}
