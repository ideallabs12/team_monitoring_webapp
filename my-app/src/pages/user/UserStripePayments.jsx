import { useEffect, useState, useMemo, useRef, useCallback } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../../supabaseClient'
import confetti from 'canvas-confetti'
import {
  ShieldCheck,
  ShieldAlert,
  Clock,
  RefreshCw,
  CreditCard,
  AlertTriangle,
  User,
  Search,
  CheckCircle2,
  Lock,
  Sparkles,
  X,
  Calendar,
  Users,
  Link2,
  Split,
  DollarSign,
  Mail
} from 'lucide-react'
import './UserStripePayments.css'

const SOURCE_OPTIONS = ['Linkedin', 'Instagram', 'Facebook', 'Website', 'Other', 'Unknown']

function formatCurrency(amount, currency = 'USD') {
  const num = Number(amount || 0)
  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: String(currency || 'USD').toUpperCase(),
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(num)
  } catch {
    return `$${num.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
  }
}

function formatPaymentTime(iso) {
  if (!iso) return { label: '—', relative: '' }
  const d = new Date(iso)
  const now = new Date()
  const diffMs = now.getTime() - d.getTime()
  const diffMin = Math.floor(diffMs / 60000)
  const diffHr = Math.floor(diffMs / 3600000)

  let relative = ''
  if (diffMin < 1) relative = 'Just now'
  else if (diffMin < 60) relative = `${diffMin}m ago`
  else if (diffHr < 24) relative = `${diffHr}h ago`
  else relative = `${Math.floor(diffHr / 24)}d ago`

  const isToday = d.toDateString() === now.toDateString()
  const yesterday = new Date(now)
  yesterday.setDate(now.getDate() - 1)
  const isYesterday = d.toDateString() === yesterday.toDateString()

  const timeStr = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
  const dayLabel = isToday
    ? 'Today'
    : isYesterday
      ? 'Yesterday'
      : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })

  return { label: `${dayLabel} · ${timeStr}`, relative }
}

/**
 * Mirrors the server RPC's UTC-based month & week derivation from Stripe's `paid_at`.
 */
function deriveRevenuePeriodFromPaidAt(iso) {
  if (!iso) return { monthLabel: '—', weekNumber: 1 }
  const d = new Date(iso)
  const day = d.getUTCDate()
  const weekNumber = day <= 7 ? 1 : day <= 14 ? 2 : day <= 21 ? 3 : 4
  const monthLabel = d.toLocaleDateString('en-US', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC'
  })
  return { monthLabel, weekNumber }
}

/**
 * Renders a subtle, non-interactive diagonal viewer watermark over the list
 * so any external photo or unauthorized capture is traceable.
 */
function WatermarkOverlay({ viewerLabel }) {
  const canvasRef = useRef(null)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const draw = () => {
      const parent = canvas.parentElement
      if (!parent) return
      const dpr = window.devicePixelRatio || 2
      const width = Math.max(300, parent.clientWidth)
      const height = Math.max(200, parent.clientHeight)

      canvas.width = width * dpr
      canvas.height = height * dpr
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.clearRect(0, 0, width, height)

      const isDark = document.documentElement.getAttribute('data-theme') === 'dark'
      const stamp = `${viewerLabel} · Protected`

      ctx.save()
      ctx.font = '600 12px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif'
      ctx.fillStyle = isDark ? 'rgba(148, 163, 184, 0.08)' : 'rgba(15, 23, 42, 0.055)'
      ctx.textAlign = 'center'

      const stepX = 240
      const stepY = 110
      for (let y = -height; y < height * 2; y += stepY) {
        for (let x = -width; x < width * 2; x += stepX) {
          ctx.save()
          ctx.translate(x, y)
          ctx.rotate(-Math.PI / 8)
          ctx.fillText(stamp, 0, 0)
          ctx.restore()
        }
      }
      ctx.restore()
    }

    draw()
    const observer = new ResizeObserver(draw)
    if (canvas.parentElement) observer.observe(canvas.parentElement)
    window.addEventListener('theme-change', draw)

    return () => {
      observer.disconnect()
      window.removeEventListener('theme-change', draw)
    }
  }, [viewerLabel])

  return <canvas ref={canvasRef} className="usp-watermark-canvas" aria-hidden="true" />
}

export default function UserStripePayments({ user }) {
  const [payments, setPayments] = useState([])
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [rpcMissing, setRpcMissing] = useState(false)
  const [errorMsg, setErrorMsg] = useState(null)
  const [successMsg, setSuccessMsg] = useState(null)
  const [searchQuery, setSearchQuery] = useState('')
  const [filterTab, setFilterTab] = useState('all') // 'all' | 'unclaimed' | 'mine'

  // User team assignment & revenue logging eligibility
  const [assignedTeams, setAssignedTeams] = useState([])
  const [hasRevenueLogging, setHasRevenueLogging] = useState(true)

  // Confirm Claim modal state
  const [claimTarget, setClaimTarget] = useState(null)
  const [claimTeamId, setClaimTeamId] = useState('')
  const [claimSource, setClaimSource] = useState('Instagram')
  const [claimType, setClaimType] = useState('full') // 'full' | 'split'
  const [splitOption, setSplitOption] = useState('half') // 'half' | 'custom'
  const [customAmount, setCustomAmount] = useState('')
  const [claiming, setClaiming] = useState(false)
  const [claimModalError, setClaimModalError] = useState(null)

  // Anti-screenshot & privacy shield state
  const [privacyShieldActive, setPrivacyShieldActive] = useState(false)
  const [securityWarning, setSecurityWarning] = useState(null)
  const warningTimerRef = useRef(null)

  const viewerLabel = user?.email || 'Protected Session'

  const triggerSecurityBlock = useCallback((reason) => {
    setPrivacyShieldActive(true)
    setSecurityWarning(reason || 'Screenshots, copying, printing, and developer tools are blocked on this page.')

    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        navigator.clipboard.writeText('').catch(() => {})
      }
    } catch {
      // ignore
    }

    if (user?.id) {
      supabase.from('audit_logs').insert({
        user_id: user.id,
        action_type: 'stripe_security_block',
        details: { reason: reason || 'capture_attempt', page: '/stripe-payments' }
      }).then(() => {}, () => {})
    }

    clearTimeout(warningTimerRef.current)
    warningTimerRef.current = setTimeout(() => {
      setSecurityWarning(null)
    }, 5000)
  }, [user?.id])

  const loadUserTeams = useCallback(async () => {
    if (!user?.id) return
    try {
      const [profileRes, teamsRes] = await Promise.all([
        supabase
          .from('profiles')
          .select('team_id, secondary_team_id, has_revenue_logging')
          .eq('id', user.id)
          .single(),
        supabase.from('teams').select('id, name')
      ])

      const prof = profileRes.data
      const allTeams = teamsRes.data || []

      if (prof) {
        setHasRevenueLogging(prof.has_revenue_logging !== false)
        const list = []
        if (prof.team_id) {
          const primary = allTeams.find((t) => t.id === prof.team_id)
          if (primary) list.push({ ...primary, roleLabel: 'Primary Team' })
        }
        if (prof.secondary_team_id && prof.secondary_team_id !== prof.team_id) {
          const secondary = allTeams.find((t) => t.id === prof.secondary_team_id)
          if (secondary) list.push({ ...secondary, roleLabel: 'Secondary Team' })
        }
        setAssignedTeams(list)
        if (list.length > 0) setClaimTeamId(list[0].id)
      }
    } catch (err) {
      console.error('Error loading user teams for claiming:', err)
    }
  }, [user?.id])

  const loadRecentPayments = useCallback(async (isManualRefresh = false) => {
    if (isManualRefresh) setRefreshing(true)
    else setLoading(true)
    setErrorMsg(null)

    try {
      const { data, error } = await supabase.rpc('get_user_recent_stripe_payments')
      if (error) {
        if (
          error.code === 'PGRST202' ||
          error.code === '42883' ||
          error.message?.toLowerCase().includes('could not find the function')
        ) {
          setRpcMissing(true)
          setPayments([])
          return
        }
        throw error
      }
      setRpcMissing(false)
      setPayments(Array.isArray(data) ? data : [])
    } catch (err) {
      console.error('Error loading recent Stripe payments:', err)
      setErrorMsg(err.message || 'Unable to load recent payments.')
    } finally {
      setLoading(false)
      setRefreshing(false)
    }
  }, [])

  useEffect(() => {
    loadUserTeams()
    loadRecentPayments(false)
  }, [loadUserTeams, loadRecentPayments])

  // Enable OS-level screenshot protection in Electron desktop app while on this page
  useEffect(() => {
    try {
      window.electronAPI?.setContentProtection?.(true)
    } catch {
      // ignore in standard browser
    }
    return () => {
      try {
        window.electronAPI?.setContentProtection?.(false)
      } catch {
        // ignore
      }
    }
  }, [])

  // Multi-layer anti-screenshot, blur, tab-switch, print, and copy protection
  useEffect(() => {
    const handleVisibilityChange = () => {
      setPrivacyShieldActive(document.hidden)
    }

    const handleWindowBlur = () => {
      setPrivacyShieldActive(true)
    }

    const handleWindowFocus = () => {
      setPrivacyShieldActive(false)
    }

    const handleKeyEvent = (e) => {
      const key = (e.key || '').toLowerCase()
      const isMod = e.ctrlKey || e.metaKey

      if (key === 'printscreen' || e.keyCode === 44) {
        e.preventDefault()
        e.stopPropagation()
        triggerSecurityBlock('Screenshot attempt detected (PrintScreen). Screen hidden.')
        return
      }

      if (isMod && e.shiftKey && ['3', '4', '5', 's', 'i', 'j', 'c'].includes(key)) {
        e.preventDefault()
        e.stopPropagation()
        triggerSecurityBlock('Screen capture and inspector shortcuts are disabled on this page.')
        return
      }

      if ((isMod && ['p', 's', 'c', 'x', 'u'].includes(key)) || key === 'f12') {
        e.preventDefault()
        e.stopPropagation()
        triggerSecurityBlock('Copying, saving, printing, and developer tools are blocked on this page.')
      }
    }

    const handleBeforePrint = () => {
      setPrivacyShieldActive(true)
    }

    document.addEventListener('visibilitychange', handleVisibilityChange)
    window.addEventListener('blur', handleWindowBlur)
    window.addEventListener('focus', handleWindowFocus)
    window.addEventListener('keydown', handleKeyEvent, true)
    window.addEventListener('keyup', handleKeyEvent, true)
    window.addEventListener('beforeprint', handleBeforePrint)

    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange)
      window.removeEventListener('blur', handleWindowBlur)
      window.removeEventListener('focus', handleWindowFocus)
      window.removeEventListener('keydown', handleKeyEvent, true)
      window.removeEventListener('keyup', handleKeyEvent, true)
      window.removeEventListener('beforeprint', handleBeforePrint)
      clearTimeout(warningTimerRef.current)
    }
  }, [triggerSecurityBlock])

  const getRemainingAmount = (payment) => {
    if (!payment) return 0
    if (payment.remaining_amount !== undefined && payment.remaining_amount !== null) {
      return Math.max(0, Math.round(Number(payment.remaining_amount) * 100) / 100)
    }
    return payment.is_claimed ? 0 : Math.round(Number(payment.amount || 0) * 100) / 100
  }

  const openClaimModal = (payment) => {
    setClaimModalError(null)
    setClaimSource('Instagram')
    setClaimType('full')
    setSplitOption('half')
    setCustomAmount('')
    if (assignedTeams.length > 0 && !claimTeamId) {
      setClaimTeamId(assignedTeams[0].id)
    }
    setClaimTarget(payment)
  }

  const closeClaimModal = () => {
    if (claiming) return
    setClaimTarget(null)
    setClaimModalError(null)
  }

  const targetRemaining = getRemainingAmount(claimTarget)
  const targetHalfAmount = Math.round((targetRemaining * 100) / 2) / 100
  const canSplitHalf = targetRemaining >= 0.02

  const customValidation = useMemo(() => {
    if (claimType !== 'split' || splitOption !== 'custom') {
      return { valid: true, value: null, error: null }
    }
    const raw = String(customAmount).trim()
    if (!raw) return { valid: false, value: null, error: 'Enter the amount you want to claim.' }
    if (!/^\d+(\.\d{1,2})?$/.test(raw)) {
      return { valid: false, value: null, error: 'Enter a valid amount with up to 2 decimal places.' }
    }
    const num = Math.round(Number(raw) * 100) / 100
    if (!Number.isFinite(num) || num < 0.01) {
      return { valid: false, value: null, error: 'Amount must be at least $0.01.' }
    }
    if (num > targetRemaining) {
      return {
        valid: false,
        value: null,
        error: `Amount cannot exceed the remaining balance (${formatCurrency(targetRemaining, claimTarget?.currency)}).`
      }
    }
    return { valid: true, value: num, error: null }
  }, [claimType, splitOption, customAmount, targetRemaining, claimTarget?.currency])

  const previewClaimAmount = useMemo(() => {
    if (!claimTarget) return 0
    if (claimType === 'full') return targetRemaining
    if (splitOption === 'half') return canSplitHalf ? targetHalfAmount : 0
    return customValidation.valid && customValidation.value ? customValidation.value : 0
  }, [claimTarget, claimType, splitOption, targetRemaining, canSplitHalf, targetHalfAmount, customValidation])

  const previewRemainingAfter = Math.max(
    0,
    Math.round((targetRemaining - previewClaimAmount) * 100) / 100
  )

  const handleConfirmClaim = async (e) => {
    e.preventDefault()
    if (!claimTarget || claiming) return

    if (!claimTeamId) {
      setClaimModalError('No team is assigned to your profile. Please contact an administrator.')
      return
    }

    const rpcMode = claimType === 'full' ? 'full' : splitOption
    if (rpcMode === 'half' && !canSplitHalf) {
      setClaimModalError('Remaining balance is too small to split 50/50.')
      return
    }
    if (rpcMode === 'custom' && !customValidation.valid) {
      setClaimModalError(customValidation.error || 'Please enter a valid custom amount.')
      return
    }

    setClaiming(true)
    setClaimModalError(null)
    setSuccessMsg(null)

    try {
      const { data, error } = await supabase.rpc('claim_stripe_payment', {
        p_transaction_id: claimTarget.transaction_id,
        p_team_id: claimTeamId,
        p_source: claimSource,
        p_claim_mode: rpcMode,
        p_amount: rpcMode === 'custom' ? customValidation.value : null
      })

      if (error) throw error

      const row = Array.isArray(data) ? data[0] : data
      const claimedAmount = formatCurrency(row?.amount ?? previewClaimAmount, claimTarget.currency)
      const speaker = row?.customer_name || claimTarget.customer_name || 'Unnamed Speaker'
      const period = deriveRevenuePeriodFromPaidAt(claimTarget.paid_at)
      const leftAfter = Number(row?.remaining_amount ?? previewRemainingAfter)

      setClaimTarget(null)
      setSuccessMsg(
        leftAfter > 0
          ? `Claimed ${claimedAmount} share for ${speaker} (${formatCurrency(leftAfter, claimTarget.currency)} remaining for teammate) — logged to ${period.monthLabel} (Week ${row?.week_number ?? period.weekNumber}) as Stripe Verified revenue.`
          : `Claimed ${claimedAmount} for ${speaker} — logged to ${period.monthLabel} (Week ${row?.week_number ?? period.weekNumber}) as Stripe Verified revenue.`
      )

      try {
        confetti({
          particleCount: 90,
          spread: 70,
          origin: { y: 0.65 }
        })
      } catch {
        // ignore confetti failure
      }

      await loadRecentPayments(true)
    } catch (err) {
      console.error('Error claiming Stripe payment:', err)
      setClaimModalError(err.message || 'Could not claim this payment.')
      const msg = (err.message || '').toLowerCase()
      if (
        msg.includes('already') ||
        msg.includes('exceeds remaining') ||
        msg.includes('fully claimed')
      ) {
        loadRecentPayments(true)
      }
    } finally {
      setClaiming(false)
    }
  }

  const counts = useMemo(() => {
    const all = payments.length
    const available = payments.filter((p) => !p.is_claimed).length
    const mine = payments.filter((p) => p.claimed_by_me).length
    return { all, available, mine }
  }, [payments])

  const filteredPayments = useMemo(() => {
    let list = payments
    if (filterTab === 'unclaimed') list = list.filter((p) => !p.is_claimed)
    else if (filterTab === 'mine') list = list.filter((p) => p.claimed_by_me)

    const q = searchQuery.trim().toLowerCase()
    if (!q) return list
    return list.filter((p) => {
      const canSeeName = !p.is_claimed || p.claimed_by_me
      const nameMatch = canSeeName && String(p.customer_name || '').toLowerCase().includes(q)
      const emailMatch = p.claimed_by_me && String(p.customer_email || '').toLowerCase().includes(q)
      const claimantMatch = String(p.claimed_by_name || '').toLowerCase().includes(q)
      return nameMatch || emailMatch || claimantMatch
    })
  }, [payments, filterTab, searchQuery])

  const blockEvent = (e) => {
    e.preventDefault()
    e.stopPropagation()
  }

  const claimPeriod = claimTarget ? deriveRevenuePeriodFromPaidAt(claimTarget.paid_at) : null

  return (
    <div
      className="usp-page"
      onContextMenu={blockEvent}
      onCopy={blockEvent}
      onCut={blockEvent}
      onDragStart={blockEvent}
    >
      {/* ── Full-Screen Privacy Curtain (Focus Loss / Tab Switch / Screenshot Attempt) ── */}
      {privacyShieldActive && (
        <div
          className="usp-privacy-curtain"
          onClick={() => setPrivacyShieldActive(false)}
        >
          <ShieldAlert size={44} style={{ color: '#ef4444' }} />
          <h2 style={{ margin: 0, fontSize: '1.35rem', fontWeight: 700 }}>
            Protected Content Hidden
          </h2>
          <p style={{ margin: 0, maxWidth: '420px', fontSize: '0.88rem', color: '#94a3b8', lineHeight: 1.5 }}>
            Screenshots and screen captures are blocked on this page. Content automatically hides when the window loses focus or a capture shortcut is pressed. Click anywhere to return.
          </p>
        </div>
      )}

      {/* ── Header ── */}
      <div className="usp-header">
        <div>
          <div className="usp-title-row">
            <CreditCard size={23} style={{ color: 'var(--apple-accent-blue)' }} />
            <h1 className="usp-title">Recent Stripe Payments</h1>
          </div>
          <p className="usp-subtitle">
            Last 7 days · Claim your speaker payments to log Stripe Verified revenue
          </p>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
          <span className="usp-security-pill">
            <ShieldCheck size={14} />
            Screen Protected
          </span>
          <button
            type="button"
            className="usp-refresh-btn"
            onClick={() => loadRecentPayments(true)}
            disabled={refreshing || loading}
          >
            <RefreshCw size={14} style={{ animation: refreshing ? 'spin 1s linear infinite' : 'none' }} />
            <span>{refreshing ? 'Refreshing...' : 'Refresh'}</span>
          </button>
        </div>
      </div>

      {/* ── Security Warning Banner ── */}
      {securityWarning && (
        <div className="usp-alert-toast" role="alert">
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <AlertTriangle size={16} style={{ flexShrink: 0 }} />
            <span>{securityWarning}</span>
          </div>
        </div>
      )}

      {/* ── Claim Success Banner ── */}
      {successMsg && (
        <div className="usp-success-toast" role="status">
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <CheckCircle2 size={17} style={{ flexShrink: 0 }} />
            <span>{successMsg}</span>
          </div>
          <Link to="/revenue" className="usp-success-link">
            View My Revenue →
          </Link>
        </div>
      )}

      {/* ── Security Policy Notice ── */}
      <div className="usp-notice-bar">
        <ShieldCheck size={17} style={{ color: 'var(--apple-accent-blue)', marginTop: '2px', flexShrink: 0 }} />
        <div>
          <strong style={{ color: 'var(--apple-text-primary)' }}>Screenshot Protection Active:</strong>{' '}
          Screenshots, copying, printing, and developer tools are disabled on this page. Claiming a payment logs it under the Stripe payment received date as <strong>Stripe Verified</strong> revenue.
        </div>
      </div>

      {/* ── Error / Setup State ── */}
      {rpcMissing ? (
        <div
          className="usp-list-card"
          style={{ padding: '32px 24px', textAlign: 'center' }}
        >
          <ShieldAlert size={36} style={{ color: '#f59e0b', marginBottom: '12px' }} />
          <h3 style={{ margin: '0 0 8px', color: 'var(--apple-text-primary)', fontSize: '1.05rem' }}>
            Stripe Claiming Setup Required
          </h3>
          <p style={{ margin: '0 auto', maxWidth: '500px', fontSize: '0.85rem', color: 'var(--apple-text-secondary)', lineHeight: 1.55 }}>
            An administrator needs to run <code>setup_stripe_claim.sql</code> in the Supabase SQL Editor to enable 7-day payments and claiming.
          </p>
        </div>
      ) : (
        <>
          {errorMsg && (
            <div className="usp-alert-toast" role="alert">
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                <AlertTriangle size={16} />
                <span>{errorMsg}</span>
              </div>
            </div>
          )}

          {/* ── Payments List ── */}
          <div className="usp-list-card">
            <WatermarkOverlay viewerLabel={viewerLabel} />

            <div className="usp-list-header">
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <Clock size={16} style={{ color: 'var(--apple-accent-blue)' }} />
                  <span style={{ fontWeight: 700, fontSize: '0.94rem', color: 'var(--apple-text-primary)' }}>
                    Payments (Last 7 Days)
                  </span>
                </div>

                <div className="usp-filter-tabs">
                  {[
                    { key: 'all', label: `All (${counts.all})` },
                    { key: 'unclaimed', label: `Available (${counts.available})` },
                    { key: 'mine', label: `Claimed by Me (${counts.mine})` }
                  ].map((tab) => (
                    <button
                      key={tab.key}
                      type="button"
                      className={`usp-filter-tab ${filterTab === tab.key ? 'active' : ''}`}
                      onClick={() => setFilterTab(tab.key)}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="usp-search-box">
                <Search size={14} style={{ color: 'var(--apple-text-secondary)', flexShrink: 0 }} />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search speaker or claimant..."
                  className="usp-search-input"
                  aria-label="Search speaker or claimant"
                />
              </div>
            </div>

            {loading ? (
              <div style={{ padding: '44px 20px', textAlign: 'center', color: 'var(--apple-text-secondary)', fontSize: '0.88rem' }}>
                Loading recent payments...
              </div>
            ) : filteredPayments.length === 0 ? (
              <div style={{ padding: '44px 20px', textAlign: 'center', color: 'var(--apple-text-secondary)', fontSize: '0.88rem' }}>
                {payments.length === 0
                  ? 'No Stripe payments recorded in the last 7 days.'
                  : filterTab === 'unclaimed'
                    ? 'All payments from the last 7 days have been claimed.'
                    : filterTab === 'mine'
                      ? 'You have not claimed any payments from the last 7 days yet.'
                      : 'No payments match your search.'}
              </div>
            ) : (
              <div className="usp-list-body">
                {filteredPayments.map((p) => {
                  const { label, relative } = formatPaymentTime(p.paid_at)
                  const speakerName = (p.customer_name || 'Unnamed Speaker').trim()
                  const isFullyClaimed = Boolean(p.is_claimed)
                  const isPartiallyClaimed = Boolean(p.is_partially_claimed)
                  const claimedByMe = Boolean(p.claimed_by_me)
                  const remaining = getRemainingAmount(p)
                  const myShare = Number(p.my_claimed_amount || 0)
                  const claimCount = Number(p.claim_count || (isFullyClaimed ? 1 : 0))
                  const claimsList = Array.isArray(p.claims) ? p.claims : []
                  const claimsSummary = claimsList
                    .map((c) => `${c.name} (${formatCurrency(c.amount, p.currency)})`)
                    .join(', ')

                  return (
                    <div key={p.transaction_id} className="usp-row">
                      <div className="usp-row-left">
                        <div className={`usp-row-icon ${isFullyClaimed ? 'claimed' : isPartiallyClaimed ? 'partial' : ''}`}>
                          {claimedByMe ? <CheckCircle2 size={17} /> : isPartiallyClaimed ? <Split size={17} /> : <User size={17} />}
                        </div>

                        <div style={{ minWidth: 0 }}>
                          {isFullyClaimed && !claimedByMe ? (
                            <div className="usp-blurred-name" aria-label="Client name hidden">
                              Protected Client Name
                            </div>
                          ) : (
                            <div className="usp-speaker-name">{speakerName}</div>
                          )}
                          {claimedByMe && p.customer_email && (
                            <div className="usp-speaker-email" title={p.customer_email}>
                              <Mail size={12} style={{ flexShrink: 0 }} />
                              <span>{p.customer_email}</span>
                            </div>
                          )}
                          <div className="usp-row-meta">
                            <span>{label}</span>
                            {relative && (
                              <>
                                <span>·</span>
                                <span>{relative}</span>
                              </>
                            )}
                            {isPartiallyClaimed && claimsSummary && (
                              <>
                                <span>·</span>
                                <span className="usp-meta-split-note" title={claimsSummary}>
                                  Split: {claimsSummary}
                                </span>
                              </>
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="usp-row-center">
                        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '4px' }}>
                          <div className={`usp-amount ${isPartiallyClaimed ? 'partial' : ''}`}>
                            {formatCurrency(p.amount, p.currency)}
                          </div>
                          {isPartiallyClaimed && (
                            <span className="usp-remaining-pill">
                              {formatCurrency(remaining, p.currency)} left
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="usp-row-right">
                        {claimedByMe ? (
                          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: '4px' }}>
                            <span className="usp-claimed-me-badge" title={claimsSummary || undefined}>
                              <CheckCircle2 size={13} />
                              <span>
                                {claimCount > 1 || isPartiallyClaimed
                                  ? `Your Share: ${formatCurrency(myShare || p.amount, p.currency)}`
                                  : 'Claimed by You'}
                              </span>
                            </span>
                            {isPartiallyClaimed && (
                              <span className="usp-partial-wait-tag">
                                Waiting on {formatCurrency(remaining, p.currency)}
                              </span>
                            )}
                          </div>
                        ) : isFullyClaimed ? (
                          <span
                            className="usp-claimed-other-badge"
                            title={claimsSummary || `Claimed by ${p.claimed_by_name || 'Team Member'}`}
                          >
                            <Lock size={12} />
                            <span>
                              {claimCount > 1
                                ? `Shared (${claimCount}) · ${p.claimed_by_name || 'Team'}`
                                : `Claimed by ${p.claimed_by_name || 'Team Member'}`}
                            </span>
                          </span>
                        ) : (
                          <button
                            type="button"
                            className={`usp-claim-btn ${isPartiallyClaimed ? 'partial' : ''}`}
                            onClick={() => openClaimModal(p)}
                            disabled={!hasRevenueLogging}
                            title={
                              !hasRevenueLogging
                                ? 'Revenue logging is disabled for your account'
                                : isPartiallyClaimed
                                  ? `Claim remaining ${formatCurrency(remaining, p.currency)} share`
                                  : 'Claim this payment as your revenue'
                            }
                          >
                            {isPartiallyClaimed ? <Split size={13} /> : <Sparkles size={13} />}
                            <span>
                              {isPartiallyClaimed
                                ? `Claim ${formatCurrency(remaining, p.currency)}`
                                : 'Claim'}
                            </span>
                          </button>
                        )}
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        </>
      )}

      {/* ── Confirm Claim Modal ── */}
      {claimTarget && !privacyShieldActive && (
        <div className="usp-modal-backdrop" onClick={closeClaimModal}>
          <div className="usp-modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="usp-modal-header">
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <ShieldCheck size={18} style={{ color: '#10b981' }} />
                <span style={{ fontWeight: 700, fontSize: '0.96rem', color: 'var(--apple-text-primary)' }}>
                  Confirm Revenue Claim
                </span>
              </div>
              <button
                type="button"
                className="usp-modal-close"
                onClick={closeClaimModal}
                disabled={claiming}
                aria-label="Close modal"
              >
                <X size={17} />
              </button>
            </div>

            <form onSubmit={handleConfirmClaim} className="usp-modal-body">
              {/* Read-only Stripe summary */}
              <div className="usp-claim-summary">
                <div className="usp-claim-summary-top">
                  <div>
                    <div className="usp-claim-label">Speaker Name</div>
                    <div className="usp-claim-speaker">
                      {(claimTarget.customer_name || 'Unnamed Speaker').trim()}
                    </div>
                  </div>
                  <div style={{ textAlign: 'right' }}>
                    <div className="usp-claim-label">
                      {claimTarget.is_partially_claimed ? 'Remaining Available' : 'Total Amount'}
                    </div>
                    <div className="usp-claim-amount">
                      {formatCurrency(targetRemaining, claimTarget.currency)}
                    </div>
                    {claimTarget.is_partially_claimed && (
                      <div className="usp-claim-total-sub">
                        of {formatCurrency(claimTarget.amount, claimTarget.currency)} total
                      </div>
                    )}
                  </div>
                </div>

                {claimTarget.is_partially_claimed && Array.isArray(claimTarget.claims) && claimTarget.claims.length > 0 && (
                  <div className="usp-existing-claims-box">
                    <div className="usp-existing-claims-title">
                      <Split size={12} />
                      <span>Already Claimed Shares</span>
                    </div>
                    {claimTarget.claims.map((c, idx) => (
                      <div key={idx} className="usp-existing-claim-row">
                        <span>{c.name}</span>
                        <strong>{formatCurrency(c.amount, claimTarget.currency)}</strong>
                      </div>
                    ))}
                  </div>
                )}

                <div className="usp-claim-meta-grid">
                  <div className="usp-claim-meta-item">
                    <Clock size={13} />
                    <span>Received: <strong>{formatPaymentTime(claimTarget.paid_at).label}</strong></span>
                  </div>
                  <div className="usp-claim-meta-item">
                    <Calendar size={13} />
                    <span>
                      Logs to: <strong>{claimPeriod?.monthLabel} · Week {claimPeriod?.weekNumber}</strong>
                    </span>
                  </div>
                </div>
              </div>

              {/* Claim Mode: Full vs Split Share */}
              <div className="usp-field">
                <label className="usp-field-label">
                  <Split size={13} />
                  <span>Claim Type</span>
                </label>
                <div className="usp-segmented">
                  <button
                    type="button"
                    className={`usp-seg-btn ${claimType === 'full' ? 'active' : ''}`}
                    onClick={() => {
                      setClaimType('full')
                      setClaimModalError(null)
                    }}
                    disabled={claiming}
                  >
                    {claimTarget.is_partially_claimed
                      ? `Claim Remaining (${formatCurrency(targetRemaining, claimTarget.currency)})`
                      : `Full Amount (${formatCurrency(targetRemaining, claimTarget.currency)})`}
                  </button>
                  <button
                    type="button"
                    className={`usp-seg-btn ${claimType === 'split' ? 'active' : ''}`}
                    onClick={() => {
                      setClaimType('split')
                      setClaimModalError(null)
                      if (!canSplitHalf) setSplitOption('custom')
                    }}
                    disabled={claiming || targetRemaining < 0.02}
                  >
                    Split Share
                  </button>
                </div>

                {claimType === 'split' && (
                  <div className="usp-split-panel">
                    <div className="usp-split-options">
                      <button
                        type="button"
                        className={`usp-split-chip ${splitOption === 'half' ? 'active' : ''}`}
                        onClick={() => {
                          setSplitOption('half')
                          setClaimModalError(null)
                        }}
                        disabled={claiming || !canSplitHalf}
                      >
                        <span className="usp-split-chip-title">50 / 50 Split</span>
                        <span className="usp-split-chip-sub">
                          {formatCurrency(targetHalfAmount, claimTarget.currency)} each
                        </span>
                      </button>

                      <button
                        type="button"
                        className={`usp-split-chip ${splitOption === 'custom' ? 'active' : ''}`}
                        onClick={() => {
                          setSplitOption('custom')
                          setClaimModalError(null)
                        }}
                        disabled={claiming}
                      >
                        <span className="usp-split-chip-title">Custom Amount</span>
                        <span className="usp-split-chip-sub">Enter your share</span>
                      </button>
                    </div>

                    {splitOption === 'custom' && (
                      <div className="usp-custom-input-wrap">
                        <div className="usp-currency-input">
                          <DollarSign size={14} style={{ color: 'var(--apple-text-secondary)', flexShrink: 0 }} />
                          <input
                            type="number"
                            inputMode="decimal"
                            step="0.01"
                            min="0.01"
                            max={targetRemaining}
                            placeholder={`0.01 – ${targetRemaining.toFixed(2)}`}
                            value={customAmount}
                            onChange={(e) => {
                              setCustomAmount(e.target.value)
                              setClaimModalError(null)
                            }}
                            disabled={claiming}
                            className="usp-custom-input"
                            autoFocus
                          />
                        </div>
                        {customAmount && !customValidation.valid && (
                          <div className="usp-custom-error">{customValidation.error}</div>
                        )}
                      </div>
                    )}

                    <div className="usp-split-breakdown">
                      <div className="usp-split-breakdown-row">
                        <span>Your Share</span>
                        <strong style={{ color: '#10b981' }}>
                          {formatCurrency(previewClaimAmount, claimTarget.currency)}
                        </strong>
                      </div>
                      <div className="usp-split-breakdown-row">
                        <span>Remaining for Teammate</span>
                        <strong style={{ color: previewRemainingAfter > 0 ? '#f59e0b' : 'var(--apple-text-secondary)' }}>
                          {formatCurrency(previewRemainingAfter, claimTarget.currency)}
                        </strong>
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* Team Selector */}
              <div className="usp-field">
                <label className="usp-field-label">
                  <Users size={13} />
                  <span>Team</span>
                </label>
                {assignedTeams.length === 0 ? (
                  <div className="usp-field-warning">
                    No team is assigned to your profile. Please contact an administrator before claiming.
                  </div>
                ) : assignedTeams.length === 1 ? (
                  <div className="usp-field-readonly">
                    {assignedTeams[0].name}
                  </div>
                ) : (
                  <select
                    value={claimTeamId}
                    onChange={(e) => setClaimTeamId(e.target.value)}
                    className="usp-field-select"
                    disabled={claiming}
                    required
                  >
                    {assignedTeams.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name} ({t.roleLabel})
                      </option>
                    ))}
                  </select>
                )}
              </div>

              {/* Source Selector */}
              <div className="usp-field">
                <label className="usp-field-label">
                  <Link2 size={13} />
                  <span>Lead Source</span>
                </label>
                <select
                  value={claimSource}
                  onChange={(e) => setClaimSource(e.target.value)}
                  className="usp-field-select"
                  disabled={claiming}
                  required
                >
                  {SOURCE_OPTIONS.map((opt) => (
                    <option key={opt} value={opt}>{opt}</option>
                  ))}
                </select>
              </div>

              {/* Lock Warning */}
              <div className="usp-claim-warning">
                <Lock size={14} style={{ flexShrink: 0, marginTop: '2px' }} />
                <span>
                  {previewRemainingAfter > 0 ? (
                    <>
                      Your <strong>{formatCurrency(previewClaimAmount, claimTarget.currency)}</strong> share will be locked as <strong>Stripe Verified</strong> revenue. The remaining <strong>{formatCurrency(previewRemainingAfter, claimTarget.currency)}</strong> stays open for a teammate to claim within the 7-day window. Only an Admin can reverse mistakes.
                    </>
                  ) : (
                    <>
                      Once claimed, this payment will be locked to your account as <strong>Stripe Verified</strong> revenue. Users cannot edit or unclaim it — only an Admin can reverse mistakes.
                    </>
                  )}
                </span>
              </div>

              {claimModalError && (
                <div className="usp-alert-toast" style={{ marginBottom: 0 }} role="alert">
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <AlertTriangle size={15} style={{ flexShrink: 0 }} />
                    <span>{claimModalError}</span>
                  </div>
                </div>
              )}

              <div className="usp-modal-actions">
                <button
                  type="button"
                  className="usp-btn-secondary"
                  onClick={closeClaimModal}
                  disabled={claiming}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="usp-btn-confirm"
                  disabled={
                    claiming ||
                    assignedTeams.length === 0 ||
                    previewClaimAmount < 0.01 ||
                    (claimType === 'split' && splitOption === 'custom' && !customValidation.valid)
                  }
                >
                  <CheckCircle2 size={15} />
                  <span>
                    {claiming
                      ? 'Claiming...'
                      : `Confirm & Claim ${formatCurrency(previewClaimAmount, claimTarget.currency)}`}
                  </span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  )
}
