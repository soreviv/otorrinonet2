import { prisma } from '@/lib/prisma'
import { generateRecoveryCodes, hashRecoveryCode } from '@/lib/recovery-codes'

// Funciones de BD para los códigos de respaldo. Viven en lib/ y no en un
// archivo 'use server' a propósito: así no quedan expuestas como Server Actions
// que el navegador pueda invocar con un userId arbitrario.

/** Borra los códigos anteriores del usuario y crea 10 nuevos. Devuelve los códigos en claro (mostrarlos una sola vez). */
export async function issueRecoveryCodes(userId: string): Promise<string[]> {
  const codes = generateRecoveryCodes()
  await prisma.$transaction([
    prisma.staffRecoveryCode.deleteMany({ where: { userId } }),
    prisma.staffRecoveryCode.createMany({
      data: codes.map(code => ({ userId, codeHash: hashRecoveryCode(code) })),
    }),
  ])
  return codes
}

/**
 * Marca el código como usado si es válido y no se había usado.
 * El updateMany con `usedAt: null` es atómico: dos intentos simultáneos con el
 * mismo código no pueden pasar los dos.
 */
export async function consumeRecoveryCode(userId: string, input: string): Promise<boolean> {
  const { count } = await prisma.staffRecoveryCode.updateMany({
    where: { userId, codeHash: hashRecoveryCode(input), usedAt: null },
    data: { usedAt: new Date() },
  })
  return count === 1
}

export async function countRemainingRecoveryCodes(userId: string): Promise<number> {
  return prisma.staffRecoveryCode.count({ where: { userId, usedAt: null } })
}

/** Borra TOTP y códigos de respaldo, y revoca las sesiones abiertas (sessionVersion + 1). */
export async function clearTwoFactor(userId: string): Promise<void> {
  await prisma.$transaction([
    prisma.staffRecoveryCode.deleteMany({ where: { userId } }),
    prisma.staffUser.update({
      where: { id: userId },
      data: { totpSecret: null, totpEnabled: false, sessionVersion: { increment: 1 } },
    }),
  ])
}
