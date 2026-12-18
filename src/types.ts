export type Bindings = {
  ALLOWED_ORIGINS: string
  RESEND_API_KEY: string
  EMAIL_FROM: string
  EMAIL_TEST_TO: string
  DATABASE_URL: string
  /** Rate Limiting de Cloudflare (se declaran en wrangler.toml) */
  FORM_LIMIT_IP: RateLimit
  FORM_LIMIT_CLIENT: RateLimit
}
