import { describe, it, expect, vi } from 'vitest'
import { encrypt, decrypt, hmacDocumento } from '@/lib/crypto'

describe('crypto - encrypt() / decrypt()', () => {
  it('hace round-trip de un texto simple', () => {
    const plaintext = 'Paciente: Juan Pérez'
    const encrypted = encrypt(plaintext)
    expect(encrypted).not.toBe(plaintext)
    expect(decrypt(encrypted)).toBe(plaintext)
  })

  it('produce el formato iv:authTag:cipher (tres segmentos hex)', () => {
    const encrypted = encrypt('dato clínico')
    const parts = encrypted.split(':')
    expect(parts).toHaveLength(3)
    // iv = 16 bytes → 32 hex, authTag = 16 bytes → 32 hex
    expect(parts[0]).toMatch(/^[0-9a-f]{32}$/)
    expect(parts[1]).toMatch(/^[0-9a-f]{32}$/)
    expect(parts[2]).toMatch(/^[0-9a-f]+$/)
  })

  it('usa un IV aleatorio: dos cifrados del mismo texto difieren', () => {
    const a = encrypt('mismo texto')
    const b = encrypt('mismo texto')
    expect(a).not.toBe(b)
    // pero ambos descifran al mismo valor
    expect(decrypt(a)).toBe('mismo texto')
    expect(decrypt(b)).toBe('mismo texto')
  })

  it('preserva caracteres unicode y acentos', () => {
    const plaintext = 'Diagnóstico: otitis — niño, ñandú, 🩺'
    expect(decrypt(encrypt(plaintext))).toBe(plaintext)
  })

  it('devuelve el string vacío sin cifrar', () => {
    expect(encrypt('')).toBe('')
    expect(decrypt('')).toBe('')
  })

  it('trata como plaintext legado los valores sin ":"', () => {
    expect(decrypt('texto-plano-sin-cifrar')).toBe('texto-plano-sin-cifrar')
  })

  it('devuelve el dato original si el authTag fue manipulado', () => {
    const encrypted = encrypt('nota confidencial')
    const [iv, authTag, cipher] = encrypted.split(':')
    // invertir un carácter del authTag → GCM debe fallar la verificación
    const tamperedTag = authTag.slice(0, -1) + (authTag.at(-1) === '0' ? '1' : '0')
    const tampered = `${iv}:${tamperedTag}:${cipher}`
    expect(decrypt(tampered)).toBe(tampered)
  })

  it('devuelve el dato original si el ciphertext fue manipulado', () => {
    const encrypted = encrypt('nota confidencial')
    const [iv, authTag, cipher] = encrypted.split(':')
    const tamperedCipher = cipher.slice(0, -1) + (cipher.at(-1) === '0' ? '1' : '0')
    const tampered = `${iv}:${authTag}:${tamperedCipher}`
    expect(decrypt(tampered)).toBe(tampered)
  })
})

describe('crypto - hmacDocumento()', () => {
  it('devuelve 64 caracteres hex, es determinista y cambia con el contenido', () => {
    expect(hmacDocumento('a')).toMatch(/^[0-9a-f]{64}$/)
    expect(hmacDocumento('a')).toBe(hmacDocumento('a'))
    expect(hmacDocumento('a')).not.toBe(hmacDocumento('b'))
  })

  it('depende de la llave del servidor: no basta conocer el contenido', () => {
    const base = hmacDocumento('a')
    vi.stubEnv('ENCRYPTION_KEY', 'otra-llave')
    vi.stubEnv('ENCRYPTION_KDF_SALT', 'otra-sal')
    expect(hmacDocumento('a')).not.toBe(base)
    vi.unstubAllEnvs()
  })
})
