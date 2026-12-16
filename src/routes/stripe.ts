import { Hono } from 'hono'
import Stripe from 'stripe'
import type { Bindings } from '../types'

export const stripeRoutes = new Hono<{ Bindings: Bindings }>()

// Cliente de Stripe compatible con Workers (usa fetch en vez de http de Node)
const getStripe = (key: string) =>
  new Stripe(key, { httpClient: Stripe.createFetchHttpClient() })

// Crea una sesión de pago. Body esperado:
// { "priceId": "price_xxx", "successUrl": "https://...", "cancelUrl": "https://..." }
stripeRoutes.post('/checkout', async (c) => {
  const { priceId, successUrl, cancelUrl } = await c.req.json<{
    priceId: string
    successUrl: string
    cancelUrl: string
  }>()

  if (!priceId || !successUrl || !cancelUrl) {
    return c.json({ error: 'Faltan priceId, successUrl o cancelUrl' }, 400)
  }

  const stripe = getStripe(c.env.STRIPE_SECRET_KEY)
  const session = await stripe.checkout.sessions.create({
    mode: 'payment',
    line_items: [{ price: priceId, quantity: 1 }],
    success_url: successUrl,
    cancel_url: cancelUrl,
  })

  return c.json({ url: session.url })
})

// Webhook: Stripe avisa aquí cuando ocurre algo (pago completado, etc.)
stripeRoutes.post('/webhook', async (c) => {
  const signature = c.req.header('stripe-signature')
  if (!signature) return c.json({ error: 'Falta la firma' }, 400)

  const stripe = getStripe(c.env.STRIPE_SECRET_KEY)
  // Hay que leer el cuerpo como texto, tal cual lo envía Stripe
  const body = await c.req.text()

  let event: Stripe.Event
  try {
    // En Workers hay que usar la versión async con Web Crypto
    event = await stripe.webhooks.constructEventAsync(
      body,
      signature,
      c.env.STRIPE_WEBHOOK_SECRET,
      undefined,
      Stripe.createSubtleCryptoProvider(),
    )
  } catch {
    return c.json({ error: 'Firma inválida' }, 400)
  }

  switch (event.type) {
    case 'checkout.session.completed': {
      const session = event.data.object as Stripe.Checkout.Session
      console.log('Pago completado:', session.id)
      // Aquí podrías guardar el pedido en Supabase
      break
    }
    default:
      console.log('Evento ignorado:', event.type)
  }

  return c.json({ received: true })
})
