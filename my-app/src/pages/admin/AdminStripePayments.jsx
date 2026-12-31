import { useEffect, useState, useMemo, useRef } from 'react'
import { supabase } from '../../supabaseClient'
import {
  BarChart, Bar, XAxis, YAxis, Tooltip as RechartsTooltip,
  ResponsiveContainer, CartesianGrid
} from 'recharts'
import {
  ShieldCheck, ExternalLink, RefreshCw, CheckCircle2, AlertTriangle,
  Copy, Check, CreditCard, Search, Download, X, DollarSign,
  TrendingUp, Receipt, Link2, RotateCcw, ChevronRight, Layers, ArrowLeft
} from 'lucide-react'
import './AdminStripePayments.css'

const WEBHOOK_URL = 'https://pzalalbpxlwtcnmkaegb.supabase.co/functions/v1/stripe-webhook'

const COMPANY_CONFIG = [
  { key: 'Wynidiaspro', label: 'Wynidiaspro', color: '#ea580c', badgeCls: 'sp-company-wynidiaspro' },
  { key: 'Next', label: 'Next', color: '#0071e3', badgeCls: 'sp-company-next' },
  { key: 'Voice', label: 'Voice', color: '#7c3aed', badgeCls: 'sp-company-voice' },
  { key: 'Signature', label: 'Signature', color: '#059669', badgeCls: 'sp-company-signature' },
]

const COMPANY_MAP = Object.fromEntries(COMPANY_CONFIG.map((c) => [c.key.toLowerCase(), c]))

function getCompanyMeta(name) {
  return COMPANY_MAP[(name || 'Wynidiaspro').toLowerCase()] || {
    key: name || 'Wynidiaspro',
    label: name || 'Wynidiaspro',
    color: '#475569',
    badgeCls: 'sp-company-default',
  }
}

