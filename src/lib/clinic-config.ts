import { prisma } from '@/lib/prisma'

export const CLINIC_CONFIG = {
  doctorName: process.env.DOCTOR_NAME ?? 'Dr. Alejandro Viveros Domínguez',
  doctorLicense: process.env.DOCTOR_LICENSE ?? '',
  doctorSpecialtyLicense: process.env.DOCTOR_SPECIALTY_LICENSE ?? '',
  doctorUniversity: process.env.DOCTOR_UNIVERSITY ?? '',
  doctorUniversityLogoUrl: '' as string,
  doctorSpecialtyUniversity: process.env.DOCTOR_SPECIALTY_UNIVERSITY ?? '',
  doctorSpecialtyUniversityLogoUrl: '' as string,
  doctorSignatureImageUrl: '' as string,
  clinicName: process.env.CLINIC_NAME ?? 'Clínica ORL Viveros',
  clinicAddress: process.env.CLINIC_ADDRESS ?? '',
  clinicPhone: process.env.CLINIC_PHONE ?? '',
  clinicEmail: process.env.CLINIC_EMAIL ?? '',
  clinicLogoUrl: '' as string,
  clinicCofepris: process.env.CLINIC_COFEPRIS ?? undefined,
  // NOM-024 / DGIS
  clues: process.env.DGIS_CLUES ?? '',
  curpPrestador: process.env.DGIS_CURP_PRESTADOR ?? '',
  servicioAtencionCex: process.env.DGIS_SERVICIO_ATENCION
    ? parseInt(process.env.DGIS_SERVICIO_ATENCION)
    : null as number | null,
}

export async function getClinicConfigFromDB(): Promise<typeof CLINIC_CONFIG> {
  try {
    const cfg = await prisma.clinicConfig.findUnique({ where: { id: 'singleton' } })
    if (!cfg) return CLINIC_CONFIG
    return {
      doctorName: cfg.doctorName || CLINIC_CONFIG.doctorName,
      doctorLicense: cfg.doctorLicense || CLINIC_CONFIG.doctorLicense,
      doctorSpecialtyLicense: cfg.doctorSpecialtyLicense || CLINIC_CONFIG.doctorSpecialtyLicense,
      doctorUniversity: cfg.doctorUniversity || CLINIC_CONFIG.doctorUniversity,
      doctorUniversityLogoUrl: cfg.doctorUniversityLogoUrl || '',
      doctorSpecialtyUniversity: cfg.doctorSpecialtyUniversity || CLINIC_CONFIG.doctorSpecialtyUniversity,
      doctorSpecialtyUniversityLogoUrl: cfg.doctorSpecialtyUniversityLogoUrl || '',
      doctorSignatureImageUrl: cfg.doctorSignatureImageUrl || '',
      clinicName: cfg.clinicName || CLINIC_CONFIG.clinicName,
      clinicAddress: cfg.clinicAddress || CLINIC_CONFIG.clinicAddress,
      clinicPhone: cfg.clinicPhone || CLINIC_CONFIG.clinicPhone,
      clinicEmail: cfg.clinicEmail || CLINIC_CONFIG.clinicEmail,
      clinicLogoUrl: cfg.clinicLogoUrl || '',
      clinicCofepris: cfg.clinicCofepris || CLINIC_CONFIG.clinicCofepris,
      clues: cfg.clues || CLINIC_CONFIG.clues,
      curpPrestador: cfg.curpPrestador || CLINIC_CONFIG.curpPrestador,
      servicioAtencionCex: cfg.servicioAtencionCex ?? CLINIC_CONFIG.servicioAtencionCex,
    }
  } catch {
    return CLINIC_CONFIG
  }
}
