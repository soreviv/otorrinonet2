/** Resultado de comparar el contenido actual con el sello puesto al firmar. */
export function IntegrityNotice({ integro }: { integro?: boolean | null }) {
  if (integro == null) return null
  return integro ? (
    <p className="text-xs font-semibold text-emerald-700 dark:text-emerald-400">✓ Documento íntegro: no ha cambiado desde que se firmó.</p>
  ) : (
    <p role="alert" className="text-xs font-bold rounded-lg px-3 py-2 bg-red-50 dark:bg-red-950/40 border border-red-300 dark:border-red-800 text-red-700 dark:text-red-300">
      ⚠ Este documento cambió después de firmarse. No lo use hasta aclarar qué pasó.
    </p>
  )
}
