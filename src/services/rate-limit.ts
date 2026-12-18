import type { Bindings } from '../types'

/**
 * Límite de envíos de formularios con el Rate Limiting de Cloudflare.
 *
 * Dos límites (valores en wrangler.toml, no aquí):
 *  - por visitante: clave `slug:ip`. Frena a un emisor abusivo.
 *  - por cliente: clave `slug`. Protege a cada cliente de una avalancha, venga de donde venga.
 *
 * Se comprueba primero el de visitante: si estuviera al revés, una IP abusiva
 * gastaría el presupuesto compartido del cliente y bloquearía a sus usuarios legítimos.
 *
 * Limitaciones de Cloudflare (documentadas): el contador es local a cada ubicación y
 * aproximado (eventualmente consistente); sirve para frenar abusos, no para contar con
 * exactitud. No se recomienda usar solo la IP como clave porque muchas personas
 * comparten una; por eso la clave de visitante incluye el cliente y el límite por IP
 * es solo una capa.
 */

export type RateLimitResult = { allowed: true } | { allowed: false; scope: 'ip' | 'client' }

type Limiters = Pick<Bindings, 'FORM_LIMIT_IP' | 'FORM_LIMIT_CLIENT'>

export function createFormRateLimiter(env: Limiters) {
  return {
    async check({ slug, ip }: { slug: string; ip?: string }): Promise<RateLimitResult> {
      try {
        // 1. Visitante. Sin IP conocida (no ocurre en Cloudflare) comparten un único cubo.
        const visitor = await env.FORM_LIMIT_IP.limit({ key: `${slug}:${ip || 'unknown'}` })
        if (!visitor.success) return { allowed: false, scope: 'ip' }

        // 2. Cliente.
        const client = await env.FORM_LIMIT_CLIENT.limit({ key: slug })
        if (!client.success) return { allowed: false, scope: 'client' }

        return { allowed: true }
      } catch (e) {
        // Si el limitador falla (o no está configurado), NO se bloquean los formularios
        // legítimos: se registra y se deja pasar. Turnstile sigue protegiendo.
        console.error('El limitador de envíos falló; se permite la petición', { slug, error: e })
        return { allowed: true }
      }
    },
  }
}
