import { describe, it, expect } from 'vitest'
import { readBodyText } from './read-body'

const req = (body: BodyInit | null, headers: Record<string, string> = {}) =>
  new Request('http://localhost/x', { method: 'POST', body, headers })

describe('readBodyText', () => {
  it('devuelve el texto del cuerpo', async () => {
    expect(await readBodyText(req('hola ñandú'), 100)).toBe('hola ñandú')
  })

  it('devuelve cadena vacía si no hay cuerpo', async () => {
    expect(await readBodyText(new Request('http://localhost/x', { method: 'POST' }), 100)).toBe('')
  })

  it('acepta un cuerpo de exactamente el tope', async () => {
    expect(await readBodyText(req('a'.repeat(10)), 10)).toBe('a'.repeat(10))
  })

  it('devuelve null si el cuerpo supera el tope', async () => {
    expect(await readBodyText(req('a'.repeat(11)), 10)).toBeNull()
  })

  it('devuelve null si Content-Length ya declara más del tope', async () => {
    expect(await readBodyText(req('corto', { 'Content-Length': '999' }), 10)).toBeNull()
  })

  it('corta un cuerpo en streaming en cuanto supera el tope', async () => {
    let pulled = 0
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled++
        controller.enqueue(new TextEncoder().encode('a'.repeat(10)))
        if (pulled > 1000) controller.close()
      },
    })
    const r = new Request('http://localhost/x', {
      method: 'POST',
      body: stream,
      // @ts-expect-error duplex es necesario para cuerpos en streaming
      duplex: 'half',
    })
    expect(await readBodyText(r, 25)).toBeNull()
    expect(pulled).toBeLessThan(50)
  })
})
