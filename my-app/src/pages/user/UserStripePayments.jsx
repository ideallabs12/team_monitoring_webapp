import { useEffect, useState, useMemo, useRef, useCallback } from 'react'
import { supabase } from '../../supabaseClient'
import {
  ShieldCheck,
  ShieldAlert,
  Eye,
  EyeOff,
  Lock,
  Clock,
  RefreshCw,
  CreditCard,
  Flame,
  AlertTriangle
} from 'lucide-react'
import './UserStripePayments.css'

const REVEAL_DURATION_SEC = 25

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
 * Renders ONLY customer_name and amount onto an HTML5 Canvas with a diagonal
 * viewer watermark so there is no selectable DOM text to copy or inspect.
 */
function SecurePaymentCanvas({ customerName, amount, currency, viewerLabel }) {
  const canvasRef = useRef(null)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const dpr = window.devicePixelRatio || 2
    const rect = canvas.getBoundingClientRect()
    const width = Math.max(320, Math.round(rect.width || 400))
    const height = Math.round(rect.height || 210)

    canvas.width = width * dpr
    canvas.height = height * dpr
    ctx.scale(dpr, dpr)

    const isDark = document.documentElement.getAttribute('data-theme') === 'dark'

    // Background gradient
    const bgGrad = ctx.createLinearGradient(0, 0, width, height)
    if (isDark) {
      bgGrad.addColorStop(0, '#0f172a')
      bgGrad.addColorStop(1, '#1e293b')
    } else {
      bgGrad.addColorStop(0, '#f8fafc')
      bgGrad.addColorStop(1, '#eff6ff')
    }
    ctx.fillStyle = bgGrad
    ctx.fillRect(0, 0, width, height)

    // Subtle diagonal viewer watermark (traceable if photographed)
    const stamp = `${viewerLabel} · ${new Date().toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' })}`
    ctx.save()
    ctx.translate(width / 2, height / 2)
    ctx.rotate(-Math.PI / 7)
    ctx.font = '600 11px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif'
    ctx.fillStyle = isDark ? 'rgba(148, 163, 184, 0.13)' : 'rgba(30, 41, 59, 0.08)'
    ctx.textAlign = 'center'
    for (let y = -160; y <= 160; y += 44) {
      for (let x = -220; x <= 220; x += 210) {
        ctx.fillText(stamp, x, y)
      }
    }
    ctx.restore()

    // Label: CUSTOMER NAME
    ctx.textAlign = 'center'
    ctx.font = '700 11px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif'
    ctx.fillStyle = isDark ? '#94a3b8' : '#64748b'
    ctx.fillText('CUSTOMER NAME', width / 2, 54)

    // Value: Customer Name (auto-shrink if long)
    const displayName = (customerName || 'Unnamed Customer').trim()
    let nameFontSize = 22
    ctx.font = `700 ${nameFontSize}px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`
    while (ctx.measureText(displayName).width > width - 48 && nameFontSize > 14) {
      nameFontSize -= 1
      ctx.font = `700 ${nameFontSize}px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`
    }
    ctx.fillStyle = isDark ? '#f8fafc' : '#0f172a'
    ctx.fillText(displayName, width / 2, 84)

    // Divider line
    ctx.strokeStyle = isDark ? 'rgba(148, 163, 184, 0.2)' : 'rgba(15, 23, 42, 0.1)'
    ctx.lineWidth = 1
    ctx.beginPath()
    ctx.moveTo(44, 108)
    ctx.lineTo(width - 44, 108)
    ctx.stroke()

    // Label: PAYMENT AMOUNT
    ctx.font = '700 11px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif'
    ctx.fillStyle = isDark ? '#94a3b8' : '#64748b'
    ctx.fillText('PAYMENT AMOUNT', width / 2, 134)

    // Value: Amount
    ctx.font = '800 32px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif'
    ctx.fillStyle = '#10b981'
    ctx.fillText(formatCurrency(amount, currency), width / 2, 174)
  }, [customerName, amount, currency, viewerLabel])

  return (
    <canvas
      ref={canvasRef}
      className="usp-secure-canvas"
      aria-label="Protected payment details"
    />
  )
}

