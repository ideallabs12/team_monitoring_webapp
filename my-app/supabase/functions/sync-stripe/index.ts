import { serve } from "https://deno.land/std@0.168.0/http/server.ts"
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

const ZERO_DECIMAL_CURRENCIES = new Set([
  'BIF', 'CLP', 'DJF', 'GNF', 'JPY', 'KMF', 'KRW', 'MGA',
  'PYG', 'RWF', 'UGX', 'VND', 'VUV', 'XAF', 'XOF', 'XPF'
])

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

const ALL_COMPANY_ENVS = [
  { company: 'Wynidiaspro', envName: 'STRIPE_RESTRICTED_KEY_WYNIDIASPRO', fallbackEnv: 'STRIPE_RESTRICTED_KEY' },
  { company: 'Next', envName: 'STRIPE_RESTRICTED_KEY_NEXT', fallbackEnv: '' },
  { company: 'Voice', envName: 'STRIPE_RESTRICTED_KEY_VOICE', fallbackEnv: '' },
  { company: 'Signature', envName: 'STRIPE_RESTRICTED_KEY_SIGNATURE', fallbackEnv: '' },
]

function getConfiguredApiKeys(): {
  configured: Array<{ company: string; key: string; envUsed: string }>;
  missing: Array<{ company: string; envName: string }>;
} {
  const configured: Array<{ company: string; key: string; envUsed: string }> = []
  const missing: Array<{ company: string; envName: string }> = []

  for (const item of ALL_COMPANY_ENVS) {
    const primary = (Deno.env.get(item.envName) || '').trim()
    const fallback = item.fallbackEnv ? (Deno.env.get(item.fallbackEnv) || '').trim() : ''
    if (primary) {
      configured.push({ company: item.company, key: primary, envUsed: item.envName })
    } else if (fallback) {
      configured.push({ company: item.company, key: fallback, envUsed: item.fallbackEnv })
    } else {
      missing.push({ company: item.company, envName: item.envName })
    }
  }
  return { configured, missing }
}

function toMajorUnits(minorAmount: number | undefined, currency: string): number {
  const safeAmount = Number(minorAmount || 0)
  if (ZERO_DECIMAL_CURRENCIES.has(currency.toUpperCase())) return safeAmount
  return Number((safeAmount / 100).toFixed(2))
}

