'use client'

import { useState } from 'react'

/** Muestra los códigos de respaldo recién generados, con copiar y descargar. Solo se ven una vez. */
export function RecoveryCodesList({ codes, email }: { codes: string[]; email?: string }) {
  const [copied, setCopied] = useState(false)

  const text = [
    'Códigos de respaldo — panel OtorrinoNet',
    ...(email ? [`Cuenta: ${email}`] : []),
    `Generados: ${new Date().toLocaleString('es-MX', { timeZone: 'America/Mexico_City' })}`,
    '',
    'Cada código sirve UNA sola vez para entrar si no tienes tu app de verificación.',
    'Guárdalos en un lugar seguro, lejos de tu contraseña.',
    '',
    ...codes,
  ].join('\n')

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      // Sin permiso de portapapeles: queda la opción de descargar
    }
  }

  function handleDownload() {
    const blob = new Blob([text], { type: 'text/plain;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = 'codigos-respaldo-otorrinonet.txt'
    a.click()
    URL.revokeObjectURL(url)
  }

  return (
    <div className="space-y-3" data-testid="recovery-codes">
      <ul className="grid grid-cols-2 gap-2 rounded-xl border border-slate-200 bg-slate-50 p-3 dark:border-slate-700 dark:bg-slate-800">
        {codes.map(c => (
          <li key={c} className="font-mono text-sm text-center tracking-wider text-slate-800 dark:text-slate-100">{c}</li>
        ))}
      </ul>
      <div className="flex gap-2">
        <button type="button" onClick={handleCopy}
          className="flex-1 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200">
          {copied ? 'Copiados ✓' : 'Copiar'}
        </button>
        <button type="button" onClick={handleDownload}
          className="flex-1 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200">
          Descargar .txt
        </button>
      </div>
      <p className="text-xs text-slate-500 dark:text-slate-400">
        Cada código sirve <strong>una sola vez</strong>. Imprímelos o guárdalos en un lugar seguro,
        separado de tu contraseña. No volverás a verlos.
      </p>
    </div>
  )
}
