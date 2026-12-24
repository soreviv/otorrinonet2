import { mkdtemp, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { getLastBackup } from '@/lib/last-backup'

const NOW = new Date('2026-12-24T22:00:00Z')
let dir: string

async function backup(name: string, date: string, content = 'cifrado') {
  await writeFile(join(dir, name), content)
  await utimes(join(dir, name), new Date(date), new Date(date))
}

beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'respaldos-')) })
afterEach(async () => { await rm(dir, { recursive: true, force: true }) })

describe('getLastBackup', () => {
  it('devuelve la fecha real del respaldo más reciente', async () => {
    await backup('otorrinonet_2026-12-23.dump.gz.gpg', '2026-12-23T09:00:00Z')
    await backup('otorrinonet_2026-12-24.dump.gz.gpg', '2026-12-24T09:00:00Z')
    expect(await getLastBackup(NOW, dir)).toEqual({ date: '2026-12-24T09:00:00.000Z', overdue: false })
  })

  it('marca como atrasado un respaldo de hace más de 30 horas', async () => {
    await backup('otorrinonet_2026-12-23.dump.gz.gpg', '2026-12-23T09:00:00Z')
    expect(await getLastBackup(NOW, dir)).toEqual({ date: '2026-12-23T09:00:00.000Z', overdue: true })
  })

  it('ignora archivos vacíos y archivos que no son respaldos', async () => {
    await backup('otorrinonet_2026-12-23.dump.gz.gpg', '2026-12-23T20:00:00Z')
    await backup('otorrinonet_2026-12-24.dump.gz.gpg', '2026-12-24T09:00:00Z', '')
    await backup('notas.txt', '2026-12-24T10:00:00Z')
    expect(await getLastBackup(NOW, dir)).toEqual({ date: '2026-12-23T20:00:00.000Z', overdue: false })
  })

  it('no inventa una fecha si no hay respaldos o no puede leer la carpeta', async () => {
    const sinRespaldo = { date: null, overdue: true }
    expect(await getLastBackup(NOW, dir)).toEqual(sinRespaldo)
    expect(await getLastBackup(NOW, join(dir, 'no-existe'))).toEqual(sinRespaldo)
  })
})
