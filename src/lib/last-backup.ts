import { readdir, stat } from 'node:fs/promises'
import { join } from 'node:path'

/** Carpeta donde deja los archivos scripts/respaldos/backup-db-otorrinonet.sh (diario, 03:00). */
const BACKUP_DIR = '/var/backups/otorrinonet/diario'
const BACKUP_FILE = /^otorrinonet_\d{4}-\d{2}-\d{2}\.dump\.gz\.gpg$/
/** Un día más un margen de 6 h: si se rebasa, faltó al menos un respaldo diario. */
const MAX_AGE_MS = 30 * 60 * 60 * 1000

export interface LastBackup {
  /** Fecha ISO del respaldo más reciente; null si no se encontró ninguno. */
  date: string | null
  overdue: boolean
}

export async function getLastBackup(now = new Date(), dir = BACKUP_DIR): Promise<LastBackup> {
  try {
    const names = (await readdir(/* turbopackIgnore: true */ dir)).filter(n => BACKUP_FILE.test(n))
    const files = await Promise.all(names.map(n => stat(/* turbopackIgnore: true */ join(dir, n))))
    const latest = Math.max(...files.filter(f => f.size > 0).map(f => f.mtimeMs))
    if (Number.isFinite(latest)) {
      return { date: new Date(latest).toISOString(), overdue: now.getTime() - latest > MAX_AGE_MS }
    }
  } catch (err) {
    console.error('[last-backup] No se pudo leer la carpeta de respaldos:', err)
  }
  return { date: null, overdue: true }
}
