'use client'

import type { ConsentFormDetailProps } from '@/lib/notas-types'
import { ConsentSignForm } from './ConsentSignForm'
import { IntegrityNotice } from './IntegrityNotice'

function formatDateTime(iso: string) {
  const d = new Date(iso)
  return d.toLocaleString('es-MX', {
    day: '2-digit',
    month: 'long',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZoneName: 'short',
  })
}

export function ConsentFormDetail({
  consent,
  onSignPresential,
  onPrint,
  onBack,
}: ConsentFormDetailProps) {
  const isSigned = consent.status === 'firmado-presencial' || consent.status === 'firmado-correo'
  const isRejected = consent.status === 'rechazado'

  const statusMap = {
    'pendiente': { label: 'Pendiente de firma', cls: 'bg-amber-50 dark:bg-amber-900/30 text-amber-700 dark:text-amber-400 border-amber-200 dark:border-amber-700/50' },
    'firmado-presencial': { label: 'Firmado presencialmente', cls: 'bg-sky-50 dark:bg-sky-900/30 text-sky-700 dark:text-sky-400 border-sky-200 dark:border-sky-700/50' },
    'firmado-correo': { label: 'Firmado por correo', cls: 'bg-sky-50 dark:bg-sky-900/30 text-sky-700 dark:text-sky-400 border-sky-200 dark:border-sky-700/50' },
    'rechazado': { label: 'Rechazado', cls: 'bg-rose-50 dark:bg-rose-900/30 text-rose-700 dark:text-rose-400 border-rose-200 dark:border-rose-700/50' },
  }

  const { label: statusLabel, cls: statusCls } = statusMap[consent.status]

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-900">
      <div className="bg-white dark:bg-slate-800 border-b border-slate-200 dark:border-slate-700 sticky top-0 z-10 shadow-sm">
        <div className="max-w-2xl mx-auto px-4 py-4 flex items-center gap-3">
          {onBack && (
            <button
              onClick={onBack}
              className="p-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors text-slate-500 dark:text-slate-400"
            >
              <svg className="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
                <path d="M19 12H5M12 5l-7 7 7 7" />
              </svg>
            </button>
          )}
          <div className="flex-1 min-w-0">
            <h1 className="text-base font-bold text-slate-900 dark:text-white">Consentimiento Informado</h1>
            <p className="text-xs font-mono text-slate-400 dark:text-slate-500">{consent.patientName}</p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <span className={`px-3 py-1.5 rounded-lg border text-xs font-semibold ${statusCls}`}>
              {statusLabel}
            </span>
            {onPrint && (
              <button
                onClick={() => onPrint?.(consent.id)}
                title="Imprimir consentimiento"
                className="flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-100 dark:bg-slate-700 hover:bg-slate-200 dark:hover:bg-slate-600 text-slate-600 dark:text-slate-300 transition-colors shrink-0"
              >
                <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
                  <polyline points="6 9 6 2 18 2 18 9" />
                  <path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2" />
                  <rect x="6" y="14" width="12" height="8" />
                </svg>
                <span className="hidden sm:inline">Imprimir</span>
              </button>
            )}
          </div>
        </div>
      </div>

      <div className="max-w-2xl mx-auto px-4 py-4 space-y-4 pb-8">

        <div className="bg-white dark:bg-slate-800 rounded-2xl shadow-sm border border-slate-200 dark:border-slate-700 overflow-hidden">
          <div className="bg-sky-700 dark:bg-sky-800 px-5 py-4">
            <p className="text-xs font-medium text-sky-200 uppercase tracking-widest">Consentimiento Informado</p>
            <p className="text-lg font-bold text-white mt-0.5">{consent.procedure}</p>
            <p className="text-sm text-sky-200 mt-0.5">Médico: {consent.authorName}</p>
          </div>

          <div className="px-5 py-3 bg-sky-50 dark:bg-sky-900/20 border-b border-sky-100 dark:border-sky-800/50">
            <p className="text-xs text-sky-700 dark:text-sky-400 font-medium uppercase tracking-wide">Paciente</p>
            <p className="text-sm font-semibold text-slate-800 dark:text-slate-200 mt-0.5">{consent.patientName}</p>
          </div>

          <div className="px-5 py-4 space-y-2">
            {consent.consentText.split(/\n{2,}/).map((block, i) => {
              const text = block.trim()
              if (!text) return null
              return text.startsWith('## ') ? (
                <h3 key={i} className="text-xs font-bold uppercase tracking-wide text-sky-700 dark:text-sky-400 pt-2">
                  {text.slice(3).trim()}
                </h3>
              ) : (
                <p key={i} className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed text-justify">
                  {text}
                </p>
              )
            })}
          </div>
        </div>

        <div className="bg-white dark:bg-slate-800 rounded-2xl shadow-sm border border-slate-200 dark:border-slate-700 overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-100 dark:border-slate-700">
            <h2 className="text-sm font-semibold text-slate-700 dark:text-slate-300">Firmas del paciente y testigos</h2>
          </div>

          <div className="px-5 py-4">
            {isSigned ? (
              <div className="space-y-3">
                <IntegrityNotice integro={consent.integro} />
                {consent.patientSignatureData ? (
                  <div className="grid sm:grid-cols-3 gap-3">
                    {[
                      {
                        name: consent.signerName ?? consent.patientName,
                        signature: consent.patientSignatureData,
                        role: consent.signerRelation ? `Representante (${consent.signerRelation})` : 'Paciente',
                      },
                      ...consent.witnesses.map(w => ({ ...w, role: 'Testigo' })),
                    ].map((f, i) => (
                      <div key={i} className="rounded-xl border border-slate-200 dark:border-slate-600 bg-white p-3 text-center">
                        {/* eslint-disable-next-line @next/next/no-img-element -- data URL, no aplica next/image */}
                        <img src={f.signature} alt={`Firma: ${f.name}`} className="h-16 w-full object-contain" />
                        <p className="text-xs font-semibold text-slate-800 mt-1">{f.name}</p>
                        <p className="text-[10px] text-slate-500">{f.role}</p>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-slate-500 dark:text-slate-400">Aceptado en línea, sin firma dibujada.</p>
                )}
                {consent.signedAt && (
                  <div className="rounded-lg bg-slate-50 dark:bg-slate-700/50 px-4 py-3 space-y-1">
                    <div className="flex items-center gap-2">
                      <span className="text-[10px] uppercase tracking-wide text-slate-400 dark:text-slate-500 font-medium">
                        Método de firma
                      </span>
                      <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${
                        consent.signatureMethod === 'presencial'
                          ? 'bg-sky-100 text-sky-700 dark:bg-sky-900/40 dark:text-sky-400'
                          : 'bg-sky-100 text-sky-700 dark:bg-sky-900/40 dark:text-sky-400'
                      }`}>
                        {consent.signatureMethod === 'presencial' ? 'Presencial' : 'Correo electrónico'}
                      </span>
                    </div>
                    <p className="text-[10px] uppercase tracking-wide text-slate-400 dark:text-slate-500 font-medium mt-2">Firmado el</p>
                    <p className="text-xs font-mono text-slate-700 dark:text-slate-300">
                      {formatDateTime(consent.signedAt)}
                    </p>
                    {consent.firmaHash && (
                      <p className="font-mono text-[10px] break-all text-slate-500 dark:text-slate-400">Sello: {consent.firmaHash}</p>
                    )}
                  </div>
                )}
              </div>
            ) : isRejected ? (
              <div className="rounded-xl border border-rose-200 dark:border-rose-700/50 bg-rose-50 dark:bg-rose-900/10 px-5 py-4 flex items-center gap-3">
                <svg className="w-5 h-5 text-rose-500 flex-shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
                  <circle cx="12" cy="12" r="10" /><path d="M15 9l-6 6M9 9l6 6" />
                </svg>
                <p className="text-sm text-rose-700 dark:text-rose-400">El paciente ha rechazado este consentimiento.</p>
              </div>
            ) : !onSignPresential ? (
              <p className="text-xs text-slate-500 dark:text-slate-400 text-center py-4">
                Pendiente de firma. Solo el médico puede registrar la aceptación del paciente.
              </p>
            ) : (
              <ConsentSignForm patientName={consent.patientName} onSubmit={data => onSignPresential(consent.id, data)} />
            )}
          </div>
        </div>

      </div>
    </div>
  )
}
