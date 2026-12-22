import { describe, it, expect } from 'vitest'
import {
  generateRecoveryCodes,
  normalizeRecoveryCode,
  hashRecoveryCode,
  looksLikeRecoveryCode,
  RECOVERY_CODE_COUNT,
} from '@/lib/recovery-codes'

describe('códigos de respaldo', () => {
  it('genera 10 códigos distintos con formato XXXXX-XXXXX', () => {
    const codes = generateRecoveryCodes()
    expect(codes).toHaveLength(RECOVERY_CODE_COUNT)
    expect(new Set(codes).size).toBe(RECOVERY_CODE_COUNT)
    for (const c of codes) expect(c).toMatch(/^[2-9A-HJKMNP-Z]{5}-[2-9A-HJKMNP-Z]{5}$/)
  })

  it('no usa caracteres que se confunden (0, O, 1, I, L)', () => {
    const all = generateRecoveryCodes(200).join('')
    expect(all).not.toMatch(/[01OIL]/)
  })

  it('acepta minúsculas, espacios y sin guion como el mismo código', () => {
    expect(normalizeRecoveryCode(' abcde-fghjk ')).toBe('ABCDEFGHJK')
    expect(hashRecoveryCode('abcde fghjk')).toBe(hashRecoveryCode('ABCDE-FGHJK'))
  })

  it('guarda un hash, no el código en claro', () => {
    const h = hashRecoveryCode('ABCDE-FGHJK')
    expect(h).toMatch(/^[0-9a-f]{64}$/)
    expect(h).not.toContain('ABCDE')
  })

  it('distingue un código de respaldo de un código TOTP de 6 dígitos', () => {
    expect(looksLikeRecoveryCode('123456')).toBe(false)
    expect(looksLikeRecoveryCode('ABCDE-FGHJK')).toBe(true)
    expect(looksLikeRecoveryCode('abcdefghjk')).toBe(true)
  })
})
