export type Bindings = {
  /** Secreto: clave de API de Resend */
  RESEND_API_KEY: string
  /** Secreto: cadena de conexión de Neon (en local, la de la rama `dev`) */
  DATABASE_URL: string
  /** Rate Limiting de Cloudflare (se declaran en wrangler.toml) */
  FORM_LIMIT_IP: RateLimit
  FORM_LIMIT_CLIENT: RateLimit
}
