import { createCipheriv, createDecipheriv, createHmac, randomBytes, scryptSync } from 'crypto'

const algorithm = 'aes-256-gcm'

let cachedKey: Buffer | null = null
let cachedKeyFingerprint: string | null = null

function getKey(): Buffer {
  const password = process.env.ENCRYPTION_KEY
  const kdfSalt = process.env.ENCRYPTION_KDF_SALT

  if (!password || !kdfSalt) {
    if (process.env.NODE_ENV === 'production') {
      throw new Error(
        '[crypto] ENCRYPTION_KEY y ENCRYPTION_KDF_SALT son obligatorias en producción. ' +
        'Genera valores con: openssl rand -hex 32',
      )
    }
    const devFp = '__dev__'
    if (cachedKey && cachedKeyFingerprint === devFp) return cachedKey
    cachedKey = scryptSync('otorrinonet-dev-key-not-for-production', 'otorrinonet-kdf-salt-dev', 32)
    cachedKeyFingerprint = devFp
    return cachedKey
  }

  const fp = `${password}:${kdfSalt}`
  if (cachedKey && cachedKeyFingerprint === fp) return cachedKey
  cachedKey = scryptSync(password, kdfSalt, 32)
  cachedKeyFingerprint = fp
  return cachedKey
}

// Returns "iv:authTag:encryptedHex"
export function encrypt(text: string): string {
  if (!text) return text
  const key = getKey()
  const iv = randomBytes(16)
  const cipher = createCipheriv(algorithm, key, iv)
  let encrypted = cipher.update(text, 'utf8', 'hex')
  encrypted += cipher.final('hex')
  const authTag = cipher.getAuthTag().toString('hex')
  return `${iv.toString('hex')}:${authTag}:${encrypted}`
}

/**
 * HMAC-SHA256 para sellar documentos (ver document-seal.ts). Usa una llave derivada de
 * ENCRYPTION_KEY y no de SESSION_SECRET, para que renovar las sesiones no invalide los sellos.
 */
export function hmacDocumento(contenido: string): string {
  const key = createHmac('sha256', getKey()).update('sello-documentos').digest()
  return createHmac('sha256', key).update(contenido).digest('hex')
}

export function decrypt(data: string): string {
  if (!data || !data.includes(':')) return data
  try {
    const [ivHex, authTagHex, encryptedText] = data.split(':')
    const key = getKey()
    const iv = Buffer.from(ivHex, 'hex')
    const authTag = Buffer.from(authTagHex, 'hex')
    const decipher = createDecipheriv(algorithm, key, iv)
    decipher.setAuthTag(authTag)
    let decrypted = decipher.update(encryptedText, 'hex', 'utf8')
    decrypted += decipher.final('utf8')
    return decrypted
  } catch {
    // Data wasn't encrypted (legacy plaintext) — return as-is
    return data
  }
}