function formatMoney(amount, currency = 'USD') {
  const num = Number(amount || 0)
  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: currency.toUpperCase(),
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(num)
  } catch {
    return `$${num.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
  }
}

function formatShortMoney(n) {
  if (n >= 1000) return `$${(n / 1000).toFixed(1)}k`
  return `$${Math.round(n)}`
}

function formatDateParts(iso) {
  if (!iso) return { main: '—', rel: '' }
  const d = new Date(iso)
  const main =
    d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) +
    ' · ' +
    d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })

  const diffSec = Math.floor((Date.now() - d.getTime()) / 1000)
  let rel = ''
  if (diffSec < 60) rel = 'Just now'
  else if (diffSec < 3600) rel = `${Math.floor(diffSec / 60)}m ago`
  else if (diffSec < 86400) rel = `${Math.floor(diffSec / 3600)}h ago`
  else if (diffSec < 86400 * 30) rel = `${Math.floor(diffSec / 86400)}d ago`
  else rel = `${Math.floor(diffSec / (86400 * 30))}mo ago`

  return { main, rel }
}

function getInitials(name, email) {
  const source = (name || email || 'S').trim()
  const parts = source.split(/\s+/)
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase()
  return source.slice(0, 2).toUpperCase()
}

function getStatusMeta(status) {
  switch (status) {
    case 'refunded':
      return { label: 'Refunded', cls: 'sp-status-refunded' }
    case 'partially_refunded':
      return { label: 'Partial Refund', cls: 'sp-status-partial' }
    case 'disputed':
      return { label: 'Disputed', cls: 'sp-status-disputed' }
    default:
      return { label: 'Succeeded', cls: 'sp-status-succeeded' }
  }
}

function RevenueTooltip({ active, payload, label }) {
  if (!active || !payload?.length) return null
  const total = payload.reduce((s, p) => s + Number(p.value || 0), 0)
  return (
    <div
      style={{
        background: 'var(--apple-card-bg)',
        border: '1px solid var(--apple-border-strong, rgba(0,0,0,0.12))',
        borderRadius: '12px',
        padding: '10px 14px',
        fontSize: '0.78rem',
        boxShadow: '0 8px 24px rgba(0,0,0,0.12)',
      }}
    >
      <div style={{ fontWeight: 700, color: 'var(--apple-text-primary)', marginBottom: '6px' }}>{label}</div>
      {payload
        .filter((p) => Number(p.value || 0) > 0)
        .map((p) => (
          <div key={p.dataKey} style={{ display: 'flex', justifyContent: 'space-between', gap: '16px', marginBottom: '2px' }}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', color: 'var(--apple-text-secondary)' }}>
              <span style={{ width: '8px', height: '8px', borderRadius: '50%', background: p.color }} />
              {p.name}
            </span>
            <span style={{ fontWeight: 700, color: 'var(--apple-text-primary)', fontVariantNumeric: 'tabular-nums' }}>
              {formatMoney(p.value, 'USD')}
            </span>
          </div>
        ))}
      {payload.length > 1 && (
        <div
          style={{
            marginTop: '6px',
            paddingTop: '6px',
            borderTop: '1px solid var(--apple-border)',
            display: 'flex',
            justifyContent: 'space-between',
            fontWeight: 700,
            color: 'var(--apple-text-primary)',
          }}
        >
          <span>Total</span>
          <span>{formatMoney(total, 'USD')}</span>
        </div>
      )}
    </div>
  )
}

export default function AdminStripePayments() {
  const [transactions, setTransactions] = useState([])
  const [loading, setLoading] = useState(true)
  const [tableMissing, setTableMissing] = useState(false)
  const [activeDashboard, setActiveDashboard] = useState('united') // 'united' | 'Next' | 'Voice' | 'Signature' | 'Wynidiaspro'
  const [statusFilter, setStatusFilter] = useState('all')
  const [modeFilter, setModeFilter] = useState('all')
  const [searchQuery, setSearchQuery] = useState('')
  const [syncing, setSyncing] = useState(false)
  const [statusBanner, setStatusBanner] = useState(null)
  const [copiedId, setCopiedId] = useState(null)
  const [selectedTx, setSelectedTx] = useState(null)
  const [claimsByTxId, setClaimsByTxId] = useState({})
  const [unclaimingId, setUnclaimingId] = useState(null)
  const [newlyArrivedIds, setNewlyArrivedIds] = useState(() => new Set())
  const knownIdsRef = useRef(new Set())

  async function fetchTransactions(highlightNew = false) {
    try {
      const [txRes, claimsRes] = await Promise.all([
        supabase
          .from('stripe_transactions')
          .select('*')
          .order('paid_at', { ascending: false })
          .limit(500),
        supabase
          .from('monthly_revenues')
          .select('id, stripe_transaction_id, user_id, team_id, amount, revenue_month, week_number, source, created_at, profiles:user_id(first_name, last_name, email), teams(name)')
          .not('stripe_transaction_id', 'is', null)
          .limit(500)
      ])

      const { data, error } = txRes
      if (error) {
        if (error.code === '42P01' || error.message?.includes('does not exist') || error.code === 'PGRST205') {
          setTableMissing(true)
          setTransactions([])
          return
        }
        throw error
      }

      if (!claimsRes.error && Array.isArray(claimsRes.data)) {
        const map = {}
        claimsRes.data.forEach((c) => {
          if (c.stripe_transaction_id) {
            const fullName = [c.profiles?.first_name, c.profiles?.last_name].filter(Boolean).join(' ').trim()
            if (!map[c.stripe_transaction_id]) map[c.stripe_transaction_id] = []
            map[c.stripe_transaction_id].push({
              revenueId: c.id,
              userId: c.user_id,
              amount: Number(c.amount || 0),
              claimedByName: fullName || c.profiles?.email || 'Team Member',
              teamName: c.teams?.name || '—',
              revenueMonth: c.revenue_month,
              weekNumber: c.week_number,
              source: c.source,
              claimedAt: c.created_at
            })
          }
        })
        Object.values(map).forEach((arr) => {
          arr.sort((a, b) => new Date(a.claimedAt || 0) - new Date(b.claimedAt || 0))
        })
        setClaimsByTxId(map)
      }

      const rows = data || []
      if (highlightNew && knownIdsRef.current.size > 0) {
        const freshIds = rows.filter((r) => !knownIdsRef.current.has(r.id)).map((r) => r.id)
        if (freshIds.length > 0) {
          setNewlyArrivedIds(new Set(freshIds))
          setTimeout(() => setNewlyArrivedIds(new Set()), 2600)
        }
      }
      knownIdsRef.current = new Set(rows.map((r) => r.id))

      setTableMissing(false)
      setTransactions(rows)
      setSelectedTx((prev) => (prev ? rows.find((r) => r.id === prev.id) || prev : null))
    } catch (err) {
      console.error('Error loading stripe_transactions:', err)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    fetchTransactions(false)

    const channel = supabase
      .channel('admin-stripe-payments-realtime')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'stripe_transactions' },
        () => {
          fetchTransactions(true)
        }
      )
      .subscribe()

    return () => {
      supabase.removeChannel(channel)
    }
  }, [])

  async function handleAdminUnclaim(tx, singleClaim = null) {
    const txClaims = claimsByTxId[tx.id] || []
    if (txClaims.length === 0 || unclaimingId) return

    const confirmText = singleClaim
      ? `Unclaim ${singleClaim.claimedByName}'s ${formatMoney(singleClaim.amount, tx.currency)} share of this ${formatMoney(tx.amount, tx.currency)} payment?\n\nOnly ${singleClaim.claimedByName}'s revenue entry will be removed, freeing ${formatMoney(singleClaim.amount, tx.currency)} to be claimed again.`
      : `Unclaim ALL ${txClaims.length > 1 ? `${txClaims.length} shares` : ''} (${formatMoney(txClaims.reduce((s, c) => s + c.amount, 0), tx.currency)}) on this payment?\n\nThis will delete the linked Stripe Verified revenue ${txClaims.length > 1 ? 'entries' : 'entry'} so the rightful user(s) can claim it.`

    if (!window.confirm(confirmText)) {
      return
    }

    const busyKey = singleClaim ? singleClaim.revenueId : tx.id
    setUnclaimingId(busyKey)
    try {
      const rpcParams = { p_transaction_id: tx.id }
      if (singleClaim) rpcParams.p_revenue_id = singleClaim.revenueId

      const { error } = await supabase.rpc('admin_unclaim_stripe_payment', rpcParams)
      if (error) throw error
      setStatusBanner({
        type: 'success',
        message: singleClaim
          ? `Unclaimed ${singleClaim.claimedByName}'s ${formatMoney(singleClaim.amount, tx.currency)} share. That balance is now available to claim.`
          : `Unclaimed payment (${txClaims.map((c) => c.claimedByName).join(', ')}). It is now available to be claimed again.`
      })
      await fetchTransactions(false)
    } catch (err) {
      console.error('Error unclaiming payment:', err)
      setStatusBanner({
        type: 'error',
        message: err.message || 'Failed to unclaim payment.'
      })
    } finally {
      setUnclaimingId(null)
    }
  }

  const modeFilteredAll = useMemo(() => {
    return transactions.filter((t) => {
      if (modeFilter === 'live' && !t.livemode) return false
      if (modeFilter === 'test' && t.livemode) return false
      return true
    })
  }, [transactions, modeFilter])

  // Per-company breakdown for the United Dashboard & Switcher tabs
  const companySummaries = useMemo(() => {
    const map = {}
    COMPANY_CONFIG.forEach((c) => {
      map[c.key] = { ...c, net: 0, gross: 0, refunded: 0, count: 0, succeeded: 0, disputed: 0 }
    })

    modeFilteredAll.forEach((t) => {
      const meta = getCompanyMeta(t.stripe_account_name)
      if (!map[meta.key]) {
        map[meta.key] = { ...meta, net: 0, gross: 0, refunded: 0, count: 0, succeeded: 0, disputed: 0 }
      }
      const entry = map[meta.key]
      const amt = Number(t.amount || 0)
      const ref = Number(t.amount_refunded || 0)
      const net = Number(t.net_amount ?? amt - ref)

      entry.count++
      entry.gross += amt
      entry.refunded += ref
      if (t.status !== 'disputed') entry.net += net
      if (t.status === 'succeeded') entry.succeeded++
      if (t.status === 'disputed') entry.disputed++
    })

    const list = COMPANY_CONFIG.map((c) => map[c.key])
    const totalNet = list.reduce((s, c) => s + c.net, 0)
    return list.map((c) => ({
      ...c,
      avg: c.count > 0 ? c.gross / c.count : 0,
      sharePct: totalNet > 0 ? (c.net / totalNet) * 100 : 0,
    }))
  }, [modeFilteredAll])

  // Transactions scoped to the currently active dashboard (United vs single company)
  const dashboardTransactions = useMemo(() => {
    if (activeDashboard === 'united') return modeFilteredAll
    return modeFilteredAll.filter(
      (t) => (t.stripe_account_name || 'Wynidiaspro').toLowerCase() === activeDashboard.toLowerCase()
    )
  }, [modeFilteredAll, activeDashboard])

  const stats = useMemo(() => {
    const grossTotal = dashboardTransactions.reduce((s, t) => s + Number(t.amount || 0), 0)
    const refundedTotal = dashboardTransactions.reduce((s, t) => s + Number(t.amount_refunded || 0), 0)
    const netTotal = dashboardTransactions
      .filter((t) => t.status !== 'disputed')
      .reduce((s, t) => s + Number(t.net_amount ?? (Number(t.amount) - Number(t.amount_refunded || 0))), 0)

    const succeededCount = dashboardTransactions.filter((t) => t.status === 'succeeded').length
    const refundedCount = dashboardTransactions.filter(
      (t) => t.status === 'refunded' || t.status === 'partially_refunded'
    ).length
    const disputedCount = dashboardTransactions.filter((t) => t.status === 'disputed').length
    const avgTicket = dashboardTransactions.length > 0 ? grossTotal / dashboardTransactions.length : 0

    return {
      totalCount: dashboardTransactions.length,
      succeededCount,
      refundedCount,
      disputedCount,
      grossTotal,
      refundedTotal,
      netTotal,
      avgTicket,
    }
  }, [dashboardTransactions])

  // Daily chart data (grouped by day for the active dashboard)
  const dailyChartData = useMemo(() => {
    const dayMap = new Map()
    dashboardTransactions.forEach((t) => {
      if (t.status === 'disputed') return
      const d = new Date(t.paid_at)
      const key = d.toISOString().slice(0, 10)
      const label = d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
      if (!dayMap.has(key)) {
        dayMap.set(key, {
          key,
          label,
          Next: 0,
          Voice: 0,
          Signature: 0,
          Wynidiaspro: 0,
        })
      }
      const row = dayMap.get(key)
      const meta = getCompanyMeta(t.stripe_account_name)
      const net = Number(t.net_amount ?? (Number(t.amount) - Number(t.amount_refunded || 0)))
      if (row[meta.key] !== undefined) {
        row[meta.key] = Number((row[meta.key] + net).toFixed(2))
      }
    })
    return Array.from(dayMap.values()).sort((a, b) => a.key.localeCompare(b.key))
  }, [dashboardTransactions])

  const filteredTransactions = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    return dashboardTransactions.filter((tx) => {
      if (statusFilter === 'succeeded' && tx.status !== 'succeeded') return false
      if (statusFilter === 'refunded' && tx.status !== 'refunded' && tx.status !== 'partially_refunded') return false
      if (statusFilter === 'disputed' && tx.status !== 'disputed') return false

      if (!q) return true
      return (
        (tx.customer_name || '').toLowerCase().includes(q) ||
        (tx.customer_email || '').toLowerCase().includes(q) ||
        (tx.description || '').toLowerCase().includes(q) ||
        (tx.stripe_charge_id || '').toLowerCase().includes(q) ||
        (tx.stripe_payment_intent_id || '').toLowerCase().includes(q) ||
        (tx.stripe_account_name || '').toLowerCase().includes(q)
      )
    })
  }, [dashboardTransactions, statusFilter, searchQuery])

  const handleCopy = async (text, key, e) => {
    if (e) e.stopPropagation()
    try {
      await navigator.clipboard.writeText(text)
      setCopiedId(key)
      setTimeout(() => setCopiedId(null), 1800)
    } catch {
      // ignore clipboard errors
    }
  }

  const currentMonthStart = useMemo(() => {
    const now = new Date()
    const y = now.getFullYear()
    const m = String(now.getMonth() + 1).padStart(2, '0')
    return `${y}-${m}-01`
  }, [])

  const currentMonthLabel = useMemo(() => {
    return new Date().toLocaleDateString('en-US', { month: 'short', year: 'numeric' })
  }, [])

  async function handleSyncPast() {
    setSyncing(true)
    setStatusBanner(null)
    try {
      const payload = {
        startDate: currentMonthStart,
        ...(activeDashboard !== 'united' ? { company: activeDashboard } : {}),
      }
      const { data, error } = await supabase.functions.invoke('sync-stripe', { body: payload })
      if (error) {
        let detailedMsg = error.message || 'Failed to invoke sync-stripe function'
        try {
          if (error.context && typeof error.context.json === 'function') {
            const errBody = await error.context.json()
            if (errBody?.error) detailedMsg = errBody.error
          }
        } catch {
          // fallback
        }
        throw new Error(detailedMsg)
      }
      if (data?.error) {
        setStatusBanner({ type: 'info', text: data.error })
      } else {
        const breakdownStr = data?.breakdown
          ? Object.entries(data.breakdown).map(([k, v]) => `${k}: ${v}`).join(' · ')
          : ''
        const missingStr = data?.missingSecrets?.length
          ? ` | Missing secrets: ${data.missingSecrets.join(', ')}`
          : ''
        const errStr = data?.errors
          ? ` | Errors: ${Object.entries(data.errors).map(([k, v]) => `${k} (${v})`).join(', ')}`
          : ''
        setStatusBanner({
          type: data?.errors ? 'error' : data?.missingSecrets?.length ? 'info' : 'success',
          text: `Synced ${data?.syncedCount ?? 0} verified payment(s) for ${currentMonthLabel}${breakdownStr ? ` (${breakdownStr})` : ''}${missingStr}${errStr}`,
        })
        await fetchTransactions(true)
      }
    } catch (err) {
      setStatusBanner({
        type: 'error',
        text: err.message || 'Sync failed. Make sure your Stripe restricted keys are set in Supabase Secrets.',
      })
    } finally {
      setSyncing(false)
    }
  }

  function handleExportCsv() {
    if (filteredTransactions.length === 0) return
    const headers = [
      'Paid At',
      'Company',
      'Charge ID',
      'PaymentIntent ID',
      'Status',
      'Mode',
      'Amount',
      'Refunded',
      'Net Amount',
      'Currency',
      'Customer Name',
      'Customer Email',
      'Description',
      'Receipt URL',
    ]
    const escape = (val) => `"${String(val ?? '').replace(/"/g, '""')}"`
    const lines = [
      headers.join(','),
      ...filteredTransactions.map((t) =>
        [
          t.paid_at,
          t.stripe_account_name || 'Next',
          t.stripe_charge_id,
          t.stripe_payment_intent_id,
          t.status,
          t.livemode ? 'live' : 'test',
          t.amount,
          t.amount_refunded,
          t.net_amount,
          t.currency,
          t.customer_name,
          t.customer_email,
          t.description,
          t.receipt_url,
        ]
          .map(escape)
          .join(',')
      ),
    ]
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    const slug = activeDashboard === 'united' ? 'all-companies' : activeDashboard.toLowerCase()
    a.download = `stripe-${slug}-${new Date().toISOString().slice(0, 10)}.csv`
    a.click()
    URL.revokeObjectURL(url)
  }

  const hasTestRows = useMemo(() => transactions.some((t) => !t.livemode), [transactions])
  const hasLiveRows = useMemo(() => transactions.some((t) => t.livemode), [transactions])
  const activeCompanyMeta = activeDashboard !== 'united' ? getCompanyMeta(activeDashboard) : null

  return (
    <div className="sp-page">
      {/* ── Top Header ── */}
      <div className="sp-header">
        <div>
          <div className="sp-title-row">
            <h1 className="sp-title">
              {activeDashboard === 'united' ? 'Stripe Payments' : `${activeDashboard} Dashboard`}
            </h1>
            <span className="sp-live-pill">
              <span className="sp-live-dot" />
              Webhook Live
            </span>
          </div>
          <p className="sp-subtitle">
            {activeDashboard === 'united'
              ? 'United real-time revenue view across Next, Voice, Signature, and Wynidiaspro.'
              : `Dedicated real-time Stripe payment dashboard for ${activeDashboard}.`}
          </p>
        </div>

        <div className="sp-header-actions">
          <button
            className="sp-btn"
            onClick={(e) => handleCopy(WEBHOOK_URL, 'webhook', e)}
            title={WEBHOOK_URL}
          >
            {copiedId === 'webhook' ? <Check size={14} color="#10b981" /> : <Link2 size={14} />}
            {copiedId === 'webhook' ? 'Webhook URL Copied' : 'Webhook URL'}
          </button>

          <button
            className="sp-btn"
            onClick={handleExportCsv}
            disabled={filteredTransactions.length === 0}
          >
            <Download size={14} />
            Export CSV
          </button>

          <button
            className="sp-btn sp-btn-primary"
            onClick={handleSyncPast}
            disabled={syncing || tableMissing}
            title="Sync verified Stripe payments for the current month"
          >
            <RefreshCw size={14} className={syncing ? 'sp-spin' : ''} />
            {syncing
              ? 'Syncing...'
              : activeDashboard === 'united'
                ? `Sync All (${currentMonthLabel})`
                : `Sync ${activeDashboard}`}
          </button>
        </div>
      </div>

      {/* ── Dashboard Switcher (United + 4 Separate Company Dashboards) ── */}
      <div className="sp-dash-switcher">
        <button
          className={`sp-dash-tab ${activeDashboard === 'united' ? 'active' : ''}`}
          onClick={() => setActiveDashboard('united')}
        >
          <Layers size={15} color="#635bff" />
          <span>United Overview</span>
          <span className="sp-dash-tab-count">{modeFilteredAll.length}</span>
        </button>

        {companySummaries.map((c) => (
          <button
            key={c.key}
            className={`sp-dash-tab ${activeDashboard === c.key ? 'active' : ''}`}
            onClick={() => setActiveDashboard(c.key)}
          >
            <span className="sp-dash-dot" style={{ background: c.color }} />
            <span>{c.label}</span>
            <span className="sp-dash-tab-count">{c.count}</span>
          </button>
        ))}
      </div>

      {/* ── UNITED DASHBOARD VIEW ── */}
      {activeDashboard === 'united' ? (
        <>
          {/* Grand Total Hero + Share Bar */}
          <div className="sp-united-hero">
            <div className="sp-united-top">
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '6px' }}>
                  <ShieldCheck size={16} color="#10b981" />
                  <span style={{ fontSize: '0.76rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.06em', color: 'var(--apple-text-secondary)' }}>
                    United Net Verified Revenue (All 4 Companies)
                  </span>
                </div>
                <div className="sp-united-total">{formatMoney(stats.netTotal, 'USD')}</div>
              </div>

              <div className="sp-united-metrics">
                <div>
                  <div className="sp-united-metric-label">Total Payments</div>
                  <div className="sp-united-metric-val">{stats.totalCount.toLocaleString()}</div>
                </div>
                <div>
                  <div className="sp-united-metric-label">Avg Ticket</div>
                  <div className="sp-united-metric-val">{formatMoney(stats.avgTicket, 'USD')}</div>
                </div>
                <div>
                  <div className="sp-united-metric-label">Refunded</div>
                  <div className="sp-united-metric-val" style={{ color: stats.refundedTotal > 0 ? '#d97706' : undefined }}>
                    {formatMoney(stats.refundedTotal, 'USD')}
                  </div>
                </div>
                <div>
                  <div className="sp-united-metric-label">Disputes</div>
                  <div className="sp-united-metric-val" style={{ color: stats.disputedCount > 0 ? '#dc2626' : undefined }}>
                    {stats.disputedCount}
                  </div>
                </div>
              </div>
            </div>

            <div>
              <div className="sp-share-bar">
                {companySummaries.map((c) =>
                  c.sharePct > 0 ? (
                    <div
                      key={c.key}
                      className="sp-share-seg"
                      style={{ width: `${c.sharePct}%`, background: c.color }}
                      title={`${c.label}: ${formatMoney(c.net, 'USD')} (${c.sharePct.toFixed(1)}%)`}
                    />
                  ) : null
                )}
              </div>
              <div className="sp-share-legend">
                {companySummaries.map((c) => (
                  <span key={c.key} className="sp-share-legend-item">
                    <span className="sp-dash-dot" style={{ background: c.color }} />
                    <strong style={{ color: 'var(--apple-text-primary)' }}>{c.label}</strong>
                    <span>{c.sharePct.toFixed(1)}%</span>
                  </span>
                ))}
              </div>
            </div>
          </div>

          {/* 4 Clickable Company Dashboard Cards */}
          <div className="sp-company-grid">
            {companySummaries.map((c) => (
              <button
                key={c.key}
                className="sp-company-card"
                onClick={() => setActiveDashboard(c.key)}
              >
                <div className="sp-company-card-bar" style={{ background: c.color }} />
                <div className="sp-company-card-head">
                  <span className={`sp-company-badge ${c.badgeCls}`}>{c.label}</span>
                  <span className="sp-company-card-share">{c.sharePct.toFixed(1)}% share</span>
                </div>
                <div className="sp-company-card-rev">{formatMoney(c.net, 'USD')}</div>
                <div style={{ fontSize: '0.78rem', color: 'var(--apple-text-secondary)' }}>
                  {c.count} payment{c.count === 1 ? '' : 's'} · Avg {formatMoney(c.avg, 'USD')}
                </div>
                <div className="sp-company-card-foot">
                  <span>{c.refunded > 0 ? `-${formatMoney(c.refunded, 'USD')} refunded` : '0 refunds'}</span>
                  <span className="sp-open-link">
                    Open Dashboard <ChevronRight size={14} />
                  </span>
                </div>
              </button>
            ))}
          </div>
        </>
      ) : (
        /* ── SINGLE COMPANY DASHBOARD VIEW ── */
        <>
          <div className="sp-company-banner">
            <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
              <button
                className="sp-btn"
                onClick={() => setActiveDashboard('united')}
                style={{ padding: '6px 11px', fontSize: '0.78rem' }}
              >
                <ArrowLeft size={14} />
                United Overview
              </button>
              <span className={`sp-company-badge ${activeCompanyMeta.badgeCls}`} style={{ fontSize: '0.8rem', padding: '5px 12px' }}>
                {activeCompanyMeta.label} Stripe Account
              </span>
            </div>
            <div style={{ fontSize: '0.8rem', color: 'var(--apple-text-secondary)' }}>
              Showing verified Stripe transactions strictly for <strong>{activeCompanyMeta.label}</strong>
            </div>
          </div>

          {/* 4 KPI Cards for this Company */}
          <div className="sp-kpi-grid">
            <div className="sp-kpi-card">
              <div className="sp-kpi-top">
                <span className="sp-kpi-label">{activeCompanyMeta.label} Net Revenue</span>
                <span className="sp-kpi-icon" style={{ background: `${activeCompanyMeta.color}1a`, color: activeCompanyMeta.color }}>
                  <DollarSign size={17} />
                </span>
              </div>
              <div className="sp-kpi-value">{formatMoney(stats.netTotal, 'USD')}</div>
              <div className="sp-kpi-meta">
                <ShieldCheck size={13} color="#10b981" />
                <span>Gross {formatMoney(stats.grossTotal, 'USD')} · Stripe locked</span>
              </div>
            </div>

            <div className="sp-kpi-card">
              <div className="sp-kpi-top">
                <span className="sp-kpi-label">Verified Payments</span>
                <span className="sp-kpi-icon" style={{ background: 'rgba(99, 91, 255, 0.12)', color: '#635bff' }}>
                  <CreditCard size={17} />
                </span>
              </div>
              <div className="sp-kpi-value">{stats.totalCount.toLocaleString()}</div>
              <div className="sp-kpi-meta">
                <span>{stats.succeededCount} succeeded</span>
                {stats.refundedCount > 0 && <span>· {stats.refundedCount} refunded</span>}
              </div>
            </div>

            <div className="sp-kpi-card">
              <div className="sp-kpi-top">
                <span className="sp-kpi-label">Average Payment</span>
                <span className="sp-kpi-icon" style={{ background: 'rgba(0, 113, 227, 0.12)', color: '#0071e3' }}>
                  <TrendingUp size={17} />
                </span>
              </div>
              <div className="sp-kpi-value">{formatMoney(stats.avgTicket, 'USD')}</div>
              <div className="sp-kpi-meta">
                <span>Per verified charge</span>
              </div>
            </div>

            <div className="sp-kpi-card">
              <div className="sp-kpi-top">
                <span className="sp-kpi-label">Refunds & Disputes</span>
                <span className="sp-kpi-icon" style={{ background: 'rgba(245, 158, 11, 0.14)', color: '#d97706' }}>
                  <RotateCcw size={17} />
                </span>
              </div>
              <div className="sp-kpi-value">{formatMoney(stats.refundedTotal, 'USD')}</div>
              <div className="sp-kpi-meta">
                <span>{stats.disputedCount} active dispute{stats.disputedCount === 1 ? '' : 's'}</span>
              </div>
            </div>
          </div>
        </>
      )}

      {/* ── Daily Revenue Chart ── */}
      {dailyChartData.length > 0 && (
        <div className="sp-chart-card">
          <div className="sp-chart-head">
            <div>
              <h3 className="sp-chart-title">
                {activeDashboard === 'united'
                  ? 'Daily Verified Revenue by Company'
                  : `${activeDashboard} — Daily Verified Revenue`}
              </h3>
              <span className="sp-chart-sub">Net settled volume per day (excluding disputed charges)</span>
            </div>
          </div>
          <div style={{ width: '100%', height: 220 }}>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={dailyChartData} margin={{ top: 6, right: 8, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--apple-border)" vertical={false} />
                <XAxis
                  dataKey="label"
                  tick={{ fill: 'var(--apple-text-secondary)', fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
                />
                <YAxis
                  tickFormatter={formatShortMoney}
                  tick={{ fill: 'var(--apple-text-secondary)', fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
                  width={54}
                />
                <RechartsTooltip content={<RevenueTooltip />} cursor={{ fill: 'rgba(99, 91, 255, 0.06)' }} />
                {activeDashboard === 'united' ? (
                  COMPANY_CONFIG.map((c) => (
                    <Bar
                      key={c.key}
                      dataKey={c.key}
                      name={c.label}
                      stackId="rev"
                      fill={c.color}
                      radius={[3, 3, 0, 0]}
                      maxBarSize={34}
                    />
                  ))
                ) : (
                  <Bar
                    dataKey={activeCompanyMeta.key}
                    name={activeCompanyMeta.label}
                    fill={activeCompanyMeta.color}
                    radius={[6, 6, 0, 0]}
                    maxBarSize={38}
                  />
                )}
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}

      {/* ── Main Ledger Table Card ── */}
      <div className="sp-ledger-card">
        <div className="sp-toolbar">
          <div className="sp-toolbar-left">
            <div className="sp-search-wrap">
              <Search size={14} className="sp-search-icon" />
              <input
                type="text"
                className="sp-search-input"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search customer, email, description, or ch_..."
              />
              {searchQuery && (
                <button
                  className="sp-search-clear"
                  onClick={() => setSearchQuery('')}
                  aria-label="Clear search"
                >
                  <X size={14} />
                </button>
              )}
            </div>
          </div>

          <div className="sp-toolbar-right">
            {(hasTestRows && hasLiveRows) || modeFilter !== 'all' ? (
              <div className="sp-segmented">
                {[
                  { key: 'all', label: 'All Modes' },
                  { key: 'live', label: 'Live' },
                  { key: 'test', label: 'Test' },
                ].map((m) => (
                  <button
                    key={m.key}
                    className={`sp-seg-btn ${modeFilter === m.key ? 'active' : ''}`}
                    onClick={() => setModeFilter(m.key)}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
            ) : null}

            <div className="sp-segmented">
              {[
                { key: 'all', label: 'All', count: stats.totalCount },
                { key: 'succeeded', label: 'Succeeded', count: stats.succeededCount },
                { key: 'refunded', label: 'Refunded', count: stats.refundedCount },
                { key: 'disputed', label: 'Disputed', count: stats.disputedCount },
              ].map((tab) => (
                <button
                  key={tab.key}
                  className={`sp-seg-btn ${statusFilter === tab.key ? 'active' : ''}`}
                  onClick={() => setStatusFilter(tab.key)}
                >
                  <span>{tab.label}</span>
                  <span className="sp-seg-count">{tab.count}</span>
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Status Banner */}
        {statusBanner && (
          <div className={`sp-banner ${statusBanner.type}`}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              {statusBanner.type === 'success' ? (
                <CheckCircle2 size={16} color="#10b981" />
              ) : (
                <AlertTriangle size={16} color={statusBanner.type === 'error' ? '#ef4444' : '#635bff'} />
              )}
              <span>{statusBanner.text}</span>
            </div>
            <button
              onClick={() => setStatusBanner(null)}
              style={{ background: 'none', border: 'none', color: 'inherit', cursor: 'pointer', opacity: 0.7 }}
            >
              <X size={15} />
            </button>
          </div>
        )}

        {/* Table Body */}
        {loading ? (
          <div className="sp-empty">
            <div style={{ color: 'var(--apple-text-secondary)', fontSize: '0.88rem' }}>
              Loading verified Stripe payments...
            </div>
          </div>
        ) : tableMissing ? (
          <div className="sp-empty">
            <div className="sp-empty-icon">
              <AlertTriangle size={24} />
            </div>
            <div style={{ fontWeight: 700, fontSize: '1rem', marginBottom: '6px' }}>
              Database table not created yet
            </div>
            <p style={{ color: 'var(--apple-text-secondary)', fontSize: '0.85rem', maxWidth: '460px', margin: '0 auto' }}>
              Run <code>setup_stripe_transactions.sql</code> in your Supabase SQL Editor to create the{' '}
              <code>stripe_transactions</code> table.
            </p>
          </div>
        ) : dashboardTransactions.length === 0 ? (
          <div className="sp-empty">
            <div className="sp-empty-icon">
              <CreditCard size={24} />
            </div>
            <div style={{ fontWeight: 700, fontSize: '1rem', marginBottom: '6px', color: 'var(--apple-text-primary)' }}>
              {activeDashboard === 'united'
                ? 'Waiting for your first Stripe payment'
                : `No payments synced yet for ${activeDashboard}`}
            </div>
            <p style={{ color: 'var(--apple-text-secondary)', fontSize: '0.84rem', maxWidth: '480px', margin: '0 auto' }}>
              Click <strong>{activeDashboard === 'united' ? `Sync All (${currentMonthLabel})` : `Sync ${activeDashboard}`}</strong> above to pull this month's payments, or wait for the next live Stripe checkout.
            </p>
          </div>
        ) : filteredTransactions.length === 0 ? (
          <div className="sp-empty">
            <div style={{ color: 'var(--apple-text-secondary)', fontSize: '0.88rem' }}>
              No payments match your current search or filter.
            </div>
          </div>
        ) : (
          <div className="sp-table-wrap">
            <table className="sp-table">
              <thead>
                <tr>
                  <th>Amount</th>
                  {activeDashboard === 'united' && <th>Company</th>}
                  <th>Status</th>
                  <th>Claimed By</th>
                  <th>Customer & Description</th>
                  <th>Charge ID</th>
                  <th>Date</th>
                  <th style={{ textAlign: 'right' }}>Proof</th>
                </tr>
              </thead>
              <tbody>
                {filteredTransactions.map((tx) => {
                  const netAmount = Number(tx.net_amount ?? (Number(tx.amount) - Number(tx.amount_refunded || 0)))
                  const statusMeta = getStatusMeta(tx.status)
                  const companyMeta = getCompanyMeta(tx.stripe_account_name)
                  const dateParts = formatDateParts(tx.paid_at)
                  const isNew = newlyArrivedIds.has(tx.id)

                  return (
                    <tr
                      key={tx.id}
                      className={isNew ? 'sp-row-new' : ''}
                      onClick={() => setSelectedTx(tx)}
                    >
                      <td>
                        <div className="sp-amount-cell">
                          {formatMoney(netAmount, tx.currency)}
                          <span className="sp-currency-tag">{(tx.currency || 'USD').toUpperCase()}</span>
                        </div>
                        {Number(tx.amount_refunded || 0) > 0 && (
                          <div className="sp-refund-sub">
                            -{formatMoney(tx.amount_refunded, tx.currency)} refunded
                          </div>
                        )}
                      </td>

                      {activeDashboard === 'united' && (
                        <td>
                          <span className={`sp-company-badge ${companyMeta.badgeCls}`}>
                            {companyMeta.label}
                          </span>
                        </td>
                      )}

                      <td>
                        <span className={`sp-status-badge ${statusMeta.cls}`}>
                          <span className="sp-status-dot" />
                          {statusMeta.label}
                        </span>
                        {!tx.livemode && (
                          <span className="sp-mode-chip sp-mode-test">Test</span>
                        )}
                      </td>

                      <td>
                        {(() => {
                          const txClaims = claimsByTxId[tx.id] || []
                          if (txClaims.length === 0) {
                            return (
                              <span style={{ fontSize: '0.75rem', color: 'var(--apple-text-secondary)', opacity: 0.7 }}>
                                Unclaimed
                              </span>
                            )
                          }
                          const claimedTotal = Math.round(txClaims.reduce((s, c) => s + Number(c.amount || 0), 0) * 100) / 100
                          const txTotal = Math.round(Number(tx.amount || 0) * 100) / 100
                          const remaining = Math.max(0, Math.round((txTotal - claimedTotal) * 100) / 100)
                          const isPartial = remaining > 0
                          const namesLabel = txClaims.length === 1
                            ? txClaims[0].claimedByName
                            : `${txClaims[0].claimedByName} +${txClaims.length - 1}`
                          const tooltipText = txClaims
                            .map((c) => `${c.claimedByName}: ${formatMoney(c.amount, tx.currency)}`)
                            .join('\n')

                          return (
                            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: '3px' }}>
                              <span
                                title={tooltipText}
                                style={{
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: '5px',
                                  padding: '3px 9px',
                                  borderRadius: '999px',
                                  fontSize: '0.73rem',
                                  fontWeight: 700,
                                  background: isPartial ? 'rgba(245, 158, 11, 0.14)' : 'rgba(16, 185, 129, 0.12)',
                                  color: isPartial ? '#f59e0b' : '#10b981',
                                  border: isPartial ? '1px solid rgba(245, 158, 11, 0.32)' : '1px solid rgba(16, 185, 129, 0.25)',
                                  whiteSpace: 'nowrap'
                                }}
                              >
                                <CheckCircle2 size={12} />
                                {namesLabel}
                              </span>
                              {isPartial && (
                                <span style={{ fontSize: '0.68rem', fontWeight: 600, color: '#f59e0b', paddingLeft: '4px', whiteSpace: 'nowrap' }}>
                                  {formatMoney(remaining, tx.currency)} left
                                </span>
                              )}
                            </div>
                          )
                        })()}
                      </td>

                      <td>
                        <div className="sp-customer-cell">
                          <div className="sp-avatar" style={{ color: companyMeta.color, background: `${companyMeta.color}16` }}>
                            {getInitials(tx.customer_name, tx.customer_email)}
                          </div>
                          <div style={{ minWidth: 0 }}>
                            <div className="sp-customer-name">
                              {tx.customer_name || tx.customer_email || 'Stripe Customer'}
                            </div>
                            <div className="sp-customer-sub">
                              {tx.customer_name && tx.customer_email
                                ? `${tx.customer_email}${tx.description ? ` · ${tx.description}` : ''}`
                                : tx.description || 'Verified Stripe payment'}
                            </div>
                          </div>
                        </div>
                      </td>

                      <td>
                        <button
                          className="sp-charge-chip"
                          onClick={(e) => handleCopy(tx.stripe_charge_id, tx.id, e)}
                          title="Copy Stripe Charge ID"
                        >
                          <span>{tx.stripe_charge_id}</span>
                          {copiedId === tx.id ? (
                            <Check size={12} color="#10b981" />
                          ) : (
                            <Copy size={12} />
                          )}
                        </button>
                      </td>

                      <td>
                        <div className="sp-date-main">{dateParts.main}</div>
                        <div className="sp-date-rel">{dateParts.rel}</div>
                      </td>

                      <td style={{ textAlign: 'right' }}>
                        <div style={{ display: 'inline-flex', alignItems: 'center', gap: '8px' }}>
                          {tx.receipt_url && (
                            <a
                              href={tx.receipt_url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="sp-receipt-link"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <Receipt size={13} />
                              Receipt
                              <ExternalLink size={11} />
                            </a>
                          )}
                          <ChevronRight size={15} style={{ color: 'var(--apple-text-secondary)', opacity: 0.6 }} />
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* ── Slide-Over Payment Inspector Drawer ── */}
      {selectedTx && (
        <div className="sp-drawer-backdrop" onClick={() => setSelectedTx(null)}>
          <div className="sp-drawer" onClick={(e) => e.stopPropagation()}>
            <div className="sp-drawer-header">
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <ShieldCheck size={18} color="#10b981" />
                <span style={{ fontWeight: 700, fontSize: '0.95rem', color: 'var(--apple-text-primary)' }}>
                  Verified Payment Proof
                </span>
              </div>
              <button
                onClick={() => setSelectedTx(null)}
                style={{
                  background: 'none',
                  border: 'none',
                  color: 'var(--apple-text-secondary)',
                  cursor: 'pointer',
                  padding: '4px',
                  display: 'inline-flex',
                }}
              >
                <X size={18} />
              </button>
            </div>

            <div className="sp-drawer-body">
              <div className="sp-drawer-hero">
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '10px', flexWrap: 'wrap' }}>
                  <span className={`sp-company-badge ${getCompanyMeta(selectedTx.stripe_account_name).badgeCls}`}>
                    {getCompanyMeta(selectedTx.stripe_account_name).label}
                  </span>
                  <span className={`sp-status-badge ${getStatusMeta(selectedTx.status).cls}`}>
                    <span className="sp-status-dot" />
                    {getStatusMeta(selectedTx.status).label}
                  </span>
                  <span className={`sp-mode-chip ${selectedTx.livemode ? 'sp-mode-live' : 'sp-mode-test'}`} style={{ marginLeft: 0 }}>
                    {selectedTx.livemode ? 'Live Mode' : 'Test Mode'}
                  </span>
                </div>
                <div style={{ fontSize: '2rem', fontWeight: 800, letterSpacing: '-0.03em', color: 'var(--apple-text-primary)', fontVariantNumeric: 'tabular-nums' }}>
                  {formatMoney(
                    selectedTx.net_amount ?? (Number(selectedTx.amount) - Number(selectedTx.amount_refunded || 0)),
                    selectedTx.currency
                  )}
                  <span style={{ fontSize: '0.9rem', fontWeight: 600, color: 'var(--apple-text-secondary)', marginLeft: '6px' }}>
                    {(selectedTx.currency || 'USD').toUpperCase()}
                  </span>
                </div>
                <div style={{ fontSize: '0.78rem', color: 'var(--apple-text-secondary)', marginTop: '4px' }}>
                  Paid on {new Date(selectedTx.paid_at).toLocaleString()}
                </div>
              </div>

              <div className="sp-detail-list">
                <div className="sp-detail-row">
                  <span className="sp-detail-key">Company</span>
                  <span className="sp-detail-val">{getCompanyMeta(selectedTx.stripe_account_name).label}</span>
                </div>
                <div className="sp-detail-row">
                  <span className="sp-detail-key">Gross Amount</span>
                  <span className="sp-detail-val">{formatMoney(selectedTx.amount, selectedTx.currency)}</span>
                </div>
                <div className="sp-detail-row">
                  <span className="sp-detail-key">Refunded</span>
                  <span className="sp-detail-val">{formatMoney(selectedTx.amount_refunded, selectedTx.currency)}</span>
                </div>
                <div className="sp-detail-row">
                  <span className="sp-detail-key">Customer</span>
                  <span className="sp-detail-val">{selectedTx.customer_name || '—'}</span>
                </div>
                <div className="sp-detail-row">
                  <span className="sp-detail-key">Email</span>
                  <span className="sp-detail-val">{selectedTx.customer_email || '—'}</span>
                </div>
                <div className="sp-detail-row">
                  <span className="sp-detail-key">Description</span>
                  <span className="sp-detail-val">{selectedTx.description || '—'}</span>
                </div>
                <div className="sp-detail-row">
                  <span className="sp-detail-key">Charge ID</span>
                  <span className="sp-detail-val" style={{ fontFamily: 'monospace', fontSize: '0.78rem' }}>
                    {selectedTx.stripe_charge_id}
                  </span>
                </div>
                {selectedTx.stripe_payment_intent_id && (
                  <div className="sp-detail-row">
                    <span className="sp-detail-key">PaymentIntent</span>
                    <span className="sp-detail-val" style={{ fontFamily: 'monospace', fontSize: '0.78rem' }}>
                      {selectedTx.stripe_payment_intent_id}
                    </span>
                  </div>
                )}
              </div>

              {/* ── Revenue Claim Info & Admin Unclaim ── */}
              {(() => {
                const txClaims = claimsByTxId[selectedTx.id] || []
                const claimedTotal = Math.round(txClaims.reduce((s, c) => s + Number(c.amount || 0), 0) * 100) / 100
                const txTotal = Math.round(Number(selectedTx.amount || 0) * 100) / 100
                const remaining = Math.max(0, Math.round((txTotal - claimedTotal) * 100) / 100)
                const isPartial = txClaims.length > 0 && remaining > 0
                const isFullyClaimed = txClaims.length > 0 && remaining <= 0

                return (
                  <div
                    style={{
                      padding: '14px 16px',
                      borderRadius: '12px',
                      border: isFullyClaimed
                        ? '1px solid rgba(16, 185, 129, 0.3)'
                        : isPartial
                          ? '1px solid rgba(245, 158, 11, 0.35)'
                          : '1px solid var(--apple-border)',
                      background: isFullyClaimed
                        ? 'rgba(16, 185, 129, 0.06)'
                        : isPartial
                          ? 'rgba(245, 158, 11, 0.06)'
                          : 'rgba(128, 128, 128, 0.05)',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '10px',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px' }}>
                      <span style={{ fontSize: '0.74rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.06em', color: 'var(--apple-text-secondary)' }}>
                        Revenue Claim Status
                      </span>
                      {isFullyClaimed ? (
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', fontSize: '0.76rem', fontWeight: 700, color: '#10b981' }}>
                          <CheckCircle2 size={13} /> {txClaims.length > 1 ? `Fully Claimed (${txClaims.length} shares)` : 'Claimed'}
                        </span>
                      ) : isPartial ? (
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', fontSize: '0.76rem', fontWeight: 700, color: '#f59e0b' }}>
                          Partially Claimed · {formatMoney(remaining, selectedTx.currency)} left
                        </span>
                      ) : (
                        <span style={{ fontSize: '0.76rem', fontWeight: 600, color: 'var(--apple-text-secondary)' }}>
                          Unclaimed
                        </span>
                      )}
                    </div>

                    {txClaims.length > 0 ? (
                      <>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                          {txClaims.map((claim) => (
                            <div
                              key={claim.revenueId}
                              style={{
                                padding: '10px 12px',
                                borderRadius: '10px',
                                background: 'var(--apple-card-bg)',
                                border: '1px solid var(--apple-border)',
                                display: 'flex',
                                flexDirection: 'column',
                                gap: '6px'
                              }}
                            >
                              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
                                <strong style={{ fontSize: '0.86rem', color: 'var(--apple-text-primary)' }}>
                                  {claim.claimedByName}
                                </strong>
                                <span style={{ fontSize: '0.86rem', fontWeight: 800, color: '#10b981', fontVariantNumeric: 'tabular-nums' }}>
                                  {formatMoney(claim.amount, selectedTx.currency)}
                                </span>
                              </div>
                              <div style={{ fontSize: '0.76rem', color: 'var(--apple-text-secondary)', lineHeight: 1.45 }}>
                                Team: <strong style={{ color: 'var(--apple-text-primary)' }}>{claim.teamName}</strong> · {claim.revenueMonth} · Week {claim.weekNumber}
                                {claim.source ? ` · ${claim.source}` : ''}
                              </div>
                              <button
                                type="button"
                                className="sp-btn"
                                onClick={() => handleAdminUnclaim(selectedTx, claim)}
                                disabled={Boolean(unclaimingId)}
                                style={{
                                  marginTop: '2px',
                                  padding: '5px 10px',
                                  fontSize: '0.75rem',
                                  borderColor: 'rgba(239, 68, 68, 0.35)',
                                  color: '#ef4444',
                                  background: 'rgba(239, 68, 68, 0.06)',
                                  justifyContent: 'center',
                                }}
                              >
                                <RotateCcw size={12} />
                                {unclaimingId === claim.revenueId
                                  ? 'Unclaiming...'
                                  : txClaims.length > 1
                                    ? `Unclaim ${claim.claimedByName}'s Share`
                                    : 'Unclaim Payment (Remove Revenue Entry)'}
                              </button>
                            </div>
                          ))}
                        </div>

                        {txClaims.length > 1 && (
                          <button
                            type="button"
                            className="sp-btn"
                            onClick={() => handleAdminUnclaim(selectedTx, null)}
                            disabled={Boolean(unclaimingId)}
                            style={{
                              borderColor: 'rgba(239, 68, 68, 0.45)',
                              color: '#ef4444',
                              background: 'rgba(239, 68, 68, 0.1)',
                              justifyContent: 'center',
                            }}
                          >
                            <RotateCcw size={14} />
                            {unclaimingId === selectedTx.id ? 'Unclaiming All...' : `Unclaim All ${txClaims.length} Shares`}
                          </button>
                        )}
                      </>
                    ) : (
                      <div style={{ fontSize: '0.8rem', color: 'var(--apple-text-secondary)' }}>
                        No user has claimed this Stripe payment yet.
                      </div>
                    )}
                  </div>
                )
              })()}

              {selectedTx.raw_metadata && Object.keys(selectedTx.raw_metadata).length > 0 && (
                <div>
                  <div style={{ fontSize: '0.74rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.06em', color: 'var(--apple-text-secondary)', marginBottom: '8px' }}>
                    Stripe Metadata
                  </div>
                  <pre
                    style={{
                      padding: '12px',
                      borderRadius: '10px',
                      background: 'var(--apple-bg, rgba(128,128,128,0.08))',
                      border: '1px solid var(--apple-border)',
                      fontSize: '0.76rem',
                      overflowX: 'auto',
                      color: 'var(--apple-text-primary)',
                    }}
                  >
                    {JSON.stringify(selectedTx.raw_metadata, null, 2)}
                  </pre>
                </div>
              )}
            </div>

            <div className="sp-drawer-footer">
              {selectedTx.receipt_url && (
                <a
                  href={selectedTx.receipt_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="sp-btn sp-btn-primary"
                  style={{ flex: 1, justifyContent: 'center' }}
                >
                  <Receipt size={15} />
                  Open Official Stripe Receipt
                  <ExternalLink size={13} />
                </a>
              )}
              <button
                className="sp-btn"
                onClick={(e) => handleCopy(selectedTx.stripe_charge_id, 'drawer-id', e)}
              >
                {copiedId === 'drawer-id' ? <Check size={14} color="#10b981" /> : <Copy size={14} />}
                {copiedId === 'drawer-id' ? 'Copied' : 'Copy ID'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
