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
  Link2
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

  const openClaimModal = (payment) => {
    setClaimModalError(null)
    setClaimSource('Instagram')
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

  const handleConfirmClaim = async (e) => {
    e.preventDefault()
    if (!claimTarget || claiming) return

    if (!claimTeamId) {
      setClaimModalError('No team is assigned to your profile. Please contact an administrator.')
      return
    }

    setClaiming(true)
    setClaimModalError(null)
    setSuccessMsg(null)

    try {
      const { data, error } = await supabase.rpc('claim_stripe_payment', {
        p_transaction_id: claimTarget.transaction_id,
        p_team_id: claimTeamId,
        p_source: claimSource
      })

      if (error) throw error

      const row = Array.isArray(data) ? data[0] : data
      const claimedAmount = formatCurrency(row?.amount ?? claimTarget.amount, claimTarget.currency)
      const speaker = row?.customer_name || claimTarget.customer_name || 'Unnamed Speaker'
      const period = deriveRevenuePeriodFromPaidAt(claimTarget.paid_at)

      setClaimTarget(null)
      setSuccessMsg(
        `Claimed ${claimedAmount} for ${speaker} — logged to ${period.monthLabel} (Week ${row?.week_number ?? period.weekNumber}) as Stripe Verified revenue.`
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
      // Refresh list in case someone else claimed it just before us
      if (err.message?.toLowerCase().includes('already been claimed')) {
        loadRecentPayments(true)
      }
    } finally {
      setClaiming(false)
    }
  }

  const counts = useMemo(() => {
    const all = payments.length
    const unclaimed = payments.filter((p) => !p.is_claimed).length
    const mine = payments.filter((p) => p.claimed_by_me).length
    return { all, unclaimed, mine }
  }, [payments])

  const filteredPayments = useMemo(() => {
    let list = payments
    if (filterTab === 'unclaimed') list = list.filter((p) => !p.is_claimed)
    else if (filterTab === 'mine') list = list.filter((p) => p.claimed_by_me)

    const q = searchQuery.trim().toLowerCase()
    if (!q) return list
    return list.filter((p) =>
      String(p.customer_name || '').toLowerCase().includes(q) ||
      String(p.claimed_by_name || '').toLowerCase().includes(q)
    )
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
                    { key: 'unclaimed', label: `Unclaimed (${counts.unclaimed})` },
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
                  const isClaimed = Boolean(p.is_claimed)
                  const claimedByMe = Boolean(p.claimed_by_me)

                  return (
                    <div key={p.transaction_id} className="usp-row">
                      <div className="usp-row-left">
                        <div className={`usp-row-icon ${isClaimed ? 'claimed' : ''}`}>
                          {claimedByMe ? <CheckCircle2 size={17} /> : <User size={17} />}
                        </div>

                        <div style={{ minWidth: 0 }}>
                          <div className="usp-speaker-name">{speakerName}</div>
                          <div className="usp-row-meta">
                            <span>{label}</span>
                            {relative && (
                              <>
                                <span>·</span>
                                <span>{relative}</span>
                              </>
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="usp-row-right">
                        <div className="usp-amount">
                          {formatCurrency(p.amount, p.currency)}
                        </div>

                        {claimedByMe ? (
                          <span className="usp-claimed-me-badge">
                            <CheckCircle2 size={13} />
                            <span>Claimed by You</span>
                          </span>
                        ) : isClaimed ? (
                          <span className="usp-claimed-other-badge" title={`Claimed by ${p.claimed_by_name || 'Team Member'}`}>
                            <Lock size={12} />
                            <span>Claimed by {p.claimed_by_name || 'Team Member'}</span>
                          </span>
                        ) : (
                          <button
                            type="button"
                            className="usp-claim-btn"
                            onClick={() => openClaimModal(p)}
                            disabled={!hasRevenueLogging}
                            title={!hasRevenueLogging ? 'Revenue logging is disabled for your account' : 'Claim this payment as your revenue'}
                          >
                            <Sparkles size={13} />
                            <span>Claim</span>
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
                    <div className="usp-claim-label">Amount</div>
                    <div className="usp-claim-amount">
                      {formatCurrency(claimTarget.amount, claimTarget.currency)}
                    </div>
                  </div>
                </div>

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
                  Once claimed, this payment will be locked to your account as <strong>Stripe Verified</strong> revenue. Users cannot edit or unclaim it — only an Admin can reverse mistakes.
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
                  disabled={claiming || assignedTeams.length === 0}
                >
                  <CheckCircle2 size={15} />
                  <span>{claiming ? 'Claiming...' : 'Confirm & Claim Revenue'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  )
}
