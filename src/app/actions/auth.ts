'use server'

import { redirect } from 'next/navigation'
import { randomBytes, createHash } from 'node:crypto'
import bcrypt from 'bcryptjs'
import { generateSecret, generateURI } from 'otplib'
import { prisma } from '@/lib/prisma'
import {
  createSession,
  createPendingSession,
  getPendingSession,
  deletePendingSession,
  deleteSession,
} from '@/lib/session'
import { logAction } from '@/lib/audit'
import { sendPasswordResetEmail, sendRecoveryCodeUsedEmail } from '@/lib/mailer'
import { sendStaffPush } from '@/lib/ntfy'
import { looksLikeRecoveryCode } from '@/lib/recovery-codes'
import { issueRecoveryCodes, consumeRecoveryCode, countRemainingRecoveryCodes } from '@/lib/recovery-codes-store'
import { isTotpValid } from '@/lib/totp'
import { getClinicConfigFromDB } from '@/lib/clinic-config'
import { checkRateLimit, recordFailure, clearRateLimit } from '@/lib/rate-limit'

// ─── Types ────────────────────────────────────────────────────────────────────

export type ActionResult = { error: string } | { ok: true }

/** Al activar 2FA se devuelven los códigos de respaldo para mostrarlos una sola vez. */
export type Setup2faResult = { error: string } | { ok: true; recoveryCodes: string[] }

/** `usedRecoveryCode` indica que entró con un código de respaldo (la UI lo manda a Seguridad). */
export type Verify2faResult =
  | { error: string }
  | { ok: true; usedRecoveryCode?: false }
  | { ok: true; usedRecoveryCode: true; remaining: number }

const TOO_MANY_2FA = 'Demasiados intentos fallidos. Espere 30 minutos e intente de nuevo.'

// ─── Login (step 1) ───────────────────────────────────────────────────────────

export async function loginAction(_prev: ActionResult | null, formData: FormData): Promise<ActionResult> {
  const email = formData.get('email')?.toString().toLowerCase().trim() ?? ''
  const password = formData.get('password')?.toString() ?? ''

  if (!email || !password) return { error: 'Completa todos los campos.' }

  const rlKey = `login:${email}`
  if (checkRateLimit(rlKey).blocked) {
    return { error: 'Demasiados intentos fallidos. Espere 30 minutos e intente de nuevo.' }
  }

  const user = await prisma.staffUser.findUnique({ where: { email } })

  if (!user || user.activo === false) {
    recordFailure(rlKey)
    await logAction({ action: 'login_fallido', resource: 'auth', details: { email, reason: 'user_not_found' } })
    return { error: 'Credenciales incorrectas.' }
  }

  const valid = await bcrypt.compare(password, user.passwordHash)
  if (!valid) {
    recordFailure(rlKey)
    await logAction({ action: 'login_fallido', resource: 'auth', userId: user.id, details: { reason: 'invalid_password' } })
    return { error: 'Credenciales incorrectas.' }
  }

  clearRateLimit(rlKey)
  await createPendingSession(user.id)

  redirect(user.totpEnabled ? '/login/verify-2fa' : '/login/setup-2fa')
}

// ─── Setup 2FA (step 2a — first time) ────────────────────────────────────────

export async function getSetup2faData(): Promise<{ secret: string; otpauth: string; email: string } | null> {
  const pending = await getPendingSession()
  if (!pending) return null

  const user = await prisma.staffUser.findUnique({ where: { id: pending.userId } })
  // Con el 2FA ya activo nunca se entrega la clave: quien solo tenga la contraseña
  // podría leerla aquí y saltarse el segundo paso.
  if (!user || user.totpEnabled) return null

  // Reuse stored secret if exists (user may refresh page)
  const secret = user.totpSecret ?? generateSecret()

  if (!user.totpSecret) {
    await prisma.staffUser.update({
      where: { id: user.id },
      data: { totpSecret: secret },
    })
  }

  const otpauth = generateURI({ label: user.email, issuer: 'ORL Viveros', secret })
  return { secret, otpauth, email: user.email }
}

export async function confirmSetup2faAction(_prev: Setup2faResult | null, formData: FormData): Promise<Setup2faResult> {
  const code = formData.get('code')?.toString().trim() ?? ''
  const pending = await getPendingSession()
  if (!pending) return { error: 'Sesión expirada. Inicia sesión de nuevo.' }

  const rlKey = `2fa:${pending.userId}`
  if (checkRateLimit(rlKey).blocked) return { error: TOO_MANY_2FA }

  const user = await prisma.staffUser.findUnique({ where: { id: pending.userId } })
  if (!user?.totpSecret) return { error: 'Error de configuración. Intenta de nuevo.' }
  if (user.totpEnabled) return { error: 'El 2FA ya está activo. Inicia sesión de nuevo.' }

  const valid = isTotpValid(code, user.totpSecret)
  if (!valid) {
    recordFailure(rlKey)
    return { error: 'Código incorrecto. Intenta de nuevo.' }
  }

  clearRateLimit(rlKey)
  const updated = await prisma.staffUser.update({
    where: { id: user.id },
    data: { totpEnabled: true, lastAccess: new Date() },
    select: { sessionVersion: true },
  })
  // Códigos nuevos cada vez que se configura la app; los anteriores dejan de servir.
  const recoveryCodes = await issueRecoveryCodes(user.id)

  await deletePendingSession()
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await createSession({ userId: user.id, email: user.email, name: user.name, role: user.role as any, sessionVersion: updated.sessionVersion })
  await logAction({ action: 'login_ok', resource: 'auth', userId: user.id, details: { method: '2fa_setup' } })
  await logAction({ action: 'creacion', resource: 'recovery_codes', userId: user.id, details: { count: recoveryCodes.length } })

  return { ok: true, recoveryCodes }
}

