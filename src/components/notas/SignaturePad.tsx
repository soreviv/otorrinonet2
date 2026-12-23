'use client'

import { useRef, useState } from 'react'

interface Props {
  label: string
  /** PNG en data URL, o null si se borró */
  onChange: (dataUrl: string | null) => void
}

export function SignaturePad({ label, onChange }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const last = useRef<{ x: number; y: number } | null>(null)
  const drawn = useRef(false)
  const [hasStrokes, setHasStrokes] = useState(false)

  function position(e: React.PointerEvent<HTMLCanvasElement>) {
    const canvas = e.currentTarget
    const rect = canvas.getBoundingClientRect()
    return {
      x: (e.clientX - rect.left) * (canvas.width / rect.width),
      y: (e.clientY - rect.top) * (canvas.height / rect.height),
    }
  }

  function start(e: React.PointerEvent<HTMLCanvasElement>) {
    e.currentTarget.setPointerCapture(e.pointerId)
    last.current = position(e)
  }

  function move(e: React.PointerEvent<HTMLCanvasElement>) {
    if (!last.current) return
    const ctx = e.currentTarget.getContext('2d')
    if (!ctx) return
    const pos = position(e)
    ctx.strokeStyle = '#0369a1'
    ctx.lineWidth = 2.5
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    ctx.beginPath()
    ctx.moveTo(last.current.x, last.current.y)
    ctx.lineTo(pos.x, pos.y)
    ctx.stroke()
    last.current = pos
    drawn.current = true
    setHasStrokes(true)
  }

  function end() {
    if (last.current && drawn.current) onChange(canvasRef.current!.toDataURL('image/png'))
    last.current = null
  }

  function clear() {
    const canvas = canvasRef.current!
    canvas.getContext('2d')?.clearRect(0, 0, canvas.width, canvas.height)
    drawn.current = false
    setHasStrokes(false)
    onChange(null)
  }

  return (
    <div>
      <div className="relative rounded-xl border-2 border-dashed border-slate-200 dark:border-slate-600 bg-slate-50 dark:bg-slate-700/30 overflow-hidden select-none">
        <canvas
          ref={canvasRef}
          width={600}
          height={160}
          aria-label={label}
          className="w-full cursor-crosshair touch-none"
          onPointerDown={start}
          onPointerMove={move}
          onPointerUp={end}
          onPointerCancel={end}
        />
        {!hasStrokes && (
          <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
            <p className="text-xs text-slate-400 dark:text-slate-500 italic">{label}</p>
          </div>
        )}
      </div>
      {hasStrokes && (
        <button type="button" onClick={clear} className="mt-1 text-xs text-slate-500 dark:text-slate-400 hover:underline">
          Borrar firma
        </button>
      )}
    </div>
  )
}