export default function UserStripePayments({ user }) {
  const [payments, setPayments] = useState([])
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [rpcMissing, setRpcMissing] = useState(false)
  const [errorMsg, setErrorMsg] = useState(null)
  const [filterStatus, setFilterStatus] = useState('all') // 'all' | 'unopened' | 'viewed'

  // Ephemeral View-Once reveal state (wiped immediately on close, expiry, blur, or capture attempt)
  const [revealingId, setRevealingId] = useState(null)
  const [activeReveal, setActiveReveal] = useState(null) // { transactionId, customerName, amount, currency, paidAt }
  const [secondsLeft, setSecondsLeft] = useState(REVEAL_DURATION_SEC)

  // Anti-screenshot & privacy shield state
  const [privacyShieldActive, setPrivacyShieldActive] = useState(false)
  const [securityWarning, setSecurityWarning] = useState(null)
  const warningTimerRef = useRef(null)

  const viewerLabel = user?.email || 'Protected Session'

  const triggerSecurityBlock = useCallback((reason) => {
    // Immediately burn any open View-Once reveal from memory
    setActiveReveal(null)
    setPrivacyShieldActive(true)
    setSecurityWarning(reason || 'Screenshots, copying, printing, and developer tools are blocked on this page.')

    // Best-effort clipboard wipe for PrintScreen attempts
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        navigator.clipboard.writeText('').catch(() => {})
      }
    } catch {
      // ignore
    }

    // Best-effort audit log of blocked attempt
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
    loadRecentPayments(false)
  }, [loadRecentPayments])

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
      if (document.hidden) {
        setActiveReveal(null)
        setPrivacyShieldActive(true)
      } else {
        setPrivacyShieldActive(false)
      }
    }

    const handleWindowBlur = () => {
      // Instant blackout when Snipping Tool (Win+Shift+S) or another app takes focus
      setActiveReveal(null)
      setPrivacyShieldActive(true)
    }

    const handleWindowFocus = () => {
      setPrivacyShieldActive(false)
    }

    const handleKeyEvent = (e) => {
      const key = (e.key || '').toLowerCase()
      const isMod = e.ctrlKey || e.metaKey

      // PrintScreen (Windows / Linux)
      if (key === 'printscreen' || e.keyCode === 44) {
        e.preventDefault()
        e.stopPropagation()
        triggerSecurityBlock('Screenshot attempt detected (PrintScreen). View cleared.')
        return
      }

      // macOS Cmd+Shift+3 / 4 / 5 or Windows/Browser Ctrl/Cmd+Shift+S
      if (isMod && e.shiftKey && ['3', '4', '5', 's', 'i', 'j', 'c'].includes(key)) {
        e.preventDefault()
        e.stopPropagation()
        triggerSecurityBlock('Screen capture and inspector shortcuts are disabled on this page.')
        return
      }

      // Print, Save, Copy, Cut, View-Source, DevTools F12
      if ((isMod && ['p', 's', 'c', 'x', 'u'].includes(key)) || key === 'f12') {
        e.preventDefault()
        e.stopPropagation()
        triggerSecurityBlock('Copying, saving, printing, and developer tools are blocked on this page.')
      }
    }

    const handleBeforePrint = () => {
      setActiveReveal(null)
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

  // Auto-burn countdown timer when a View-Once payment is open
  useEffect(() => {
    if (!activeReveal) return
    setSecondsLeft(REVEAL_DURATION_SEC)

    const interval = setInterval(() => {
      setSecondsLeft((prev) => {
        if (prev <= 1) {
          clearInterval(interval)
          setActiveReveal(null)
          return 0
        }
        return prev - 1
      })
    }, 1000)

    return () => clearInterval(interval)
  }, [activeReveal])

  const handleViewOnce = async (transactionId) => {
    if (revealingId || activeReveal) return
    setRevealingId(transactionId)
    setErrorMsg(null)

    try {
      const { data, error } = await supabase.rpc('reveal_stripe_payment_once', {
        p_transaction_id: transactionId
      })
      if (error) throw error

      const row = Array.isArray(data) ? data[0] : data
      if (!row) {
        throw new Error('Payment is no longer available.')
      }

      // Immediately lock this row in local state
      const nowIso = row.viewed_at || new Date().toISOString()
      setPayments((prev) =>
        prev.map((p) =>
          p.transaction_id === transactionId
            ? { ...p, has_viewed: true, viewed_at: nowIso }
            : p
        )
      )

      if (row.already_viewed) {
        setSecurityWarning('This payment has already been viewed once and is permanently locked.')
        return
      }

      setActiveReveal({
        transactionId,
        customerName: row.customer_name || 'Unnamed Customer',
        amount: row.amount,
        currency: row.currency || 'USD',
        paidAt: row.paid_at
      })
    } catch (err) {
      console.error('Error revealing payment:', err)
      setErrorMsg(err.message || 'Could not reveal payment details.')
    } finally {
      setRevealingId(null)
    }
  }

  const handleBurnReveal = () => {
    setActiveReveal(null)
  }

  const stats = useMemo(() => {
    const total = payments.length
    const viewed = payments.filter((p) => p.has_viewed).length
    const unopened = total - viewed
    return { total, viewed, unopened }
  }, [payments])

  const filteredPayments = useMemo(() => {
    if (filterStatus === 'unopened') return payments.filter((p) => !p.has_viewed)
    if (filterStatus === 'viewed') return payments.filter((p) => p.has_viewed)
    return payments
  }, [payments, filterStatus])

  const blockEvent = (e) => {
    e.preventDefault()
    e.stopPropagation()
  }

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
            Payment details are automatically hidden when the window loses focus or a capture shortcut is pressed. Click anywhere to return.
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
            Last 3 days only · View-once protected · Displays customer name &amp; amount only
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

      {/* ── Security Warning Banner (when screenshot/copy/print is blocked) ── */}
      {securityWarning && (
        <div className="usp-alert-toast" role="alert">
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <AlertTriangle size={16} style={{ flexShrink: 0 }} />
            <span>{securityWarning}</span>
          </div>
        </div>
      )}

      {/* ── Security Policy Notice ── */}
      <div className="usp-notice-bar">
        <Lock size={17} style={{ color: 'var(--apple-accent-blue)', marginTop: '2px', flexShrink: 0 }} />
        <div>
          <strong style={{ color: 'var(--apple-text-primary)' }}>Strict View-Once Security:</strong>{' '}
          Each payment from the <strong>last 3 days</strong> can be revealed <strong>only once</strong> for{' '}
          <strong>{REVEAL_DURATION_SEC} seconds</strong> and displays only the <strong>customer name</strong> and{' '}
          <strong>amount</strong>. Switching tabs, losing window focus, or attempting screenshots will immediately hide and lock the view.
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
            Secure View-Once Setup Required
          </h3>
          <p style={{ margin: '0 auto', maxWidth: '500px', fontSize: '0.85rem', color: 'var(--apple-text-secondary)', lineHeight: 1.55 }}>
            An administrator needs to run <code>setup_user_stripe_view_once.sql</code> in the Supabase SQL Editor to enable the server-enforced 3-day view-once RPCs.
          </p>
        </div>
      ) : (
        <>
          {/* ── Summary KPIs ── */}
          <div className="usp-kpi-grid">
            <div className="usp-kpi-card">
              <div>
                <div className="usp-kpi-label">Last 3 Days</div>
                <div className="usp-kpi-value">{stats.total}</div>
              </div>
              <div className="usp-kpi-icon" style={{ background: 'rgba(59, 130, 246, 0.12)', color: '#3b82f6' }}>
                <Clock size={19} />
              </div>
            </div>

            <div className="usp-kpi-card">
              <div>
                <div className="usp-kpi-label">Available to View</div>
                <div className="usp-kpi-value" style={{ color: '#10b981' }}>{stats.unopened}</div>
              </div>
              <div className="usp-kpi-icon" style={{ background: 'rgba(16, 185, 129, 0.12)', color: '#10b981' }}>
                <Eye size={19} />
              </div>
            </div>

            <div className="usp-kpi-card">
              <div>
                <div className="usp-kpi-label">Already Opened</div>
                <div className="usp-kpi-value" style={{ color: 'var(--apple-text-secondary)' }}>{stats.viewed}</div>
              </div>
              <div className="usp-kpi-icon" style={{ background: 'rgba(100, 116, 139, 0.14)', color: '#64748b' }}>
                <Lock size={19} />
              </div>
            </div>
          </div>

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
            <div className="usp-list-header">
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <ShieldCheck size={16} style={{ color: 'var(--apple-accent-blue)' }} />
                <span style={{ fontWeight: 700, fontSize: '0.94rem', color: 'var(--apple-text-primary)' }}>
                  Payments (Last 72 Hours)
                </span>
              </div>

              <div className="usp-filter-tabs">
                {[
                  { key: 'all', label: `All (${stats.total})` },
                  { key: 'unopened', label: `Unopened (${stats.unopened})` },
                  { key: 'viewed', label: `Viewed (${stats.viewed})` }
                ].map((tab) => (
                  <button
                    key={tab.key}
                    type="button"
                    className={`usp-filter-tab ${filterStatus === tab.key ? 'active' : ''}`}
                    onClick={() => setFilterStatus(tab.key)}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            </div>

            {loading ? (
              <div style={{ padding: '44px 20px', textAlign: 'center', color: 'var(--apple-text-secondary)', fontSize: '0.88rem' }}>
                Loading protected payments...
              </div>
            ) : filteredPayments.length === 0 ? (
              <div style={{ padding: '44px 20px', textAlign: 'center', color: 'var(--apple-text-secondary)', fontSize: '0.88rem' }}>
                {payments.length === 0
                  ? 'No Stripe payments recorded in the last 3 days.'
                  : filterStatus === 'unopened'
                    ? 'You have already opened all payments from the last 3 days.'
                    : 'No viewed payments yet.'}
              </div>
            ) : (
              <div>
                {filteredPayments.map((p, idx) => {
                  const { label, relative } = formatPaymentTime(p.paid_at)
                  const isViewed = Boolean(p.has_viewed)
                  const isRevealing = revealingId === p.transaction_id

                  return (
                    <div key={p.transaction_id} className="usp-row">
                      <div className="usp-row-left">
                        <div
                          className="usp-row-icon"
                          style={{
                            background: isViewed ? 'rgba(100, 116, 139, 0.12)' : 'rgba(59, 130, 246, 0.12)',
                            color: isViewed ? '#64748b' : '#3b82f6'
                          }}
                        >
                          {isViewed ? <EyeOff size={17} /> : <Lock size={17} />}
                        </div>

                        <div style={{ minWidth: 0 }}>
                          <div className="usp-masked-bars">
                            <span className={`usp-masked-pill ${isViewed ? 'viewed' : ''}`}>
                              Payment #{filteredPayments.length - idx}
                            </span>
                            <span
                              style={{
                                fontSize: '0.72rem',
                                fontWeight: 700,
                                padding: '2px 8px',
                                borderRadius: '999px',
                                background: isViewed ? 'rgba(100, 116, 139, 0.12)' : 'rgba(16, 185, 129, 0.12)',
                                color: isViewed ? '#64748b' : '#10b981'
                              }}
                            >
                              {isViewed ? 'Viewed Once' : 'Hidden · View Once'}
                            </span>
                          </div>

                          <div className="usp-row-meta">
                            <span>{label}</span>
                            <span>·</span>
                            <span>{relative}</span>
                            {isViewed && p.viewed_at && (
                              <>
                                <span>·</span>
                                <span>Opened {formatPaymentTime(p.viewed_at).relative}</span>
                              </>
                            )}
                          </div>
                        </div>
                      </div>

                      {isViewed ? (
                        <span className="usp-locked-badge">
                          <Lock size={13} />
                          <span>Opened</span>
                        </span>
                      ) : (
                        <button
                          type="button"
                          className="usp-view-btn"
                          onClick={() => handleViewOnce(p.transaction_id)}
                          disabled={Boolean(revealingId)}
                        >
                          <Eye size={14} />
                          <span>{isRevealing ? 'Opening...' : 'View Once'}</span>
                        </button>
                      )}
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        </>
      )}

      {/* ── Ephemeral View-Once Reveal Modal (Canvas-Rendered Name & Amount Only) ── */}
      {activeReveal && !privacyShieldActive && (
        <div
          className="usp-modal-backdrop"
          onContextMenu={blockEvent}
          onCopy={blockEvent}
        >
          <div className="usp-modal-card">
            <div className="usp-modal-header">
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <ShieldCheck size={17} style={{ color: '#10b981' }} />
                <span style={{ fontWeight: 700, fontSize: '0.94rem', color: 'var(--apple-text-primary)' }}>
                  View-Once Payment
                </span>
              </div>

              <span className={`usp-countdown-pill ${secondsLeft <= 5 ? 'urgent' : ''}`}>
                <Clock size={13} />
                <span>Closes in {secondsLeft}s</span>
              </span>
            </div>

            <div className="usp-timer-track">
              <div
                className={`usp-timer-fill ${secondsLeft <= 5 ? 'urgent' : ''}`}
                style={{ width: `${(secondsLeft / REVEAL_DURATION_SEC) * 100}%` }}
              />
            </div>

            <div className="usp-canvas-shell">
              <SecurePaymentCanvas
                customerName={activeReveal.customerName}
                amount={activeReveal.amount}
                currency={activeReveal.currency}
                viewerLabel={viewerLabel}
              />

              <div style={{ fontSize: '0.76rem', color: 'var(--apple-text-secondary)', textAlign: 'center', lineHeight: 1.45 }}>
                Watermarked for <strong>{viewerLabel}</strong>. Once closed or expired, this payment cannot be viewed again.
              </div>
            </div>

            <div className="usp-modal-footer">
              <button
                type="button"
                className="usp-burn-btn"
                onClick={handleBurnReveal}
              >
                <Flame size={16} />
                <span>Close &amp; Lock Permanently</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
