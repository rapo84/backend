/**
 * Verificación de tokens de Cloudflare Turnstile (siteverify).
 * Cada cliente tiene su propio widget y su propia clave secreta (ver
 * docs/neon/README.md). El token llega desde la web en `cf-turnstile-response`.
 */

export const TURNSTILE_VERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify'
const MAX_TOKEN_LENGTH = 2048
const TIMEOUT_MS = 10_000

export type VerifyInput = {
  /** Clave secreta del widget del cliente */
  secret: string
  /** Token recibido de la web; null si no lo envió */
  token: string | null
  /** IP del visitante (opcional, mejora la verificación) */
  remoteIp?: string
}

export type VerifyResult = { success: true } | { success: false; errorCodes: string[] }

/**
 * Error de la capa de verificación; los endpoints lo traducen a una respuesta HTTP.
 * - PROVIDER: no se pudo contactar con Cloudflare (reintentar más tarde).
 * - CONFIG: la clave secreta del cliente no es válida (error nuestro, no del usuario).
 */
export class TurnstileError extends Error {
  constructor(
    message: string,
    public readonly code: 'PROVIDER' | 'CONFIG',
    options?: { cause?: unknown },
  ) {
    super(message, options)
    this.name = 'TurnstileError'
  }
}

type FetchFn = (input: string, init?: RequestInit) => Promise<Response>

export function createTurnstileService(fetchFn: FetchFn = (i, init) => fetch(i, init)) {
  return {
    async verify({ secret, token, remoteIp }: VerifyInput): Promise<VerifyResult> {
      // Sin token, o con uno imposible, no hace falta preguntar a Cloudflare.
      if (!token) return { success: false, errorCodes: ['missing-input-response'] }
      if (token.length > MAX_TOKEN_LENGTH)
        return { success: false, errorCodes: ['invalid-input-response'] }

      const body = new URLSearchParams({ secret, response: token })
      if (remoteIp) body.set('remoteip', remoteIp)

      let data: Record<string, unknown>
      try {
        const res = await fetchFn(TURNSTILE_VERIFY_URL, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body,
          signal: AbortSignal.timeout(TIMEOUT_MS),
        })
        if (!res.ok) throw new Error(`siteverify respondió ${res.status}`)
        data = (await res.json()) as Record<string, unknown>
      } catch (e) {
        console.error('Turnstile error:', e)
        throw new TurnstileError('No se pudo contactar con Turnstile', 'PROVIDER', { cause: e })
      }

      if (data.success === true) return { success: true }

      const errorCodes = Array.isArray(data['error-codes'])
        ? data['error-codes'].filter((c): c is string => typeof c === 'string')
        : []

      if (errorCodes.includes('invalid-input-secret') || errorCodes.includes('missing-input-secret'))
        throw new TurnstileError('La clave secreta de Turnstile del cliente no es válida', 'CONFIG', {
          cause: errorCodes,
        })

      return { success: false, errorCodes }
    },
  }
}
