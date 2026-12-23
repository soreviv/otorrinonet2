import { NextRequest, NextResponse } from 'next/server'
import { verifySession } from '@/lib/dal'
import { writeFile, mkdir } from 'fs/promises'
import { join } from 'path'
import { randomUUID } from 'crypto'

// La extensión sale de aquí y no del nombre enviado, para no guardar p. ej. un .html
const EXTENSIONES = new Map([['image/jpeg', '.jpg'], ['image/png', '.png'], ['image/webp', '.webp'], ['image/gif', '.gif']])
const MAX_BYTES = 5 * 1024 * 1024

export async function POST(req: NextRequest) {
  try {
    await verifySession()
  } catch {
    return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
  }

  let formData: FormData
  try {
    formData = await req.formData()
  } catch {
    return NextResponse.json({ error: 'Solicitud inválida' }, { status: 400 })
  }

  const file = formData.get('imagen')
  if (!(file instanceof File)) {
    return NextResponse.json({ error: 'No se recibió ningún archivo' }, { status: 400 })
  }
  const ext = EXTENSIONES.get(file.type)
  if (!ext) {
    return NextResponse.json({ error: 'Tipo de archivo no permitido (JPG, PNG, WebP, GIF)' }, { status: 400 })
  }
  if (file.size > MAX_BYTES) {
    return NextResponse.json({ error: 'El archivo supera el límite de 5 MB' }, { status: 400 })
  }

  const filename = `${randomUUID()}${ext}`
  const dir = join(process.cwd(), 'public', 'assets', 'tienda')

  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, filename), Buffer.from(await file.arrayBuffer()))

  return NextResponse.json({ url: `/assets/tienda/${filename}` })
}