function deriveStatus(charge: any): string {
  if (charge.disputed) return 'disputed'
  const amount = Number(charge.amount || 0)
  const refunded = Number(charge.amount_refunded || 0)
  if (charge.refunded || (amount > 0 && refunded >= amount)) return 'refunded'
  if (refunded > 0) return 'partially_refunded'
  return charge.status || 'succeeded'
}

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders })
  }

  try {
    const { configured: allKeys, missing: missingKeys } = getConfiguredApiKeys()
    if (allKeys.length === 0) {
      return new Response(
        JSON.stringify({
          error: 'No Stripe restricted keys configured. Add STRIPE_RESTRICTED_KEY_WYNIDIASPRO, STRIPE_RESTRICTED_KEY_NEXT, STRIPE_RESTRICTED_KEY_VOICE, and STRIPE_RESTRICTED_KEY_SIGNATURE in Supabase Secrets.'
        }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    // Verify caller is an authenticated admin
    const authHeader = req.headers.get('Authorization')
    if (!authHeader) {
      return new Response(JSON.stringify({ error: 'Missing Authorization header' }), {
        status: 401,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      })
    }

    const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? ''
    const supabaseAnonKey = Deno.env.get('SUPABASE_ANON_KEY') ?? ''
    const supabaseServiceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''

    const userClient = createClient(supabaseUrl, supabaseAnonKey, {
      global: { headers: { Authorization: authHeader } },
    })
    const { data: { user }, error: userErr } = await userClient.auth.getUser()
    if (userErr || !user) {
      return new Response(JSON.stringify({ error: 'Unauthorized' }), {
        status: 401,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      })
    }

    const supabaseAdmin = createClient(supabaseUrl, supabaseServiceKey)
    const { data: profile } = await supabaseAdmin
      .from('profiles')
      .select('platform_role')
      .eq('id', user.id)
      .single()

    if (profile?.platform_role !== 'admin') {
      return new Response(JSON.stringify({ error: 'Admin access required' }), {
        status: 403,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      })
    }

    const body = await req.json().catch(() => ({}))

    let gteTimestamp: number
    let lteTimestamp: number | null = null
    let label = ''

    if (body.startDate) {
      const startIso = String(body.startDate).includes('T')
        ? String(body.startDate)
        : `${body.startDate}T00:00:00Z`
      gteTimestamp = Math.floor(new Date(startIso).getTime() / 1000)
      label = `from ${String(body.startDate)}`
      if (body.endDate) {
        const endIso = String(body.endDate).includes('T')
          ? String(body.endDate)
          : `${body.endDate}T23:59:59Z`
        lteTimestamp = Math.floor(new Date(endIso).getTime() / 1000)
        label += ` to ${String(body.endDate)}`
      }
    } else {
      const days = Math.min(Math.max(Number(body.days || 30), 1), 365)
      gteTimestamp = Math.floor((Date.now() - days * 86400 * 1000) / 1000)
      label = `last ${days} days`
    }

    const targetCompany = body.company ? String(body.company).toLowerCase() : null
    const keysToSync = targetCompany && targetCompany !== 'all'
      ? allKeys.filter((k) => k.company.toLowerCase() === targetCompany)
      : allKeys

    if (targetCompany && targetCompany !== 'all' && keysToSync.length === 0) {
      const missingMatch = missingKeys.find((m) => m.company.toLowerCase() === targetCompany)
      return new Response(
        JSON.stringify({
          error: `Secret ${missingMatch?.envName || `STRIPE_RESTRICTED_KEY_${targetCompany.toUpperCase()}`} is not set in Supabase Edge Functions Secrets. Currently configured: ${allKeys.map((k) => k.company).join(', ') || 'none'}.`
        }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    let totalSynced = 0
    const breakdown: Record<string, number> = {}
    const errors: Record<string, string> = {}

    for (const { company, key } of keysToSync) {
      let companySynced = 0
      let hasMore = true
      let startingAfter: string | null = null
      let pages = 0

      try {
        while (hasMore && pages < 10) {
          pages++
          const params = new URLSearchParams({
            limit: '100',
            'created[gte]': String(gteTimestamp),
          })
          if (lteTimestamp !== null) params.set('created[lte]', String(lteTimestamp))
          if (startingAfter) params.set('starting_after', startingAfter)

          const stripeRes = await fetch(`https://api.stripe.com/v1/charges?${params.toString()}`, {
            headers: { Authorization: `Bearer ${key}` },
          })

          if (!stripeRes.ok) {
            const errText = await stripeRes.text()
            throw new Error(`Stripe API error (${stripeRes.status}): ${errText}`)
          }

          const stripeData = await stripeRes.json()
          const charges = (stripeData.data || []).filter((c: any) => c.status === 'succeeded' || c.paid)

          if (charges.length > 0) {
            const rows = charges.map((obj: any) => {
              const currency = (obj.currency || 'usd').toUpperCase()
              return {
                stripe_charge_id: obj.id,
                stripe_payment_intent_id: typeof obj.payment_intent === 'string'
                  ? obj.payment_intent
                  : obj.payment_intent?.id ?? null,
                stripe_account_name: company,
                amount: toMajorUnits(obj.amount, currency),
                amount_refunded: toMajorUnits(obj.amount_refunded, currency),
                currency,
                status: deriveStatus(obj),
                customer_name: obj.billing_details?.name || obj.shipping?.name || null,
                customer_email: obj.billing_details?.email || obj.receipt_email || null,
                description: obj.description || obj.calculated_statement_descriptor || null,
                receipt_url: obj.receipt_url || null,
                paid_at: new Date((obj.created || Math.floor(Date.now() / 1000)) * 1000).toISOString(),
                livemode: Boolean(obj.livemode),
                raw_metadata: obj.metadata || {},
              }
            })

            const { error: upsertErr } = await supabaseAdmin
              .from('stripe_transactions')
              .upsert(rows, { onConflict: 'stripe_charge_id' })

            if (upsertErr) throw upsertErr
            companySynced += rows.length
          }

          hasMore = Boolean(stripeData.has_more)
          const allReturned = stripeData.data || []
          startingAfter = allReturned.length > 0 ? allReturned[allReturned.length - 1].id : null
          if (!startingAfter) hasMore = false
        }

        breakdown[company] = companySynced
        totalSynced += companySynced
      } catch (companyErr: any) {
        console.error(`sync-stripe failed for ${company}:`, companyErr)
        errors[company] = companyErr?.message || 'Sync failed'
      }
    }

    return new Response(
      JSON.stringify({
        success: Object.keys(errors).length === 0,
        syncedCount: totalSynced,
        breakdown,
        configuredCompanies: allKeys.map((k) => k.company),
        missingSecrets: missingKeys.length > 0 ? missingKeys.map((m) => m.envName) : undefined,
        errors: Object.keys(errors).length > 0 ? errors : undefined,
        range: label,
      }),
      { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    )
  } catch (err: any) {
    console.error('sync-stripe error:', err)
    return new Response(JSON.stringify({ error: err?.message || 'Sync failed' }), {
      status: 500,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    })
  }
})
