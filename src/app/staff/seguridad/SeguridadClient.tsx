'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { KeyRound, Smartphone, AlertTriangle } from 'lucide-react'
import { regenerateRecoveryCodesAction, resetMyTwoFactorAction } from '@/app/actions/seguridad'
import { RecoveryCodesList } from '@/components/seguridad/RecoveryCodesList'

const INPUT = 'w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3.5 py-2.5 text-sm text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-500'
const BTN_PRIMARY = 'px-4 py-2 bg-sky-600 hover:bg-sky-700 text-white text-sm font-semibold rounded-xl transition-colors disabled:opacity-60'
const BTN_DANGER = 'px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white text-sm font-semibold rounded-xl transition-colors disabled:opacity-60'

function Card({ title, icon, children }: { title: string; icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden">
      <div className="flex items-center gap-3 px-6 py-4 border-b border-slate-100 dark:border-slate-800">
        <div className="w-8 h-8 rounded-lg bg-sky-50 dark:bg-sky-950/30 flex items-center justify-center text-sky-600 dark:text-sky-400">{icon}</div>
        <h2 className="text-sm font-bold text-slate-800 dark:text-slate-200">{title}</h2>
      </div>
      <div className="p-6 space-y-4">{children}</div>
    </div>
  )
}

export function SeguridadClient({
  email,
  remainingCodes,
  enteredWithBackupCode,
}: {
  email: string
  remainingCodes: number
  enteredWithBackupCode: boolean
}) {
  const router = useRouter()
  const [pending, startTransition] = useTransition()

  // Generar códigos nuevos
  const [regenPassword, setRegenPassword] = useState('')
  const [regenErr, setRegenErr] = useState('')
  const [newCodes, setNewCodes] = useState<string[] | null>(null)

  // Reconfigurar la app
  const [resetPassword, setResetPassword] = useState('')
  const [resetErr, setResetErr] = useState('')
  const [confirmReset, setConfirmReset] = useState(false)

  function handleRegenerate() {
    setRegenErr('')
    startTransition(async () => {
      const res = await regenerateRecoveryCodesAction(regenPassword)
      setRegenPassword('')
      if ('error' in res) setRegenErr(res.error)
      else setNewCodes(res.recoveryCodes)
    })
  }

  function handleReset() {
    setResetErr('')
    startTransition(async () => {
      const res = await resetMyTwoFactorAction(resetPassword)
      setResetPassword('')
      if ('error' in res) setResetErr(res.error)
      else router.replace('/login')
    })
  }

  const remaining = newCodes ? newCodes.length : remainingCodes

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950">
      <div className="max-w-2xl mx-auto px-4 sm:px-6 py-6 space-y-4">
        <h1 className="text-xl font-bold text-slate-900 dark:text-slate-50">Seguridad de mi cuenta</h1>

        {enteredWithBackupCode && (
          <div className="flex gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
            <AlertTriangle className="w-5 h-5 shrink-0" />
            <div>
              <p className="font-semibold">Entraste con un código de respaldo.</p>
              <p className="mt-1">
                Ese código ya no sirve. Si perdiste o cambiaste tu teléfono, usa
                &ldquo;Reconfigurar mi app de verificación&rdquo; abajo. Si solo lo olvidaste, no tienes que hacer nada.
              </p>
            </div>
          </div>
        )}

        <Card title="Códigos de respaldo" icon={<KeyRound className="w-4 h-4" />}>
          <p className="text-sm text-slate-600 dark:text-slate-300">
            Te quedan <strong data-testid="remaining-codes">{remaining}</strong> de 10 códigos sin usar.
            {remaining <= 3 && ' Te conviene generar códigos nuevos.'}
          </p>

          {newCodes ? (
            <RecoveryCodesList codes={newCodes} email={email} />
          ) : (
            <>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Al generar códigos nuevos, los anteriores dejan de servir. Escribe tu contraseña para confirmar.
              </p>
              <div className="flex flex-col sm:flex-row gap-2">
                <input type="password" autoComplete="current-password" placeholder="Tu contraseña"
                  value={regenPassword} onChange={e => setRegenPassword(e.target.value)} className={INPUT} />
                <button type="button" disabled={pending || !regenPassword} onClick={handleRegenerate} className={`${BTN_PRIMARY} whitespace-nowrap`}>
                  Generar códigos nuevos
                </button>
              </div>
              {regenErr && <p className="text-xs text-rose-600">{regenErr}</p>}
            </>
          )}
        </Card>

        <Card title="Reconfigurar mi app de verificación" icon={<Smartphone className="w-4 h-4" />}>
          <p className="text-sm text-slate-600 dark:text-slate-300">
            Úsalo si cambiaste o perdiste tu teléfono. Se borra la configuración actual, se cierra tu sesión
            en todos los dispositivos y al volver a entrar verás un código QR nuevo y recibirás códigos de respaldo nuevos.
          </p>
          {!confirmReset ? (
            <button type="button" onClick={() => setConfirmReset(true)} className={BTN_DANGER}>
              Reconfigurar mi app
            </button>
          ) : (
            <>
              <div className="flex flex-col sm:flex-row gap-2">
                <input type="password" autoComplete="current-password" placeholder="Tu contraseña"
                  value={resetPassword} onChange={e => setResetPassword(e.target.value)} className={INPUT} />
                <button type="button" disabled={pending || !resetPassword} onClick={handleReset} className={`${BTN_DANGER} whitespace-nowrap`}>
                  Confirmar y cerrar sesión
                </button>
              </div>
              {resetErr && <p className="text-xs text-rose-600">{resetErr}</p>}
            </>
          )}
        </Card>
      </div>
    </div>
  )
}
