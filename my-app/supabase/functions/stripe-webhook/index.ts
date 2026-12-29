import { serve } from "https://deno.land/std@0.168.0/http/server.ts"
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

const ZERO_DECIMAL_CURRENCIES = new Set([
  'BIF', 'CLP', 'DJF', 'GNF', 'JPY', 'KMF', 'KRW', 'MGA',
  'PYG', 'RWF', 'UGX', 'VND', 'VUV', 'XAF', 'XOF', 'XPF'
])

function getConfiguredWebhookSecrets(): Array<{ company: string; secret: string }> {
  const candidates = [
    { company: 'Wynidiaspro', secret: Deno.env.get('STRIPE_WEBHOOK_SECRET_WYNIDIASPRO') || Deno.env.get('STRIPE_WEBHOOK_SECRET') || '' },
    { company: 'Next', secret: Deno.env.get('STRIPE_WEBHOOK_SECRET_NEXT') || '' },
    { company: 'Voice', secret: Deno.env.get('STRIPE_WEBHOOK_SECRET_VOICE') || '' },
    { company: 'Signature', secret: Deno.env.get('STRIPE_WEBHOOK_SECRET_SIGNATURE') || '' },
  ]
  return candidates.filter((c) => c.secret.trim().length > 0)
}

function toMajorUnits(minorAmount: number | undefined, currency: string): number {
  const safeAmount = Number(minorAmount || 0)
  if (ZERO_DECIMAL_CURRENCIES.has(currency.toUpperCase())) {
    return safeAmount
  }
  return Number((safeAmount / 100).toFixed(2))
}

function timingSafeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  }
  return diff === 0
}

async function verifyStripeSignature(
  rawBody: string,
  signatureHeader: string | null,
  secret: string
): Promise<boolean> {
  if (!signatureHeader || !secret) return false

  const parts = signatureHeader.split(',').reduce<Record<string, string[]>>((acc, part) => {
    const [k, v] = part.split('=')
    if (k && v) {
      if (!acc[k]) acc[k] = []
      acc[k].push(v)
    }
    return acc
  }, {})

  const timestamp = parts['t']?.[0]
  const signatures = parts['v1'] || []
  if (!timestamp || signatures.length === 0) return false

  const nowSec = Math.floor(Date.now() / 1000)
  if (Math.abs(nowSec - Number(timestamp)) > 300) {
    console.error('Stripe webhook timestamp outside tolerance window')
    return false
  }

  const signedPayload = `${timestamp}.${rawBody}`
  const encoder = new TextEncoder()
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  )
  const mac = await crypto.subtle.sign('HMAC', key, encoder.encode(signedPayload))
  const expectedHex = Array.from(new Uint8Array(mac))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')

  return signatures.some((sig) => timingSafeEqualHex(sig, expectedHex))
}

function deriveStatus(charge: any, isDispute = false): string {
  if (isDispute || charge.disputed) return 'disputed'
  const amount = Number(charge.amount || 0)
  const refunded = Number(charge.amount_refunded || 0)
  if (charge.refunded || (amount > 0 && refunded >= amount)) return 'refunded'
  if (refunded > 0) return 'partially_refunded'
  return charge.status || 'succeeded'
}

serve(async (req) => {
  if (req.method === 'GET') {
    const configured = getConfiguredWebhookSecrets().map((c) => c.company)
    return new Response(JSON.stringify({ status: 'stripe-webhook ready', companies: configured }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })
  }

  if (req.method !== 'POST') {
    return new Response('Method Not Allowed', { status: 405 })
  }

  const configuredSecrets = getConfiguredWebhookSecrets()
  if (configuredSecrets.length === 0) {
    console.error('No STRIPE_WEBHOOK_SECRET_* configured in Supabase Secrets')
    return new Response(
      JSON.stringify({ error: 'No webhook secrets configured on server' }),
      { status: 500, headers: { 'Content-Type': 'application/json' } }
    )
  }

  try {
    const rawBody = await req.text()
    const signatureHeader = req.headers.get('stripe-signature')

    // Match the signature against Next, Voice, or Signature secrets
    let matchedCompany: string | null = null
    for (const entry of configuredSecrets) {
      const ok = await verifyStripeSignature(rawBody, signatureHeader, entry.secret)
      if (ok) {
        matchedCompany = entry.company
        break
      }
    }

    if (!matchedCompany) {
      console.error('Invalid Stripe-Signature header (matched none of the configured company secrets)')
      return new Response(JSON.stringify({ error: 'Invalid Stripe signature' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      })
    }

    const event = JSON.parse(rawBody)
    const eventType: string = event.type || ''
    const obj = event.data?.object

    if (!obj) {
      return new Response(JSON.stringify({ received: true, ignored: 'No event object' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    }

    const supabaseAdmin = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
    )

    if (eventType === 'charge.dispute.created') {
      const chargeId = typeof obj.charge === 'string' ? obj.charge : obj.charge?.id
      if (chargeId) {
        await supabaseAdmin
          .from('stripe_transactions')
          .update({ status: 'disputed' })
          .eq('stripe_charge_id', chargeId)
      }
      return new Response(JSON.stringify({ received: true, eventType, company: matchedCompany }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    }

    if (
      eventType === 'charge.succeeded' ||
      eventType === 'charge.refunded' ||
      eventType === 'charge.updated'
    ) {
      if (obj.status !== 'succeeded' && !obj.paid) {
        return new Response(JSON.stringify({ received: true, ignored: `status=${obj.status}` }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }

      const currency = (obj.currency || 'usd').toUpperCase()
      const amount = toMajorUnits(obj.amount, currency)
      const amountRefunded = toMajorUnits(obj.amount_refunded, currency)
      const status = deriveStatus(obj)
      const paidAt = new Date((obj.created || Math.floor(Date.now() / 1000)) * 1000).toISOString()

      const record = {
        stripe_charge_id: obj.id,
        stripe_payment_intent_id: typeof obj.payment_intent === 'string'
          ? obj.payment_intent
          : obj.payment_intent?.id ?? null,
        stripe_account_name: matchedCompany,
        amount,
        amount_refunded: amountRefunded,
        currency,
        status,
        customer_name: obj.billing_details?.name || obj.shipping?.name || null,
        customer_email: obj.billing_details?.email || obj.receipt_email || null,
        description: obj.description || obj.calculated_statement_descriptor || null,
        receipt_url: obj.receipt_url || null,
        paid_at: paidAt,
        livemode: Boolean(event.livemode),
        raw_metadata: obj.metadata || {},
      }

      const { data: upserted, error } = await supabaseAdmin
        .from('stripe_transactions')
        .upsert(record, { onConflict: 'stripe_charge_id' })
        .select('id, monthly_revenue_id, net_amount')
        .single()

      if (error) {
        console.error('Supabase upsert error:', error)
        return new Response(JSON.stringify({ error: error.message }), {
          status: 500,
          headers: { 'Content-Type': 'application/json' },
        })
      }

      if (upserted?.monthly_revenue_id && eventType === 'charge.refunded') {
        await supabaseAdmin
          .from('monthly_revenues')
          .update({ amount: Number(upserted.net_amount ?? (amount - amountRefunded)) })
          .eq('id', upserted.monthly_revenue_id)
      }

      return new Response(
        JSON.stringify({ received: true, eventType, company: matchedCompany, chargeId: obj.id }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    }

    return new Response(JSON.stringify({ received: true, ignored: eventType, company: matchedCompany }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })
  } catch (err: any) {
    console.error('Stripe webhook processing error:', err)
    return new Response(JSON.stringify({ error: err?.message || 'Unknown error' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    })
  }
})
