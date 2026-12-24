import QRCode from 'qrcode'
import type { Prescription } from '@/lib/notas-types'

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

function formatDateLong(iso: string): string {
  return new Date(iso + (iso.length === 10 ? 'T00:00:00' : '')).toLocaleDateString('es-MX', {
    day: 'numeric', month: 'long', year: 'numeric',
  })
}

export async function printPrescription(rx: Prescription): Promise<void> {
  const win = window.open('', '_blank', 'width=800,height=900')
  if (!win) return

  const verifyUrl = `${window.location.origin}/verificar/receta/${rx.id}${rx.firmaHash ? `?hash=${rx.firmaHash}` : ''}`
  const qrDataUrl = await QRCode.toDataURL(verifyUrl, { width: 100, margin: 1, color: { dark: '#0c4a6e', light: '#ffffff' } })

  const medsHtml = rx.medications.map((med, i) => `
    <div class="med-card">
      <div class="med-num">${i + 1}</div>
      <div class="med-body">
        <div class="med-name">${esc(med.name)}${med.brandName ? ` <span class="brand">(${esc(med.brandName)})</span>` : ''}</div>
        ${med.presentation ? `<div class="med-pres">${esc(med.presentation)}</div>` : ''}
        <div class="med-grid">
          <div><span class="lbl">Dosis</span><span class="val">${esc(med.dose)}</span></div>
          <div><span class="lbl">Frecuencia</span><span class="val">${esc(med.frequency)}</span></div>
          <div><span class="lbl">Duración</span><span class="val">${esc(med.duration || '—')}</span></div>
          ${med.route ? `<div><span class="lbl">Vía</span><span class="val">${esc(med.route)}</span></div>` : ''}
        </div>
        ${med.instructions ? `<div class="med-inst">ℹ ${esc(med.instructions)}</div>` : ''}
      </div>
    </div>
  `).join('')

  const sigHtml = rx.signatureData
    ? `<img class="sig-img" src="${rx.signatureData}" alt="Firma autógrafa"/>`
    : `<div class="sig-blank"></div>`

  const html = `<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="UTF-8">
<title>Receta — ${esc(rx.patientName)}</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=DM+Sans:opsz,wght@9..40,400;9..40,600;9..40,700&family=Inter:wght@400;500;600;700&family=IBM+Plex+Mono:wght@400;500;600&display=swap">
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: 'Inter', Arial, sans-serif; font-size: 13px; color: #1e293b; background: #fff; }
  @page { size: letter; margin: 12mm 14mm; }

  /* ── Header clínica ── */
  .header {
    background: #0369a1; color: #fff;
    padding: 12px 16px;
    border-radius: 4px 4px 0 0;
    display: flex; align-items: center; gap: 12px;
  }
  /* Tamaño mínimo para que la ® del logo se lea impresa: no reducir */
  .header .clinic-logo {
    width: 128px; height: 92px; background: #fff;
    border-radius: 7px; padding: 4px; flex-shrink: 0;
    display: flex; align-items: center; justify-content: center;
  }
  .header .clinic-logo img { max-width: 100%; max-height: 100%; object-fit: contain; }
  .header h1 { font-family: 'DM Sans', Arial, sans-serif; font-size: 15px; font-weight: 700; letter-spacing: -0.02em; margin-bottom: 3px; }
  .header .sub { font-size: 11px; color: #e0f2fe; display: flex; gap: 14px; flex-wrap: wrap; }

  /* ── Barra de impresión ── */
  .print-bar {
    position: sticky; top: 0; z-index: 100;
    background: #0c4a6e; color: #fff;
    padding: 10px 16px;
    display: flex; justify-content: space-between; align-items: center;
    gap: 12px;
    box-shadow: 0 2px 6px rgba(0,0,0,.25);
  }
  .print-bar span { font-size: 13px; font-weight: 600; }
  .print-bar .btn-print {
    background: #fff; color: #0c4a6e;
    border: none; border-radius: 5px;
    padding: 7px 20px; font-size: 13px; font-weight: 700;
    cursor: pointer; letter-spacing: .02em;
  }
  .print-bar .btn-print:hover { background: #e0f2fe; }
  .print-bar .btn-close {
    background: transparent; color: #fff;
    border: 1px solid rgba(255,255,255,.45); border-radius: 5px;
    padding: 7px 14px; font-size: 12px; font-weight: 600;
    cursor: pointer;
  }
  .print-bar .btn-close:hover { background: rgba(255,255,255,.1); }

  /* ── Doctor strip ── */
  .doc-strip {
    background: #e0f2fe;
    padding: 9px 16px;
    display: flex; justify-content: space-between; align-items: center; gap: 12px;
    border-bottom: 1px solid #bae6fd;
  }
  .doc-strip .doc-info { flex: 1; min-width: 0; display: flex; align-items: center; gap: 10px; }
  .doc-strip .uni-logo {
    width: 36px; height: 36px; background: #fff; border-radius: 5px;
    padding: 3px; flex-shrink: 0;
    display: flex; align-items: center; justify-content: center;
    border: 1px solid #bae6fd;
  }
  .doc-strip .uni-logo img { max-width: 100%; max-height: 100%; object-fit: contain; }
  .doc-strip .name { font-family: 'DM Sans', Arial, sans-serif; font-weight: 700; font-size: 12px; letter-spacing: -0.01em; color: #0c4a6e; }
  .doc-strip .uni { font-size: 10px; color: #64748b; margin-top: 2px; }
  .doc-strip .cedulas { display: flex; flex-direction: column; align-items: flex-end; gap: 3px; flex-shrink: 0; }
  .ced { font-family: 'IBM Plex Mono', monospace; font-size: 10px; padding: 2px 6px; border-radius: 4px; }
  .ced.general { background: #f1f5f9; color: #475569; }
  .ced.especialidad { background: #dbeafe; color: #1e40af; }

  /* ── Paciente + fecha ── */
  .patient-row {
    display: flex; justify-content: space-between;
    padding: 9px 16px;
    background: #f8fafc; border-bottom: 1px solid #e2e8f0;
  }
  .patient-row .lbl { font-size: 10px; text-transform: uppercase; letter-spacing: .05em; color: #94a3b8; font-weight: 700; }
  .patient-row .val { font-weight: 600; font-size: 15px; color: #0f172a; margin-top: 2px; }

  /* ── Datos clínicos ── */
  .clinical-row {
    padding: 7px 16px;
    background: #f8fafc; border-bottom: 1px solid #e2e8f0;
    display: flex; flex-wrap: wrap; gap: 14px;
  }
  .clinical-row .item .lbl { font-size: 10px; text-transform: uppercase; letter-spacing: .05em; color: #94a3b8; font-weight: 700; display: block; }
  .clinical-row .item .val { font-size: 13px; font-weight: 600; color: #334155; }
  .clinical-row .allergies { width: 100%; }
  .clinical-row .allergies .val { color: #dc2626; }

  /* ── Diagnóstico ── */
  .diag-row {
    padding: 7px 16px;
    background: #fffbeb; border-bottom: 1px solid #fde68a;
  }
  .diag-row .lbl { font-size: 10px; text-transform: uppercase; letter-spacing: .05em; color: #92400e; font-weight: 700; }
  .diag-row .val { font-size: 14px; font-weight: 600; color: #1c1917; margin-top: 2px; }

  /* ── Medicamentos ── */
  .meds-section { padding: 12px 16px 4px; }
  .meds-header {
    display: flex; align-items: center; gap: 8px;
    margin-bottom: 10px;
    padding-bottom: 7px;
    border-bottom: 2px solid #e2e8f0;
  }
  .rx-symbol { font-family: 'DM Sans', Arial, sans-serif; font-size: 26px; color: #0369a1; font-style: italic; font-weight: 900; line-height: 1; }
  .meds-title { font-size: 11px; font-weight: 700; color: #0c4a6e; text-transform: uppercase; letter-spacing: .06em; }

  .med-card {
    display: flex; gap: 10px;
    padding: 9px 10px;
    background: #f8fafc; border-radius: 6px;
    border: 1px solid #e2e8f0;
    margin-bottom: 7px;
    page-break-inside: avoid;
  }
  .med-num {
    width: 20px; height: 20px; border-radius: 50%;
    background: #dbeafe; color: #1e40af;
    font-size: 10px; font-weight: 700;
    display: flex; align-items: center; justify-content: center;
    flex-shrink: 0; margin-top: 1px;
  }
  .med-body { flex: 1; }
  .med-name { font-family: 'DM Sans', Arial, sans-serif; font-weight: 700; font-size: 15px; letter-spacing: -0.01em; color: #0f172a; }
  .brand { font-weight: 400; font-style: italic; color: #64748b; font-size: 13px; }
  .med-pres { font-size: 12px; color: #64748b; margin-top: 1px; }
  .med-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 6px; margin-top: 7px; }
  .med-grid .lbl { font-size: 10px; text-transform: uppercase; letter-spacing: .05em; color: #94a3b8; font-weight: 700; display: block; }
  .med-grid .val { font-weight: 600; font-size: 13px; color: #334155; }
  .med-inst { font-size: 12px; color: #0369a1; margin-top: 5px; background: #e0f2fe; padding: 3px 7px; border-radius: 4px; }

  /* ── Timestamp de firma ── */
  .signed-ts {
    margin: 4px 16px 0;
    font-size: 9px; font-family: 'IBM Plex Mono', monospace; color: #64748b;
    background: #f1f5f9; padding: 4px 8px; border-radius: 4px;
  }

  /* ── Sección inferior: firma + sello + QR ── */
  .bottom-section {
    margin: 12px 16px 0;
    padding-top: 10px;
    border-top: 1px solid #e2e8f0;
    display: flex;
    align-items: flex-end;
    justify-content: space-between;
    gap: 12px;
    page-break-inside: avoid;
  }

  /* Bloque firma + sello */
  .sig-block {
    display: flex;
    align-items: flex-end;
    gap: 20px;
    flex: 1;
  }

  /* Área de firma */
  .sig-area { text-align: center; min-width: 180px; }
  .sig-img { max-width: 180px; max-height: 72px; object-fit: contain; display: block; margin: 0 auto 4px; }
  .sig-blank {
    width: 180px; height: 60px;
    border-bottom: 1.5px solid #475569;
    margin: 0 auto 4px;
  }
  .sig-line { width: 180px; height: 1px; background: #94a3b8; margin: 0 auto 4px; }
  .sig-name { font-family: 'DM Sans', Arial, sans-serif; font-weight: 700; font-size: 11px; letter-spacing: -0.01em; color: #0c4a6e; }
  .sig-sub { font-size: 9px; color: #64748b; margin-top: 2px; }

  /* QR */
  .qr-box { display: flex; flex-direction: column; align-items: center; gap: 3px; flex-shrink: 0; }
  .qr-box img { width: 80px; height: 80px; }
  .qr-label { font-family: 'IBM Plex Mono', monospace; font-size: 8px; color: #64748b; text-align: center; max-width: 80px; line-height: 1.3; }

  /* ── Pie de página ── */
  .footer {
    margin: 10px 16px 0;
    padding: 7px 10px;
    background: #f1f5f9; border-top: 1px solid #e2e8f0;
    border-radius: 0 0 4px 4px;
    display: flex; justify-content: space-between; align-items: center; gap: 8px;
    font-size: 8px; color: #94a3b8;
  }
  .footer .validity { font-weight: 600; color: #64748b; }

  @media print {
    body { background: #fff; }
    .no-print { display: none !important; }
  }
</style>
</head>
<body>

  <!-- Barra de impresión (oculta al imprimir) -->
  <div class="print-bar no-print">
    <span>Vista previa de receta</span>
    <div style="display:flex;gap:8px">
      <button class="btn-print" type="button">Imprimir receta</button>
      <button class="btn-close" type="button">Cerrar</button>
    </div>
  </div>

  <!-- Header: Clínica -->
  <div class="header">
    ${rx.clinicLogoUrl ? `<div class="clinic-logo"><img src="${esc(rx.clinicLogoUrl)}" alt="Logo del consultorio"/></div>` : ''}
    <div class="clinic-info">
      <h1>${esc(rx.clinicName)}</h1>
      <div class="sub">
        ${rx.clinicAddress ? `<span>${esc(rx.clinicAddress)}</span>` : ''}
        ${rx.clinicPhone ? `<span>Tel. ${esc(rx.clinicPhone)}</span>` : ''}
        ${rx.clinicEmail ? `<span>${esc(rx.clinicEmail)}</span>` : ''}
        ${rx.clinicCofepris ? `<span>COFEPRIS AF: ${esc(rx.clinicCofepris)}</span>` : ''}
      </div>
    </div>
  </div>

  <!-- Doctor strip -->
  <div class="doc-strip">
    <div class="doc-info">
      ${rx.doctorUniversityLogoUrl ? `<div class="uni-logo"><img src="${esc(rx.doctorUniversityLogoUrl)}" alt="Escudo de la universidad de licenciatura"/></div>` : ''}
      ${rx.doctorSpecialtyUniversityLogoUrl ? `<div class="uni-logo"><img src="${esc(rx.doctorSpecialtyUniversityLogoUrl)}" alt="Escudo de la universidad de especialidad"/></div>` : ''}
      <div>
        <div class="name">${esc(rx.doctorName)}</div>
        ${rx.doctorUniversity ? `<div class="uni">Licenciatura: ${esc(rx.doctorUniversity)}</div>` : ''}
        ${rx.doctorSpecialtyUniversity ? `<div class="uni">Especialidad: ${esc(rx.doctorSpecialtyUniversity)}</div>` : ''}
      </div>
    </div>
    <div class="cedulas">
      ${rx.doctorLicense ? `<span class="ced general">Céd. Prof. ${esc(rx.doctorLicense)}</span>` : ''}
      ${rx.doctorSpecialtyLicense ? `<span class="ced especialidad">Céd. Esp. ${esc(rx.doctorSpecialtyLicense)}</span>` : ''}
    </div>
  </div>

  <!-- Paciente + fecha -->
  <div class="patient-row">
    <div>
      <div class="lbl">Paciente</div>
      <div class="val">${esc(rx.patientName)}</div>
    </div>
    <div style="text-align:right">
      <div class="lbl">Fecha de expedición</div>
      <div class="val">${formatDateLong(rx.date)}</div>
    </div>
  </div>

  <!-- Datos clínicos -->
  ${(rx.patientBirthDate || rx.patientAge != null || rx.patientSex || rx.patientWeight || rx.patientHeight || rx.patientBMI != null || rx.patientTemperature != null || rx.patientBloodPressure || rx.patientHeartRate != null || rx.patientRespiratoryRate != null || rx.patientOxygenSaturation != null || rx.patientGlucose != null || rx.patientAllergies?.length) ? `
  <div class="clinical-row">
    ${rx.patientBirthDate ? `<div class="item"><span class="lbl">Fecha de nacimiento</span><span class="val">${formatDateLong(rx.patientBirthDate)}</span></div>` : ''}
    ${rx.patientAge != null ? `<div class="item"><span class="lbl">Edad</span><span class="val">${rx.patientAge} años</span></div>` : ''}
    ${rx.patientSex ? `<div class="item"><span class="lbl">Sexo</span><span class="val">${esc(rx.patientSex)}</span></div>` : ''}
    ${rx.patientWeight != null ? `<div class="item"><span class="lbl">Peso</span><span class="val">${rx.patientWeight} kg</span></div>` : ''}
    ${rx.patientHeight != null ? `<div class="item"><span class="lbl">Talla</span><span class="val">${rx.patientHeight} cm</span></div>` : ''}
    ${rx.patientBMI != null ? `<div class="item"><span class="lbl">IMC</span><span class="val">${rx.patientBMI}</span></div>` : ''}
    ${rx.patientTemperature != null ? `<div class="item"><span class="lbl">Temperatura</span><span class="val">${rx.patientTemperature} °C</span></div>` : ''}
    ${rx.patientBloodPressure ? `<div class="item"><span class="lbl">Presión arterial</span><span class="val">${esc(rx.patientBloodPressure)}</span></div>` : ''}
    ${rx.patientHeartRate != null ? `<div class="item"><span class="lbl">Frec. cardíaca</span><span class="val">${rx.patientHeartRate} lpm</span></div>` : ''}
    ${rx.patientRespiratoryRate != null ? `<div class="item"><span class="lbl">Frec. respiratoria</span><span class="val">${rx.patientRespiratoryRate} rpm</span></div>` : ''}
    ${rx.patientOxygenSaturation != null ? `<div class="item"><span class="lbl">SpO₂</span><span class="val">${rx.patientOxygenSaturation}%</span></div>` : ''}
    ${rx.patientGlucose != null ? `<div class="item"><span class="lbl">Glucosa</span><span class="val">${rx.patientGlucose} mg/dL</span></div>` : ''}
    ${rx.patientAllergies?.length ? `<div class="item allergies"><span class="lbl">Alergias</span><span class="val">${rx.patientAllergies.map(esc).join(', ')}</span></div>` : ''}
  </div>` : ''}

  <!-- Diagnóstico -->
  ${rx.diagnosis ? `
  <div class="diag-row">
    <div class="lbl">Diagnóstico médico</div>
    <div class="val">${esc(rx.diagnosis)}</div>
  </div>` : ''}

  <!-- Medicamentos -->
  <div class="meds-section">
    <div class="meds-header">
      <span class="rx-symbol">℞</span>
      <span class="meds-title">Medicamentos prescritos</span>
    </div>
    ${medsHtml}
  </div>

  <!-- Timestamp firma electrónica -->
  ${rx.integro === false ? `<div style="background:#fef2f2;border:1px solid #dc2626;color:#991b1b;padding:6px 10px;margin:8px 16px;font-weight:700;">⚠ ESTE DOCUMENTO CAMBIÓ DESPUÉS DE FIRMARSE. No es confiable.</div>` : ''}
  ${rx.signedAt ? `
  <div class="signed-ts">
    ✓ Firmada electrónicamente · ${new Date(rx.signedAt).toLocaleString('es-MX', { timeZone: 'America/Mexico_City', dateStyle: 'long', timeStyle: 'short' })}
    ${rx.firmaHash ? `· Sello: <span style="color:#475569">${rx.firmaHash}</span>` : ''}
  </div>` : `
  <div class="signed-ts" style="background:#fffbeb; border:1px solid #fde68a; color:#92400e;">
    ⚠ BORRADOR SIN FIRMA — este documento no es una receta válida hasta ser firmado electrónicamente por el médico.
  </div>`}

  <!-- Firma + sello + QR -->
  <div class="bottom-section">

    <div class="sig-block">
      <!-- Firma -->
      <div class="sig-area">
        ${sigHtml}
        <div class="sig-name">${esc(rx.doctorName)}</div>
        <div class="sig-sub">Firma autógrafa${rx.signatureData ? ' registrada' : ''}</div>
      </div>

    </div>

    <!-- QR verificación -->
    <div class="qr-box">
      <img src="${qrDataUrl}" alt="QR de verificación"/>
      <div class="qr-label">Escanea para verificar autenticidad</div>
    </div>

  </div>

  <!-- Pie -->
  <div class="footer">
    <span>Receta expedida conforme a NOM-004-SSA3-2012 y NOM-024-SSA3-2012 · Uso exclusivo para el paciente indicado</span>
    <span class="validity">Válida por 30 días a partir de la fecha de expedición</span>
  </div>

</body>
</html>`

  win.document.write(html)
  win.document.close()

  // La CSP (script-src sin unsafe-inline) se hereda en la ventana about:blank y
  // bloquea onclick/<script> inline; los listeners se adjuntan desde el opener.
  win.document.querySelector('.btn-print')?.addEventListener('click', () => win.print())
  win.document.querySelector('.btn-close')?.addEventListener('click', () => win.close())

  const autoPrint = () => { win.focus(); win.print() }
  if (win.document.readyState === 'complete') autoPrint()
  else win.addEventListener('load', autoPrint)
}
