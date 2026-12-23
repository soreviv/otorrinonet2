import { verifySync } from 'otplib'

/**
 * Comprueba un código de la app de autenticación.
 *
 * `verifySync` devuelve un OBJETO `{ valid }`, no un booleano: usarlo directo en un `if`
 * acepta cualquier código. Además lanza un error si el código no son 6 dígitos.
 * Se toleran 30 s de desfase entre el reloj del teléfono y el del servidor.
 */
export function isTotpValid(token: string, secret: string): boolean {
  if (!/^\d{6}$/.test(token)) return false
  return verifySync({ token, secret, epochTolerance: 30 }).valid === true
}