// ─── Verify 2FA (step 2b — returning user) ────────────────────────────────────

export async function verify2faAction(_prev: Verify2faResult | null, formData: FormData): Promise<Verify2faResult> {
  const code = formData.get('code')?.toString().trim() ?? ''
  const pending = await getPendingSession()
  if (!pending) return { error: 'Sesión expirada. Inicia sesión de nuevo.' }

  // Mismo límite para TOTP y códigos de respaldo: 5 fallos → 30 min de bloqueo.
  const rlKey = `2fa:${pending.userId}`
  if (checkRateLimit(rlKey).blocked) return { error: TOO_MANY_2FA }

  const user = await prisma.staffUser.findUnique({ where: { id: pending.userId } })
  if (!user?.totpSecret || !user.totpEnabled) return { error: 'Error de autenticación. Contacta al administrador.' }

  const isRecovery = looksLikeRecoveryCode(code)
  const valid = isRecovery
    ? await consumeRecoveryCode(user.id, code)
    : isTotpValid(code, user.totpSecret)

  if (!valid) {
    recordFailure(rlKey)
    await logAction({
      action: 'login_fallido', resource: 'auth', userId: user.id,
      details: { reason: isRecovery ? 'invalid_recovery_code' : 'invalid_totp' },
    })
    return { error: 'Código incorrecto. Intenta de nuevo.' }
  }

  clearRateLimit(rlKey)
  const updated = await prisma.staffUser.update({
    where: { id: user.id },
    data: { lastAccess: new Date() },
    select: { sessionVersion: true },
  })

  await deletePendingSession()
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await createSession({ userId: user.id, email: user.email, name: user.name, role: user.role as any, sessionVersion: updated.sessionVersion })

  if (!isRecovery) {
    await logAction({ action: 'login_ok', resource: 'auth', userId: user.id, details: { method: 'totp' } })
    return { ok: true }
  }

  const remaining = await countRemainingRecoveryCodes(user.id)
  await logAction({ action: 'login_ok', resource: 'auth', userId: user.id, details: { method: 'recovery_code', remaining } })
  notifyRecoveryCodeUsed({ id: user.id, email: user.email, name: user.name }, remaining)
  return { ok: true, usedRecoveryCode: true, remaining }
}

/** Avisa por correo al usuario y por push al staff. Nunca lanza error ni bloquea el login. */
function notifyRecoveryCodeUsed(user: { id: string; email: string; name: string }, remaining: number): void {
  getClinicConfigFromDB()
    .then(cfg => sendRecoveryCodeUsedEmail(user.email, user.name, remaining, cfg))
    .catch(err => console.error('[auth] No se pudo enviar el aviso de código de respaldo:', err))
  void sendStaffPush({
    title: 'Inicio de sesión con código de respaldo',
    message: `${user.name} entró con un código de respaldo. Le quedan ${remaining}. Si no fue esa persona, revisa la bitácora.`,
    priority: 4,
    tags: ['warning', 'key'],
    click: `${process.env.NEXT_PUBLIC_APP_URL ?? ''}/staff/configuracion`,
  })
}

// ─── Logout ───────────────────────────────────────────────────────────────────

export async function logoutAction() {
  await deleteSession()
  redirect('/login')
}

// ─── Recuperación de contraseña ───────────────────────────────────────────────

export async function requestPasswordResetAction(email: string): Promise<ActionResult> {
  const normalizedEmail = email.toLowerCase().trim()
  const rlKey = `reset:${normalizedEmail}`

  if (checkRateLimit(rlKey).blocked) {
    return { ok: true }
  }
  recordFailure(rlKey)

  const user = await prisma.staffUser.findUnique({ where: { email: normalizedEmail } })
  if (user && user.activo) {
    await prisma.passwordResetToken.deleteMany({ where: { userId: user.id } })
    const plain = randomBytes(32).toString('hex')
    const hash  = createHash('sha256').update(plain).digest('hex')
    await prisma.passwordResetToken.create({
      data: { userId: user.id, token: hash, expiresAt: new Date(Date.now() + 3_600_000) },
    })
    const cfg = await getClinicConfigFromDB()
    await sendPasswordResetEmail(user.email, user.name, plain, cfg).catch(() => {})
  }
  return { ok: true }
}

export async function resetPasswordAction(_prev: ActionResult | null, formData: FormData): Promise<ActionResult> {
  const token    = formData.get('token')?.toString() ?? ''
  const password = formData.get('password')?.toString() ?? ''
  const confirm  = formData.get('confirm')?.toString() ?? ''

  if (password.length < 8) return { error: 'La contraseña debe tener al menos 8 caracteres.' }
  if (password !== confirm)  return { error: 'Las contraseñas no coinciden.' }

  const tokenHash  = createHash('sha256').update(token).digest('hex')
  const resetToken = await prisma.passwordResetToken.findUnique({ where: { token: tokenHash } })
  if (!resetToken || resetToken.usedAt || resetToken.expiresAt < new Date()) {
    return { error: 'El enlace ha expirado o ya fue utilizado. Solicita uno nuevo.' }
  }

  const passwordHash = await bcrypt.hash(password, 12)
  await prisma.$transaction([
    prisma.staffUser.update({
      where: { id: resetToken.userId },
      data: { passwordHash, sessionVersion: { increment: 1 } },
    }),
    prisma.passwordResetToken.update({ where: { id: resetToken.id }, data: { usedAt: new Date() } }),
  ])
  return { ok: true }
}
