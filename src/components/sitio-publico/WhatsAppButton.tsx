import { MessageCircle } from 'lucide-react'
import { contactInfo } from '@/lib/sitio-publico-data'

export function WhatsAppButton() {
  if (!contactInfo.whatsapp) return null

  // z-40: por debajo del header y del aviso de cookies (z-50)
  return (
    <a
      href={`https://wa.me/${contactInfo.whatsapp.replace(/\D/g, '')}`}
      target="_blank"
      rel="noopener noreferrer"
      aria-label="Enviar mensaje por WhatsApp (se abre en una pestaña nueva)"
      className="fixed bottom-5 right-5 z-40 flex h-14 w-14 items-center justify-center rounded-full bg-green-700 text-white shadow-lg transition-colors hover:bg-green-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-green-700 print:hidden"
    >
      <MessageCircle className="h-7 w-7" aria-hidden="true" />
    </a>
  )
}
