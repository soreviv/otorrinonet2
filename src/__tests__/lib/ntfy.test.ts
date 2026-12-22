import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { sendStaffPush } from '@/lib/ntfy'

describe('sendStaffPush', () => {
  const fetchMock = vi.fn()

  beforeEach(() => {
    fetchMock.mockReset().mockResolvedValue({ ok: true })
    vi.stubGlobal('fetch', fetchMock)
    process.env.NTFY_BASE_URL = 'https://ntfy.example.com/'
    process.env.NTFY_STAFF_TOPIC = 'staff'
    process.env.NTFY_STAFF_TOKEN = 'tk_test'
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    delete process.env.NTFY_BASE_URL
    delete process.env.NTFY_STAFF_TOPIC
    delete process.env.NTFY_STAFF_TOKEN
  })

  it('publica JSON en la raíz del servidor con el topic en el cuerpo', async () => {
    await sendStaffPush({ title: 'Hola', message: 'Mundo', tags: ['bell'] })

    expect(fetchMock).toHaveBeenCalledOnce()
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('https://ntfy.example.com')
    expect(init.headers.Authorization).toBe('Bearer tk_test')
    expect(JSON.parse(init.body)).toMatchObject({
      topic: 'staff', title: 'Hola', message: 'Mundo', priority: 3, tags: ['bell'],
    })
  })

  it('no hace nada si faltan variables de entorno', async () => {
    delete process.env.NTFY_STAFF_TOKEN
    await sendStaffPush({ title: 'x', message: 'y' })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('no lanza error si la red falla', async () => {
    fetchMock.mockRejectedValue(new Error('offline'))
    await expect(sendStaffPush({ title: 'x', message: 'y' })).resolves.toBeUndefined()
  })
})
