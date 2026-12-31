import { useEffect, useState, useMemo } from 'react'
import { supabase } from '../../supabaseClient'
import { getLastNMonths, toRevenueMonthString, formatRevenueMonth, formatRevenueMonthShort, normalizeMonth, filterRevenuesByPeriod, sumRevenues, getAvailableYears, MONTH_NAMES } from '../../utils/revenueUtils'
import AverageRevenueChart from '../../components/charts/AverageRevenueChart'
import { BarChart, Bar, XAxis, Tooltip as RechartsTooltip, ResponsiveContainer, Cell, PieChart, Pie } from 'recharts'
import { DollarSign, CreditCard, ShieldCheck, ArrowRight, Clock } from 'lucide-react'
import { Link } from 'react-router-dom'
import RevenueHistoryTab from './RevenueHistory'

let revenueCache = {
  userId: null,
  revenues: [],
  teams: [],
  allTeams: []
}

export default function UserRevenue({ user, isAdminView }) {
  const [revenues, setRevenues] = useState(revenueCache.userId === user?.id ? revenueCache.revenues : [])
  const [teams, setTeams] = useState(revenueCache.userId === user?.id ? revenueCache.teams : [])
  const [loading, setLoading] = useState(revenueCache.userId !== user?.id)
  const [accessDenied, setAccessDenied] = useState(false)
  const [activeTab, setActiveTab] = useState('overview') // 'overview' | 'history'

  // Filter state
  const [periodFilter, setPeriodFilter] = useState(12) // default: last 12 months

  const [historyYear, setHistoryYear] = useState(new Date().getFullYear())
  const [historyMonth, setHistoryMonth] = useState(new Date().getMonth()) // 0-indexed
  const [isAllTime, setIsAllTime] = useState(isAdminView ? true : false)

  const [allTeams, setAllTeams] = useState(revenueCache.userId === user?.id ? revenueCache.allTeams : [])

  useEffect(() => {
    if (user) loadData()
  }, [user])

  async function loadData() {
    try {
      const [profileRes, allTeamsRes, revDataRes] = await Promise.all([
        supabase.from('profiles').select('team_id, secondary_team_id, has_revenue_logging').eq('id', user.id).single(),
        supabase.from('teams').select('*'),
        supabase.from('monthly_revenues').select('*, teams(name)').eq('user_id', user.id).order('revenue_month', { ascending: false })
      ])

      setAllTeams(allTeamsRes.data || [])

      if (profileRes.data?.has_revenue_logging === false) {
        setAccessDenied(true)
        setLoading(false)
        return
      }

      const assignedTeams = []
      if (profileRes.data?.team_id) {
        const userTeam = allTeamsRes.data?.find(t => t.id === profileRes.data.team_id)
        if (userTeam) assignedTeams.push({ ...userTeam, label: 'Primary Team' })
      }
      if (profileRes.data?.secondary_team_id) {
        const secTeam = allTeamsRes.data?.find(t => t.id === profileRes.data.secondary_team_id)
        if (secTeam) assignedTeams.push({ ...secTeam, label: 'Secondary Team' })
      }

      const revData = revDataRes.data || []

      setRevenues(revData)
      setTeams(assignedTeams)
      setAllTeams(allTeamsRes.data || [])

      revenueCache = {
        userId: user.id,
        revenues: revData,
        teams: assignedTeams,
        allTeams: allTeamsRes.data || []
      }

    } catch (error) {
      console.error('Error loading revenue data:', error)
    } finally {
      setLoading(false)
    }
  }

  // Computed values
  const filteredRevenues = useMemo(
    () => filterRevenuesByPeriod(revenues, periodFilter),
    [revenues, periodFilter]
  )
  const filteredTotal = useMemo(() => sumRevenues(filteredRevenues), [filteredRevenues])
  const allTimeTotal = useMemo(() => sumRevenues(revenues), [revenues])
  const last12Total = useMemo(() => sumRevenues(filterRevenuesByPeriod(revenues, 12)), [revenues])

  const uniqueTeamIds = useMemo(() => {
    const currentTeamIds = teams.map(t => t.id)
    const revTeamIds = revenues.map(r => r.team_id)
    return [...new Set([...currentTeamIds, ...revTeamIds])]
  }, [teams, revenues])

  // Generate the last 12 months for the breakdown grid
  const last12Months = useMemo(() => getLastNMonths(12), [])

  const [breakdownPeriod, setBreakdownPeriod] = useState(6) // default: 6 months

  const breakdownMonths = useMemo(() => {
    if (breakdownPeriod > 0) {
      return getLastNMonths(breakdownPeriod)
    } else {
      // All time: generate all months from the current month going back to the earliest month in revenues
      const now = new Date()
      const currentMonthStr = toRevenueMonthString(now.getFullYear(), now.getMonth())

      if (revenues.length === 0) {
        return [currentMonthStr]
      }

      // Find the earliest month in revenues
      let earliestMonthStr = currentMonthStr
      for (const r of revenues) {
        const rMonth = normalizeMonth(r.revenue_month)
        if (rMonth && rMonth < earliestMonthStr) {
          earliestMonthStr = rMonth
        }
      }

      // Generate all months from currentMonthStr back to earliestMonthStr
      const months = []
      const [earliestY, earliestM] = earliestMonthStr.split('-').map(Number)

      let tempDate = new Date(now.getFullYear(), now.getMonth(), 1)
      const earliestDate = new Date(earliestY, earliestM - 1, 1)

      // Safety check to prevent infinite loops
      let loopCount = 0
      while (tempDate >= earliestDate && loopCount < 500) {
        months.push(toRevenueMonthString(tempDate.getFullYear(), tempDate.getMonth()))
        tempDate.setMonth(tempDate.getMonth() - 1)
        loopCount++
      }

      return months
    }
  }, [revenues, breakdownPeriod])

  const selectedHistoryMonth = useMemo(() => toRevenueMonthString(historyYear, historyMonth), [historyYear, historyMonth])

  const selectedMonthRevenues = useMemo(() => {
    if (isAllTime) return revenues
    if (!selectedHistoryMonth) return []
    return revenues.filter(r => normalizeMonth(r.revenue_month) === selectedHistoryMonth)
  }, [revenues, selectedHistoryMonth, isAllTime])

  const selectedMonthTotal = useMemo(() => {
    return sumRevenues(selectedMonthRevenues)
  }, [selectedMonthRevenues])

  // Calculate Weekly Breakdown
  const weeklyData = useMemo(() => {
    if (isAllTime) return []
    const hasWeekly = selectedMonthRevenues.some(r => r.week_number !== null)
    if (!hasWeekly) return []

    const weeks = [
      { name: 'Week 1', amount: 0 },
      { name: 'Week 2', amount: 0 },
      { name: 'Week 3', amount: 0 },
      { name: 'Week 4', amount: 0 }
    ]

    selectedMonthRevenues.forEach(r => {
      if (r.week_number >= 1 && r.week_number <= 4) {
        weeks[r.week_number - 1].amount += Number(r.amount)
      }
    })
    return weeks
  }, [selectedMonthRevenues, isAllTime])

  // Calculate Source Breakdown
  const sourceData = useMemo(() => {
    if (isAllTime) return []
    const sources = {}
    let hasSourceData = false
    selectedMonthRevenues.forEach(r => {
      if (r.source) {
        hasSourceData = true
        const s = r.source === 'UNKNOWN' ? 'Unknown' : r.source
        sources[s] = (sources[s] || 0) + Number(r.amount)
      }
    })

    if (!hasSourceData) return []
    return Object.entries(sources).map(([name, value]) => ({ name, value })).sort((a, b) => b.value - a.value)
  }, [selectedMonthRevenues, isAllTime])



  if (loading) return <div style={{ color: '#fff', padding: '40px', textAlign: 'center' }}>Loading revenue data...</div>

  if (accessDenied) {
    return (
      <div className="apple-page-container" style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', minHeight: '50vh', animation: 'fadeIn 0.4s var(--apple-ease)' }}>
        <div style={{ textAlign: 'center' }}>
          <div style={{ fontSize: '3rem', marginBottom: '16px' }}>🔒</div>
          <h2 className="apple-title-medium">Access Restricted</h2>
          <p style={{ color: 'var(--apple-text-secondary)' }}>Revenue logging is not enabled for your account.</p>
        </div>
      </div>
    )
  }


  return (
    <div style={{ animation: 'fadeIn 0.4s var(--apple-ease)' }}>
      {/* Premium Header */}
      <div style={{ marginBottom: 'clamp(24px, 5vw, 40px)' }}>
        <div className="apple-kicker">Revenue Tracking</div>
        <h1 className="apple-title-large">
          {isAdminView ? 'Revenue Details' : 'My Revenue'}
        </h1>
        {!isAdminView && (
          <p className="apple-lead">
            Track and audit your verified monthly revenue contributions across active teams.
          </p>
        )}
      </div>

      {/* Sub-Nav Bar */}
      {!isAdminView && (() => {
        const tabs = [
          { key: 'overview', label: 'Overview', shortLabel: 'Overview', icon: <DollarSign size={18} />, color: '#60a5fa', bg: 'rgba(59, 130, 246, 0.18)', border: 'rgba(59, 130, 246, 0.35)', glow: 'rgba(59, 130, 246, 0.15)' },
          { key: 'history', label: 'History & Audit', shortLabel: 'History', icon: <Clock size={18} />, color: '#34d399', bg: 'rgba(16, 185, 129, 0.18)', border: 'rgba(16, 185, 129, 0.35)', glow: 'rgba(16, 185, 129, 0.15)' }
        ]
        const activeIdx = tabs.findIndex(t => t.key === activeTab)
        const activeColor = tabs[activeIdx]
        return (
          <div className="revenue-subnav-bar">
            <div style={{
              position: 'absolute',
              top: '3px',
              bottom: '3px',
              left: '3px',
              width: `calc((100% - 6px) / ${tabs.length})`,
              borderRadius: '11px',
              background: activeColor.bg,
              border: `1px solid ${activeColor.border}`,
              boxShadow: `0 0 18px ${activeColor.glow}`,
              transform: `translateX(${activeIdx * 100}%)`,
              transition: 'all 0.35s cubic-bezier(0.175, 0.885, 0.32, 1.1)',
              pointerEvents: 'none'
            }} />
            {tabs.map(tab => (
              <button
                key={tab.key}
                type="button"
                onClick={() => setActiveTab(tab.key)}
                className="revenue-subnav-btn"
                style={{
                  fontWeight: activeTab === tab.key ? '700' : '600',
                  color: activeTab === tab.key ? tab.color : 'var(--apple-text-secondary)'
                }}
              >
                {tab.icon}
                <span className="revenue-subnav-desktop-text">{tab.label}</span>
                <span className="revenue-subnav-mobile-text">{tab.shortLabel}</span>
              </button>
            ))}
          </div>
        )
      })()}

      {activeTab === 'history' && (
        <RevenueHistoryTab revenues={revenues} setRevenues={setRevenues} isAdminView={isAdminView} />
      )}

      <div style={{ display: activeTab === 'overview' ? 'block' : 'none' }}>
        {/* ===== STRIPE VERIFIED CLAIM NOTICE ===== */}
        {!isAdminView && (
          <div className="apple-card" style={{
            marginBottom: '28px',
            padding: '20px 24px',
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '16px',
            background: 'linear-gradient(135deg, rgba(16, 185, 129, 0.08), rgba(59, 130, 246, 0.08))',
            border: '1px solid rgba(16, 185, 129, 0.25)'
          }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '14px', minWidth: 0, flex: '1 1 260px' }}>
              <div style={{
                width: '42px', height: '42px', borderRadius: '12px', flexShrink: 0,
                background: 'rgba(16, 185, 129, 0.15)', color: '#10b981',
                display: 'flex', alignItems: 'center', justifyContent: 'center'
              }}>
                <ShieldCheck size={22} />
              </div>
              <div>
                <div style={{ fontWeight: '700', fontSize: '0.98rem', color: 'var(--apple-text-primary)', marginBottom: '3px' }}>
                  Claim Payments via Stripe
                </div>
                <div style={{ fontSize: '0.84rem', color: 'var(--apple-text-secondary)', lineHeight: 1.45 }}>
                  Manual revenue entry has been disabled. Claim your speaker payments directly from <strong>Stripe Payments</strong> to log Stripe Verified revenue.
                </div>
              </div>
            </div>
            <Link
              to="/stripe-payments"
              className="apple-btn apple-btn-primary"
              style={{
                display: 'inline-flex', alignItems: 'center', gap: '8px',
                padding: '10px 18px', borderRadius: '10px', fontSize: '0.88rem',
                fontWeight: '700', textDecoration: 'none', whiteSpace: 'nowrap'
              }}
            >
              <CreditCard size={16} />
              <span>Go to Stripe Payments</span>
              <ArrowRight size={15} />
            </Link>
          </div>
        )}

        {/* ===== SUMMARY CARDS ===== */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 240px), 1fr))', gap: '20px', marginBottom: '32px' }}>

          {/* All-Time Total */}
          <div className="apple-card" style={{
            background: 'linear-gradient(135deg, rgba(48, 213, 200, 0.08), rgba(0, 113, 227, 0.08)) !important',
            border: '1px solid rgba(48, 213, 200, 0.2) !important',
            textAlign: 'center',
            padding: '24px !important'
          }}>
            <h3 style={{ color: 'var(--apple-text-secondary)', fontSize: '0.85rem', fontWeight: '600', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: '8px' }}>All-Time Revenue</h3>
            <div style={{ fontSize: '2.4rem', fontWeight: '700', color: 'var(--apple-accent-green)' }}>
              ${allTimeTotal.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
            </div>
          </div>

          {/* Last 12 Months */}
          <div className="apple-card" style={{
            textAlign: 'center',
            padding: '24px !important'
          }}>
            <h3 style={{ color: 'var(--apple-text-secondary)', fontSize: '0.85rem', fontWeight: '600', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: '8px' }}>Last 12 Months</h3>
            <div style={{ fontSize: '2.4rem', fontWeight: '700', color: 'var(--apple-accent-blue)' }}>
              ${last12Total.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
            </div>
          </div>
        </div>

        <div style={{ marginBottom: '32px' }}>
          <AverageRevenueChart revenues={revenues} title={isAdminView ? "Average Performance Trend" : "My Average Performance Trend"} />
        </div>

        {/* ===== MY TEAMS BREAKDOWN ===== */}
        <div className="apple-card" style={{ marginBottom: '32px' }}>
          <div style={{ textAlign: 'center', marginBottom: '24px' }}>
            <h3 className="apple-title-small" style={{ margin: '0 0 16px 0' }}>My Teams Breakdown</h3>

            <div style={{ display: 'inline-flex', position: 'relative', background: 'var(--apple-bg-secondary)', padding: '4px', borderRadius: '999px', border: '1px solid var(--apple-border)', maxWidth: '100%', overflowX: 'auto', WebkitOverflowScrolling: 'touch' }}>
              {(() => {
                const options = [
                  { label: '3M', value: 3 },
                  { label: '6M', value: 6 },
                  { label: '12M', value: 12 },
                  { label: '24M', value: 24 },
                  { label: 'All Time', value: 0 }
                ];
                const activeIndex = options.findIndex(o => o.value === breakdownPeriod);
                return (
                  <>
                    <div
                      style={{
                        position: 'absolute',
                        top: 4, bottom: 4, left: 4,
                        width: `calc((100% - 8px) / ${options.length})`,
                        background: 'rgba(0, 113, 227, 0.12)',
                        borderRadius: '999px',
                        transform: `translateX(${activeIndex * 100}%)`,
                        transition: 'transform 0.4s cubic-bezier(0.175, 0.885, 0.32, 1.1)'
                      }}
                    />
                    {options.map(opt => (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => setBreakdownPeriod(opt.value)}
                        style={{
                          position: 'relative',
                          zIndex: 1,
                          padding: '6px clamp(8px, 2vw, 18px)',
                          fontSize: 'clamp(0.7rem, 2.5vw, 0.82rem)',
                          fontWeight: breakdownPeriod === opt.value ? '700' : '600',
                          color: breakdownPeriod === opt.value ? 'var(--apple-accent-blue)' : 'var(--text-secondary)',
                          background: 'transparent',
                          border: 'none',
                          cursor: 'pointer',
                          borderRadius: '999px',
                          transition: 'color 0.2s',
                          flex: 1,
                          minWidth: 'clamp(40px, 10vw, 70px)'
                        }}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </>
                )
              })()}
            </div>
          </div>

          {uniqueTeamIds.length > 0 ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>

              {/* Combined Section (Multi-team users) */}
              {uniqueTeamIds.length > 1 && (() => {
                const combinedRevs = filterRevenuesByPeriod(revenues, breakdownPeriod)
                const combinedPeriodTotal = sumRevenues(combinedRevs)
                const combinedMonthMap = {}
                for (const r of combinedRevs) {
                  const mStr = normalizeMonth(r.revenue_month)
                  combinedMonthMap[mStr] = (combinedMonthMap[mStr] || 0) + Number(r.amount)
                }

                return (
                  <div style={{
                    background: 'linear-gradient(135deg, rgba(0, 113, 227, 0.06), rgba(48, 213, 200, 0.06))',
                    border: '1px solid rgba(0, 113, 227, 0.2)',
                    borderRadius: '14px',
                    padding: '20px',
                    boxShadow: '0 4px 20px rgba(0, 113, 227, 0.08)'
                  }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '14px', flexWrap: 'wrap', gap: '8px' }}>
                      <div>
                        <span style={{ fontWeight: '700', color: 'var(--apple-text-primary)', fontSize: '1rem' }}>Combined Performance</span>
                        <span className="apple-badge apple-badge-blue" style={{ marginLeft: '10px', padding: '2px 8px', fontSize: '0.65rem' }}>
                          All Active Teams
                        </span>
                      </div>
                      <span style={{ fontWeight: '800', color: 'var(--apple-accent-blue)', fontSize: '1.15rem' }}>
                        ${combinedPeriodTotal.toLocaleString(undefined, { maximumFractionDigits: 0 })}
                      </span>
                    </div>

                    <div style={{ fontSize: '0.72rem', color: 'var(--apple-text-secondary)', marginBottom: '8px', fontWeight: '600', textTransform: 'uppercase' }}>
                      Monthly Breakdown (Combined)
                    </div>

                    {/* Grid layout of months wrapping into multiple rows */}
                    <div style={{
                      display: 'grid',
                      gridTemplateRows: 'repeat(2, 1fr)',
                      gridAutoFlow: 'column',
                      gap: '8px',
                      width: '100%',
                      overflowX: 'auto',
                      paddingBottom: '8px'
                    }}>
                      {breakdownMonths.map(monthStr => {
                        const amt = combinedMonthMap[monthStr] || 0
                        const monthIdx = Number(monthStr.split('-')[1]) - 1
                        const yearStr = monthStr.split('-')[0]
                        return (
                          <div key={monthStr} style={{
                            background: amt > 0 ? 'rgba(0, 113, 227, 0.08)' : 'rgba(255,255,255,0.015)',
                            border: `1px solid ${amt > 0 ? 'rgba(0, 113, 227, 0.2)' : 'var(--apple-border)'}`,
                            borderRadius: '8px',
                            padding: '8px 4px',
                            textAlign: 'center',
                            minWidth: '85px'
                          }}>
                            <div style={{ fontSize: '0.6rem', color: 'var(--apple-text-secondary)', marginBottom: '2px', fontWeight: '500' }}>
                              {MONTH_NAMES[monthIdx].substring(0, 3)} {yearStr}
                            </div>
                            <div style={{ fontWeight: '700', fontSize: '0.85rem', color: amt > 0 ? 'var(--apple-text-primary)' : 'var(--apple-text-secondary)' }}>
                              ${amt > 0 ? amt.toFixed(0) : 0}
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  </div>
                )
              })()}

              {/* Individual Teams Section */}
              {uniqueTeamIds.map(teamId => {
                const teamObj = allTeams.find(t => t.id === teamId)
                if (!teamObj) return null

                // Determine role: "member" if it's any of the user's active teams, otherwise "former member"
                const isUserTeam = teams.some(t => t.id === teamId)
                const teamRole = isUserTeam ? 'member' : 'former member'

                const teamRevs = revenues.filter(r => r.team_id === teamId)
                const teamPeriodRevs = filterRevenuesByPeriod(teamRevs, breakdownPeriod)
                const teamPeriodTotal = sumRevenues(teamPeriodRevs)

                const teamMonthMap = {}
                for (const r of teamPeriodRevs) {
                  teamMonthMap[normalizeMonth(r.revenue_month)] = (teamMonthMap[normalizeMonth(r.revenue_month)] || 0) + Number(r.amount)
                }

                return (
                  <div key={teamId} style={{
                    background: 'rgba(255, 255, 255, 0.015)',
                    border: '1px solid var(--apple-border)',
                    borderRadius: '12px',
                    padding: '16px'
                  }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px', flexWrap: 'wrap', gap: '8px' }}>
                      <div>
                        <span style={{ fontWeight: '700', color: 'var(--apple-text-primary)', fontSize: '1rem', textTransform: 'capitalize' }}>
                          {uniqueTeamIds.length > 1 ? `${teamObj.name} Performance` : teamObj.name}
                        </span>
                        <span
                          className={
                            teamRole === 'lead'
                              ? 'apple-badge apple-badge-orange'
                              : teamRole === 'former member'
                                ? 'apple-badge apple-badge-red'
                                : 'apple-badge apple-badge-green'
                          }
                          style={{ marginLeft: '8px', padding: '2px 8px', fontSize: '0.65rem', textTransform: 'capitalize' }}
                        >
                          {teamRole}
                        </span>
                      </div>
                      <span style={{ fontWeight: '800', color: 'var(--apple-text-primary)', fontSize: '1.1rem' }}>
                        ${teamPeriodTotal.toLocaleString(undefined, { maximumFractionDigits: 0 })}
                      </span>
                    </div>

                    {/* Grid layout of months wrapping into multiple rows */}
                    <div style={{
                      display: 'grid',
                      gridTemplateRows: 'repeat(2, 1fr)',
                      gridAutoFlow: 'column',
                      gap: '6px',
                      width: '100%',
                      overflowX: 'auto',
                      paddingBottom: '8px'
                    }}>
                      {breakdownMonths.map(monthStr => {
                        const amt = teamMonthMap[monthStr] || 0
                        const monthIdx = Number(monthStr.split('-')[1]) - 1
                        const yearStr = monthStr.split('-')[0]
                        return (
                          <div key={monthStr} style={{
                            background: amt > 0 ? 'rgba(48, 213, 200, 0.06)' : 'rgba(255,255,255,0.015)',
                            border: `1px solid ${amt > 0 ? 'rgba(48, 213, 200, 0.15)' : 'var(--apple-border)'}`,
                            borderRadius: '6px',
                            padding: '6px 2px',
                            textAlign: 'center',
                            minWidth: '80px'
                          }}>
                            <div style={{ fontSize: '0.58rem', color: 'var(--apple-text-secondary)', marginBottom: '2px', fontWeight: '500' }}>
                              {MONTH_NAMES[monthIdx].substring(0, 3)} {yearStr}
                            </div>
                            <div style={{ fontWeight: '700', fontSize: '0.85rem', color: amt > 0 ? 'var(--apple-text-primary)' : 'var(--apple-text-secondary)' }}>
                              ${amt > 0 ? amt.toFixed(0) : 0}
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  </div>
                )
              })}
            </div>
          ) : (
            <p style={{ color: 'var(--apple-text-secondary)', fontStyle: 'italic', margin: 0, fontSize: '0.9rem' }}>
              No assigned team records found.
            </p>
          )}
        </div>

        {/* ===== REVENUE HISTORY ===== */}
        <div className="apple-card">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '24px', flexWrap: 'wrap', gap: '16px' }}>
            <div>
              <h3 className="apple-title-small" style={{ margin: 0 }}>Revenue Contributions Audit</h3>
              <p style={{ color: 'var(--apple-text-secondary)', fontSize: '0.88rem', margin: '4px 0 0 0' }}>
                Select a month and year to view team performance breakdowns.
              </p>
            </div>
            <div style={{ display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap' }}>
              <label style={{
                display: 'flex',
                alignItems: 'center',
                gap: '6px',
                color: '#ffffff',
                fontSize: '0.88rem',
                cursor: 'pointer',
                background: 'rgba(255,255,255,0.04)',
                padding: '8px 14px',
                borderRadius: '12px',
                border: '1px solid var(--apple-border)',
                fontWeight: '500'
              }}>
                <input
                  type="checkbox"
                  checked={isAllTime}
                  onChange={e => setIsAllTime(e.target.checked)}
                  style={{ cursor: 'pointer', accentColor: 'var(--apple-accent)' }}
                />
                All Time
              </label>
              <select
                value={historyMonth}
                onChange={e => setHistoryMonth(Number(e.target.value))}
                disabled={isAllTime}
                className="apple-form-control"
                style={{
                  width: 'auto',
                  padding: '8px 14px !important',
                  fontSize: '0.88rem !important',
                  fontWeight: '600',
                  opacity: isAllTime ? 0.4 : 1,
                  cursor: isAllTime ? 'not-allowed' : 'pointer',
                  borderRadius: '12px !important'
                }}
              >
                {MONTH_NAMES.map((name, idx) => (
                  <option key={idx} value={idx}>{name}</option>
                ))}
              </select>
              <select
                value={historyYear}
                onChange={e => setHistoryYear(Number(e.target.value))}
                disabled={isAllTime}
                className="apple-form-control"
                style={{
                  width: 'auto',
                  padding: '8px 14px !important',
                  fontSize: '0.88rem !important',
                  fontWeight: '600',
                  opacity: isAllTime ? 0.4 : 1,
                  cursor: isAllTime ? 'not-allowed' : 'pointer',
                  borderRadius: '12px !important'
                }}
              >
                {getAvailableYears().map(y => (
                  <option key={y} value={y}>{y}</option>
                ))}
              </select>
            </div>
          </div>

          {/* Selected Month Summary banner */}
          <div style={{
            padding: '16px 20px',
            marginBottom: '20px',
            borderRadius: '14px',
            background: 'rgba(255, 255, 255, 0.02)',
            border: '1px solid var(--apple-border)',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: '8px'
          }}>
            <span style={{ color: 'var(--apple-text-secondary)', fontWeight: '500', fontSize: '0.9rem' }}>
              Combined Total for {isAllTime ? 'All Time' : (selectedHistoryMonth ? formatRevenueMonth(selectedHistoryMonth) : '')}
            </span>
            <span style={{ fontSize: '1.6rem', fontWeight: '700', color: 'var(--apple-accent-green)' }}>
              ${selectedMonthTotal.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
            </span>
          </div>

          {selectedMonthRevenues.length > 0 ? (
            <>
              {/* WEEKLY & SOURCE ANALYTICS */}
              {!isAllTime && (
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 300px), 1fr))', gap: '24px', marginBottom: '32px' }}>

                  {/* Weekly Analytics */}
                  <div style={{ background: 'rgba(255, 255, 255, 0.02)', border: '1px solid var(--apple-border)', borderRadius: '12px', padding: '20px' }}>
                    <h3 className="apple-title-small" style={{ marginBottom: '16px' }}>Weekly Breakdown</h3>
                    {weeklyData.length > 0 ? (
                      <div style={{ height: 250, width: '100%' }}>
                        <ResponsiveContainer>
                          <BarChart data={weeklyData}>
                            <XAxis dataKey="name" stroke="var(--apple-text-secondary)" fontSize={12} tickLine={false} axisLine={false} />
                            <RechartsTooltip cursor={{ fill: 'rgba(255,255,255,0.05)' }} contentStyle={{ background: '#1c1c1e', border: '1px solid var(--apple-border)', borderRadius: '8px', color: '#fff' }} formatter={(val) => `$${Number(val).toFixed(2)}`} />
                            <Bar dataKey="amount" fill="var(--apple-accent-blue)" radius={[4, 4, 0, 0]} />
                          </BarChart>
                        </ResponsiveContainer>
                      </div>
                    ) : (
                      <div style={{ padding: '30px', textAlign: 'center', color: 'var(--apple-text-secondary)', fontSize: '0.85rem', fontStyle: 'italic', background: 'rgba(255,255,255,0.02)', borderRadius: '12px' }}>
                        Weekly data not available for this period. Weekly tracking started from {selectedHistoryMonth ? formatRevenueMonth(selectedHistoryMonth) : ''}.
                      </div>
                    )}
                  </div>

                  {/* Source Breakdown */}
                  <div style={{ background: 'rgba(255, 255, 255, 0.02)', border: '1px solid var(--apple-border)', borderRadius: '12px', padding: '20px' }}>
                    <h3 className="apple-title-small" style={{ marginBottom: '16px' }}>Source Breakdown</h3>
                    {sourceData.length > 0 ? (
                      <div style={{ height: 250, width: '100%' }}>
                        <ResponsiveContainer>
                          <PieChart>
                            <Pie
                              data={sourceData}
                              cx="50%"
                              cy="50%"
                              innerRadius={45}
                              outerRadius={65}
                              paddingAngle={3}
                              dataKey="value"
                              label={({ cx, cy, midAngle, innerRadius, outerRadius, percent, index, name }) => {
                                const radius = innerRadius + (outerRadius - innerRadius) * 2.2;
                                const x = cx + radius * Math.cos(-midAngle * Math.PI / 180);
                                const y = cy + radius * Math.sin(-midAngle * Math.PI / 180);
                                return (
                                  <text x={x} y={y} fill="var(--apple-text-secondary)" textAnchor={x > cx ? 'start' : 'end'} dominantBaseline="central" fontSize={13} fontWeight={600}>
                                    {`${name} ${(percent * 100).toFixed(0)}%`}
                                  </text>
                                );
                              }}
                              labelLine={{ stroke: 'var(--apple-border)', strokeWidth: 1 }}
                            >
                              {sourceData.map((entry, index) => {
                                const colors = ['#30d5c8', '#0071e3', '#ff9f0a', '#ff453a', '#bf5af2', '#64748b']
                                return <Cell key={`cell-${index}`} fill={colors[index % colors.length]} />
                              })}
                            </Pie>
                            <RechartsTooltip contentStyle={{ background: '#1c1c1e', border: '1px solid var(--apple-border)', borderRadius: '8px', color: '#fff' }} formatter={(val) => `$${Number(val).toFixed(2)}`} />
                          </PieChart>
                        </ResponsiveContainer>
                      </div>
                    ) : (
                      <div style={{ padding: '30px', textAlign: 'center', color: 'var(--apple-text-secondary)', fontSize: '0.85rem', fontStyle: 'italic', background: 'rgba(255,255,255,0.02)', borderRadius: '12px' }}>
                        Source data not available for this period.
                      </div>
                    )}
                  </div>

                </div>
              )}

              {/* ===== REVENUE HISTORY LINK ===== */}
              <div style={{ marginTop: '24px', display: 'flex', justifyContent: 'center' }}>
                <Link
                  to="/revenue-history"
                  className="apple-btn apple-btn-secondary"
                  style={{ padding: '12px 24px', fontSize: '0.95rem', borderRadius: '12px', display: 'inline-flex', alignItems: 'center', gap: '8px' }}
                >
                  <Clock size={18} />
                  View Full Revenue Logs & History
                </Link>
              </div>

            </>
          ) : (
            <div style={{
              padding: '40px',
              background: 'rgba(255,255,255,0.01)',
              border: '1px dashed var(--apple-border)',
              borderRadius: '14px',
              textAlign: 'center',
              color: 'var(--apple-text-secondary)',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: '12px'
            }}>
              <span style={{ fontSize: '0.9rem' }}>No logged contributions recorded for {isAllTime ? 'all time' : (selectedHistoryMonth ? formatRevenueMonth(selectedHistoryMonth) : 'this month')}.</span>
              {teams.length > 0 && !isAllTime && !isAdminView && (
                <Link
                  to="/stripe-payments"
                  className="apple-btn apple-btn-secondary"
                  style={{
                    padding: '8px 18px',
                    fontSize: '0.85rem',
                    borderRadius: '12px',
                    textDecoration: 'none',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '6px'
                  }}
                >
                  <CreditCard size={15} />
                  Claim from Stripe Payments
                </Link>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
