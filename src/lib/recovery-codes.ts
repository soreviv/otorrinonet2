import { randomInt, createHash } from 'node:crypto'

/**
 * Códigos de respaldo de 2FA (un solo uso).
 *
 * Formato: XXXXX-XXXXX con un alfabeto de 31 símbolos sin caracteres que se
 * confunden al copiarlos a mano (sin 0/O, 1/I/L) → ~49 bits de entropía por
 * código. Con esa entropía y el límite de intentos del login basta un SHA-256
 * (no hace falta bcrypt) y permite buscar el código directo en la BD.
 */
const ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ'
export const RECOVERY_CODE_COUNT = 10

export function generateRecoveryCodes(count = RECOVERY_CODE_COUNT): string[] {
  const codes = new Set<string>()
  while (codes.size < count) {
    let raw = ''
    for (let i = 0; i < 10; i++) raw += ALPHABET[randomInt(ALPHABET.length)]
    codes.add(`${raw.slice(0, 5)}-${raw.slice(5)}`)
  }
  return [...codes]
}

/** Acepta minúsculas, espacios y con o sin guion. */
export function normalizeRecoveryCode(input: string): string {
  return input.toUpperCase().replace(/[^0-9A-Z]/g, '')
}

export function hashRecoveryCode(input: string): string {
  return createHash('sha256').update(normalizeRecoveryCode(input)).digest('hex')
}

/** ¿Lo que escribió el usuario tiene forma de código de respaldo (no de TOTP)? */
export function looksLikeRecoveryCode(input: string): boolean {
  return normalizeRecoveryCode(input).length === 10
}
