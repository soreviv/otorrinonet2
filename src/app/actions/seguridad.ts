'use server'

import bcrypt from 'bcryptjs'
import { prisma } from '@/lib/prisma'
import { verifySession } from '@/lib/dal'
import { deleteSession } from '@/lib/session'
import { logAction } from '@/lib/audit'
import { checkRateLimit, recordFailure, clearRateLimit } from '@/lib/rate-limit'
import { issueRecoveryCodes, countRemainingRecoveryCodes, clearTwoFactor } from '@/lib/recovery-codes-store'

// "Seguridad de mi cuenta": cada usuario gestiona su propio 2FA.
// Las acciones que cambian algo piden la contraseña otra vez, para que una
// sesión abierta y olvidada en otra computadora no baste para hacerlo.

export type RegenerateResult = { error: string } | { ok: true; recoveryCodes: string[] }
export type SimpleResult = { error: string } | { ok: true }

export async function getMySecurityStatus(): Promise<{ totpEnabled: boolean; remainingCodes: number }> {
  const session = await verifySession()
  const user = await prisma.staffUser.findUnique({
    where: { id: session.userId },
    select: { totpEnabled: true },
  })
  return {
    totpEnabled: user?.totpEnabled ?? false,
    remainingCodes: await countRemainingRecoveryCodes(session.userId),
  }
}

async function checkPassword(userId: string, password: string): Promise<string | null> {
  const rlKey = `reauth:${userId}`
  if (checkRateLimit(rlKey).blocked) return 'Demasiados intentos fallidos. Espere 30 minutos e intente de nuevo.'
  if (!password) return 'Escribe tu contraseña.'

  const user = await prisma.staffUser.findUnique({ where: { id: userId }, select: { passwordHash: true } })
  if (!user || !(await bcrypt.compare(password, user.passwordHash))) {
    recordFailure(rlKey)
    return 'Contraseña incorrecta.'
  }
  clearRateLimit(rlKey)
  return null
}

/** Genera 10 códigos nuevos; los anteriores dejan de servir. */
export async function regenerateRecoveryCodesAction(password: string): Promise<RegenerateResult> {
  const session = await verifySession()
  const error = await checkPassword(session.userId, password)
  if (error) return { error }

  const recoveryCodes = await issueRecoveryCodes(session.userId)
  await logAction({ action: 'modificacion', resource: 'recovery_codes', userId: session.userId, details: { reason: 'regenerados' } })
  return { ok: true, recoveryCodes }
}

/**
 * Borra la configuración de 2FA propia (p. ej. teléfono nuevo o perdido) y cierra
 * todas las sesiones. En el siguiente inicio de sesión aparece un QR nuevo.
 */
export async function resetMyTwoFactorAction(password: string): Promise<SimpleResult> {
  const session = await verifySession()
  const error = await checkPassword(session.userId, password)
  if (error) return { error }

  await clearTwoFactor(session.userId)
  await logAction({ action: 'modificacion', resource: 'two_factor', resourceId: session.userId, userId: session.userId, details: { reason: 'reinicio_propio' } })
  await deleteSession()
  return { ok: true }
}
