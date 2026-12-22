import { verifySession } from '@/lib/dal'
import { getMySecurityStatus } from '@/app/actions/seguridad'
import { SeguridadClient } from './SeguridadClient'

export default async function SeguridadPage({
  searchParams,
}: {
  searchParams: Promise<{ respaldo?: string }>
}) {
  const session = await verifySession()
  const status = await getMySecurityStatus()
  const { respaldo } = await searchParams

  return (
    <SeguridadClient
      email={session.email}
      remainingCodes={status.remainingCodes}
      enteredWithBackupCode={respaldo !== undefined}
    />
  )
}
