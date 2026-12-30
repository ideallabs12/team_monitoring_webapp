import { useEffect, useState, useMemo } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../../supabaseClient'
import { normalizeMonth, formatRevenueMonth, MONTH_NAMES, parseRevenueMonth } from '../../utils/revenueUtils'
import { Search, TrendingUp, Filter, ChevronDown, X, Edit2, Trash2, Clock, ShieldCheck, Lock } from 'lucide-react'

const SOURCE_OPTIONS = ['All', 'Instagram', 'Facebook', 'TikTok', 'Twitter', 'LinkedIn', 'Email Marketing', 'Organic Search', 'Referral', 'Website', 'Other', 'Unknown']

export default function RevenueHistoryTab({ revenues, setRevenues, isAdminView }) {

  // Filters
  const [searchQuery, setSearchQuery] = useState('')
  const [filterYear, setFilterYear] = useState('All')
  const [filterMonth, setFilterMonth] = useState('All')
  const [filterTeam, setFilterTeam] = useState('All')
  const [filterSource, setFilterSource] = useState('All')
  const [filterWeek, setFilterWeek] = useState('All')
  const [sortBy, setSortBy] = useState('date_desc') // date_desc | date_asc | amount_desc | amount_asc

  // Edit/Delete state
  const [editingRecord, setEditingRecord] = useState(null)
  const [editAmount, setEditAmount] = useState('')
  const [editSource, setEditSource] = useState('Instagram')
  const [editClient, setEditClient] = useState('')
  const [editWeek, setEditWeek] = useState(1)

  const [accessDenied, setAccessDenied] = useState(false)

  useEffect(() => {
    // If we need to scroll to top when tab mounts
  }, [])

  // Derive filter option lists from data
  const availableYears = useMemo(() => {
    const years = [...new Set(revenues.map(r => parseRevenueMonth(normalizeMonth(r.revenue_month)).getFullYear()))]
    return years.sort((a, b) => b - a)
  }, [revenues])

  const availableTeams = useMemo(() => {
    const teams = [...new Map(revenues.map(r => [r.team_id, r.teams?.name])).entries()]
    return teams.filter(([, name]) => name)
  }, [revenues])

  // Apply all filters
  const filtered = useMemo(() => {
    let list = [...revenues]

    if (filterYear !== 'All') {
      list = list.filter(r => parseRevenueMonth(normalizeMonth(r.revenue_month)).getFullYear() === Number(filterYear))
    }
    if (filterMonth !== 'All') {
      list = list.filter(r => parseRevenueMonth(normalizeMonth(r.revenue_month)).getMonth() === Number(filterMonth))
    }
    if (filterTeam !== 'All') {
      list = list.filter(r => r.team_id === filterTeam)
    }
    if (filterSource !== 'All') {
      if (filterSource === 'Unknown') {
        list = list.filter(r => !r.source || r.source === 'UNKNOWN' || r.source === 'Unknown')
      } else {
        list = list.filter(r => r.source === filterSource)
      }
    }
    if (filterWeek !== 'All') {
      if (filterWeek === 'none') {
        list = list.filter(r => r.week_number === null || r.week_number === undefined)
      } else {
        list = list.filter(r => r.week_number === Number(filterWeek))
      }
    }
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase()
      list = list.filter(r =>
        r.client_name?.toLowerCase().includes(q) ||
        r.teams?.name?.toLowerCase().includes(q) ||
        r.source?.toLowerCase().includes(q) ||
        String(r.amount).includes(q)
      )
    }

    // Sort
    list.sort((a, b) => {
      if (sortBy === 'date_desc') return parseRevenueMonth(normalizeMonth(b.revenue_month)) - parseRevenueMonth(normalizeMonth(a.revenue_month))
      if (sortBy === 'date_asc') return parseRevenueMonth(normalizeMonth(a.revenue_month)) - parseRevenueMonth(normalizeMonth(b.revenue_month))
      if (sortBy === 'amount_desc') return Number(b.amount) - Number(a.amount)
      if (sortBy === 'amount_asc') return Number(a.amount) - Number(b.amount)
      return 0
    })

    return list
  }, [revenues, filterYear, filterMonth, filterTeam, filterSource, filterWeek, searchQuery, sortBy])

  const filteredTotal = useMemo(() => filtered.reduce((s, r) => s + Number(r.amount), 0), [filtered])
  const allTimeTotal = useMemo(() => revenues.reduce((s, r) => s + Number(r.amount), 0), [revenues])

  const hasActiveFilters = filterYear !== 'All' || filterMonth !== 'All' || filterTeam !== 'All' || filterSource !== 'All' || filterWeek !== 'All' || searchQuery.trim()

  function clearFilters() {
    setFilterYear('All')
    setFilterMonth('All')
    setFilterTeam('All')
    setFilterSource('All')
    setFilterWeek('All')
    setSearchQuery('')
  }

  async function handleDelete(record) {
    if (!isAdminView && record.stripe_transaction_id) {
      alert('Stripe Verified revenue entries cannot be deleted. Contact an administrator if this was claimed by mistake.')
      return
    }
    if (!window.confirm('Are you sure you want to delete this revenue entry?')) return
    try {
      const { error } = await supabase.from('monthly_revenues').delete().eq('id', record.id)
      if (error) throw error
      setRevenues(prev => prev.filter(r => r.id !== record.id))
    } catch (err) {
      alert('Failed to delete: ' + err.message)
    }
  }

  function startEdit(record) {
    if (!isAdminView && record.stripe_transaction_id) {
      alert('Stripe Verified revenue entries cannot be edited. Contact an administrator if this was claimed by mistake.')
      return
    }
    setEditingRecord(record)
    setEditAmount(String(record.amount || ''))
    setEditSource(record.source || 'Instagram')
    setEditClient(record.client_name === 'NONAME' ? '' : (record.client_name || ''))
    setEditWeek(record.week_number || 1)
  }

  async function handleEditSave() {
    if (editAmount === '' || isNaN(editAmount) || Number(editAmount) < 0) {
      alert('Please enter a valid amount (0 or greater)')
      return
    }
    try {
      const { error } = await supabase
        .from('monthly_revenues')
        .update({
          amount: parseFloat(editAmount),
          source: editSource,
          client_name: editClient || 'NONAME',
          week_number: Number(editWeek)
        })
        .eq('id', editingRecord.id)
      if (error) throw error
      
      setRevenues(prev => prev.map(r => r.id === editingRecord.id ? {
        ...r,
        amount: parseFloat(editAmount),
        source: editSource,
        client_name: editClient || 'NONAME',
        week_number: Number(editWeek)
      } : r))
      
      setEditingRecord(null)
    } catch (err) {
      alert('Failed to update: ' + err.message)
    }
  }

  return (
    <div style={{ animation: 'fadeIn 0.4s var(--apple-ease)' }}>
      {/* Summary Stats */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 200px), 1fr))', gap: '16px', marginBottom: '28px' }}>
        <div className="apple-card" style={{ padding: '20px !important', textAlign: 'center' }}>
          <div style={{ fontSize: '0.75rem', color: 'var(--apple-text-secondary)', textTransform: 'uppercase', letterSpacing: '0.08em', fontWeight: '700', marginBottom: '6px' }}>Filtered Total</div>
          <div style={{ fontSize: '1.8rem', fontWeight: '700', color: hasActiveFilters ? 'var(--apple-accent-blue)' : 'var(--apple-text-secondary)', letterSpacing: '-0.02em' }}>
            ${filteredTotal.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
          </div>
          <div style={{ fontSize: '0.75rem', color: 'var(--apple-text-secondary)', marginTop: '4px' }}>{filtered.length} entries shown</div>
        </div>

        <div className="apple-card" style={{ padding: '20px !important', textAlign: 'center' }}>
          <div style={{ fontSize: '0.75rem', color: 'var(--apple-text-secondary)', textTransform: 'uppercase', letterSpacing: '0.08em', fontWeight: '700', marginBottom: '6px' }}>Avg Per Entry</div>
          <div style={{ fontSize: '1.8rem', fontWeight: '700', color: '#ffffff', letterSpacing: '-0.02em' }}>
            ${filtered.length > 0 ? (filteredTotal / filtered.length).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '0.00'}
          </div>
          <div style={{ fontSize: '0.75rem', color: 'var(--apple-text-secondary)', marginTop: '4px' }}>across filtered results</div>
        </div>
      </div>

      {/* Filter Bar */}
      <div className="apple-card" style={{ padding: '20px !important', marginBottom: '24px' }}>
        {/* Search Row */}
        <div style={{ display: 'flex', gap: '12px', marginBottom: '16px', flexWrap: 'wrap', alignItems: 'center' }}>
          <div style={{ position: 'relative', flex: '1', minWidth: '200px' }}>
            <Search size={16} style={{ position: 'absolute', left: '12px', top: '50%', transform: 'translateY(-50%)', color: 'var(--apple-text-secondary)', pointerEvents: 'none' }} />
            <input
              type="text"
              placeholder="Search by client, team, source, amount..."
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              className="apple-input"
              style={{ paddingLeft: '36px' }}
            />
          </div>

          {/* Sort */}
          <div style={{ position: 'relative' }}>
            <select
              value={sortBy}
              onChange={e => setSortBy(e.target.value)}
              className="apple-input"
              style={{ paddingRight: '36px', minWidth: '160px' }}
            >
              <option value="date_desc">Newest First</option>
              <option value="date_asc">Oldest First</option>
              <option value="amount_desc">Highest Amount</option>
              <option value="amount_asc">Lowest Amount</option>
            </select>
          </div>

          {hasActiveFilters && (
            <button
              onClick={clearFilters}
              style={{
                display: 'flex', alignItems: 'center', gap: '6px',
                padding: '10px 14px', borderRadius: '10px',
                border: '1px solid rgba(255,69,58,0.3)',
                background: 'rgba(255,69,58,0.08)',
                color: 'var(--apple-accent-red)',
                cursor: 'pointer', fontSize: '0.82rem', fontWeight: '600',
                transition: 'all 0.2s', whiteSpace: 'nowrap'
              }}
            >
              <X size={14} /> Clear Filters
            </button>
          )}
        </div>

        {/* Filter Dropdowns Row */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: '12px' }}>
          {/* Year */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
            <label style={{ fontSize: '0.68rem', color: 'var(--apple-text-secondary)', fontWeight: '700', textTransform: 'uppercase', letterSpacing: '0.06em' }}>Year</label>
            <select value={filterYear} onChange={e => setFilterYear(e.target.value)} className="apple-input" style={{ width: '100%', padding: '8px 32px 8px 12px', fontSize: '0.85rem' }}>
              <option value="All">All</option>
              {availableYears.map(y => <option key={y} value={y}>{y}</option>)}
            </select>
          </div>

          {/* Month */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
            <label style={{ fontSize: '0.68rem', color: 'var(--apple-text-secondary)', fontWeight: '700', textTransform: 'uppercase', letterSpacing: '0.06em' }}>Month</label>
            <select value={filterMonth} onChange={e => setFilterMonth(e.target.value)} className="apple-input" style={{ width: '100%', padding: '8px 32px 8px 12px', fontSize: '0.85rem' }}>
              <option value="All">All Months</option>
              {MONTH_NAMES.map((m, i) => <option key={i} value={i}>{m}</option>)}
            </select>
          </div>

          {/* Team */}
          {availableTeams.length > 1 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
              <label style={{ fontSize: '0.68rem', color: 'var(--apple-text-secondary)', fontWeight: '700', textTransform: 'uppercase', letterSpacing: '0.06em' }}>Team</label>
              <select value={filterTeam} onChange={e => setFilterTeam(e.target.value)} className="apple-input" style={{ width: '100%', padding: '8px 32px 8px 12px', fontSize: '0.85rem' }}>
                <option value="All">All Teams</option>
                {availableTeams.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
              </select>
            </div>
          )}

          {/* Week */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
            <label style={{ fontSize: '0.68rem', color: 'var(--apple-text-secondary)', fontWeight: '700', textTransform: 'uppercase', letterSpacing: '0.06em' }}>Week</label>
            <select value={filterWeek} onChange={e => setFilterWeek(e.target.value)} className="apple-input" style={{ width: '100%', padding: '8px 32px 8px 12px', fontSize: '0.85rem' }}>
              <option value="All">All Weeks</option>
              <option value="1">Week 1</option>
              <option value="2">Week 2</option>
              <option value="3">Week 3</option>
              <option value="4">Week 4</option>
              <option value="none">No Week</option>
            </select>
          </div>

          {/* Source */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
            <label style={{ fontSize: '0.68rem', color: 'var(--apple-text-secondary)', fontWeight: '700', textTransform: 'uppercase', letterSpacing: '0.06em' }}>Source</label>
            <select value={filterSource} onChange={e => setFilterSource(e.target.value)} className="apple-input" style={{ width: '100%', padding: '8px 32px 8px 12px', fontSize: '0.85rem' }}>
              {SOURCE_OPTIONS.map(s => <option key={s} value={s}>{s}</option>)}
            </select>
          </div>
        </div>

        {/* Active filter chips */}
        {hasActiveFilters && (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', marginTop: '14px', paddingTop: '14px', borderTop: '1px solid var(--apple-border)' }}>
            <span style={{ fontSize: '0.72rem', color: 'var(--apple-text-secondary)', alignSelf: 'center', marginRight: '4px' }}>Active:</span>
            {filterYear !== 'All' && <Chip label={filterYear} onRemove={() => setFilterYear('All')} />}
            {filterMonth !== 'All' && <Chip label={MONTH_NAMES[Number(filterMonth)]} onRemove={() => setFilterMonth('All')} />}
            {filterTeam !== 'All' && <Chip label={availableTeams.find(([id]) => id === filterTeam)?.[1] || 'Team'} onRemove={() => setFilterTeam('All')} />}
            {filterSource !== 'All' && <Chip label={filterSource} onRemove={() => setFilterSource('All')} />}
            {filterWeek !== 'All' && <Chip label={filterWeek === 'none' ? 'No Week' : `Week ${filterWeek}`} onRemove={() => setFilterWeek('All')} />}
            {searchQuery.trim() && <Chip label={`"${searchQuery}"`} onRemove={() => setSearchQuery('')} />}
          </div>
        )}
      </div>

      {/* Table */}
      <div className="apple-card" style={{ overflow: 'hidden' }}>
        <div style={{ padding: '20px 24px', borderBottom: '1px solid var(--apple-border)', display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '10px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <div style={{ width: '36px', height: '36px', borderRadius: '10px', background: 'rgba(0,113,227,0.1)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <TrendingUp size={18} color="var(--apple-accent-blue)" />
            </div>
            <div>
              <div style={{ fontWeight: '600', color: '#fff', fontSize: '1rem' }}>All Contributions</div>
              <div style={{ fontSize: '0.78rem', color: 'var(--apple-text-secondary)', marginTop: '1px' }}>
                {filtered.length} of {revenues.length} records
              </div>
            </div>
          </div>
          <div style={{ fontWeight: '700', color: 'var(--apple-accent-green)', fontSize: '1.1rem' }}>
            ${filteredTotal.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
          </div>
        </div>

        {filtered.length === 0 ? (
          <div style={{ padding: '60px 24px', textAlign: 'center', color: 'var(--apple-text-secondary)' }}>
            <div style={{ fontSize: '2rem', marginBottom: '12px' }}>📭</div>
            <div style={{ fontSize: '0.95rem', marginBottom: '8px' }}>No contributions match your filters.</div>
            {hasActiveFilters && (
              <button onClick={clearFilters} style={{ marginTop: '8px', background: 'none', border: 'none', color: 'var(--apple-accent-blue)', cursor: 'pointer', fontSize: '0.88rem', fontWeight: '600' }}>
                Clear all filters
              </button>
            )}
          </div>
        ) : (
          <>
            {/* Desktop Table */}
            <div className="apple-desktop-table-container" style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                <thead>
                  <tr style={{ borderBottom: '1px solid var(--apple-border)' }}>
                    {['Month', 'Team', 'Week', 'Client', 'Source', 'Amount', 'Actions'].map(h => (
                      <th key={h} style={{ padding: '12px 20px', textAlign: h === 'Amount' ? 'right' : h === 'Actions' ? 'center' : 'left', fontSize: '0.72rem', fontWeight: '700', color: 'var(--apple-text-secondary)', textTransform: 'uppercase', letterSpacing: '0.06em', whiteSpace: 'nowrap' }}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((record, idx) => {
                    const monthStr = normalizeMonth(record.revenue_month)
                    const isStripeVerified = Boolean(record.stripe_transaction_id)
                    const isHistorical = !isStripeVerified && (record.entered_by !== record.user_id || !record.week_number)
                    return (
                      <tr
                        key={record.id}
                        style={{
                          borderBottom: idx < filtered.length - 1 ? '1px solid var(--apple-border)' : 'none',
                          transition: 'background 0.15s'
                        }}
                        onMouseEnter={e => e.currentTarget.style.background = 'rgba(255,255,255,0.02)'}
                        onMouseLeave={e => e.currentTarget.style.background = 'transparent'}
                      >
                        <td style={{ padding: '16px 20px', color: 'var(--apple-text-secondary)', fontSize: '0.88rem', whiteSpace: 'nowrap' }}>
                          <div style={{ fontWeight: '600', color: '#fff' }}>{formatRevenueMonth(monthStr)}</div>
                          {record.created_at && (
                            <div style={{ fontSize: '0.72rem', marginTop: '4px', opacity: 0.8 }}>
                              {new Date(record.created_at).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}
                            </div>
                          )}
                          {isStripeVerified && (
                            <div style={{ marginTop: '5px' }}>
                              <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', fontSize: '0.64rem', background: 'rgba(16,185,129,0.14)', color: '#10b981', border: '1px solid rgba(16,185,129,0.3)', borderRadius: '999px', padding: '2px 7px', fontWeight: '700', letterSpacing: '0.02em' }}>
                                <ShieldCheck size={11} /> STRIPE VERIFIED
                              </span>
                            </div>
                          )}
                          {isHistorical && (
                            <div style={{ marginTop: '4px' }}>
                              <span style={{ fontSize: '0.62rem', background: 'rgba(255,159,10,0.12)', color: '#ff9f0a', border: '1px solid rgba(255,159,10,0.25)', borderRadius: '4px', padding: '1px 5px', fontWeight: '700' }}>
                                HISTORICAL
                              </span>
                            </div>
                          )}
                        </td>
                        <td style={{ padding: '16px 20px', fontWeight: '600', color: '#fff', fontSize: '0.9rem' }}>
                          {record.teams?.name || '—'}
                        </td>
                        <td style={{ padding: '16px 20px', fontSize: '0.88rem' }}>
                          {record.week_number
                            ? <span style={{ color: '#fff' }}>Week {record.week_number}</span>
                            : <span style={{ fontSize: '0.65rem', background: 'rgba(255,159,10,0.1)', color: '#ff9f0a', border: '1px solid rgba(255,159,10,0.2)', borderRadius: '4px', padding: '2px 6px', fontWeight: '700' }}>No Week</span>
                          }
                        </td>
                        <td style={{ padding: '16px 20px', color: 'var(--apple-text-secondary)', fontSize: '0.88rem', maxWidth: '160px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {!record.client_name ? '—' : record.client_name === 'NONAME' ? <span style={{ fontStyle: 'italic', opacity: 0.6 }}>No Client</span> : record.client_name}
                        </td>
                        <td style={{ padding: '16px 20px', fontSize: '0.88rem' }}>
                          {record.source
                            ? <span style={{ background: 'rgba(255,255,255,0.05)', border: '1px solid var(--apple-border)', borderRadius: '6px', padding: '2px 8px', fontSize: '0.78rem', color: 'var(--apple-text-secondary)', fontWeight: '500' }}>
                                {record.source === 'UNKNOWN' ? 'Unknown' : record.source}
                              </span>
                            : '—'}
                        </td>
                        <td style={{ padding: '16px 20px', textAlign: 'right', fontWeight: '700', color: 'var(--apple-accent-green)', fontSize: '0.95rem', whiteSpace: 'nowrap' }}>
                          ${Number(record.amount).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                        </td>
                        <td style={{ padding: '16px 20px', textAlign: 'center', whiteSpace: 'nowrap' }}>
                          {isStripeVerified && !isAdminView ? (
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', fontSize: '0.72rem', color: 'var(--apple-text-secondary)', opacity: 0.75 }} title="Locked — Stripe Verified revenue can only be modified by an Admin">
                              <Lock size={13} /> Locked
                            </span>
                          ) : (
                            <>
                              <button onClick={() => startEdit(record)} style={{ background: 'none', border: 'none', color: 'var(--apple-accent-blue)', cursor: 'pointer', padding: '4px', marginRight: '8px', opacity: 0.8 }} title="Edit">
                                <Edit2 size={16} />
                              </button>
                              <button onClick={() => handleDelete(record)} style={{ background: 'none', border: 'none', color: 'var(--apple-accent-red)', cursor: 'pointer', padding: '4px', opacity: 0.8 }} title="Delete">
                                <Trash2 size={16} />
                              </button>
                            </>
                          )}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
                <tfoot>
                  <tr style={{ borderTop: '2px solid var(--apple-border)', background: 'rgba(255,255,255,0.01)' }}>
                    <td colSpan={5} style={{ padding: '14px 20px', fontSize: '0.82rem', fontWeight: '700', color: 'var(--apple-text-secondary)', textTransform: 'uppercase', letterSpacing: '0.06em' }}>
                      Total ({filtered.length} entries)
                    </td>
                    <td style={{ padding: '14px 20px', textAlign: 'right', fontWeight: '800', color: 'var(--apple-accent-green)', fontSize: '1.05rem' }}>
                      ${filteredTotal.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </td>
                    <td></td>
                  </tr>
                </tfoot>
              </table>
            </div>

            {/* Mobile Cards */}
            <div className="apple-mobile-list-card" style={{ padding: '16px' }}>
              {filtered.map(record => {
                const monthStr = normalizeMonth(record.revenue_month)
                const isStripeVerified = Boolean(record.stripe_transaction_id)
                const isHistorical = !isStripeVerified && !record.week_number
                return (
                  <div key={record.id} className="apple-mobile-list-item">
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                      <div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '2px', flexWrap: 'wrap' }}>
                          <div style={{ fontWeight: '700', color: '#fff', fontSize: '0.95rem' }}>{formatRevenueMonth(monthStr)}</div>
                          {isStripeVerified && (
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '3px', fontSize: '0.62rem', background: 'rgba(16,185,129,0.14)', color: '#10b981', border: '1px solid rgba(16,185,129,0.3)', borderRadius: '999px', padding: '1px 6px', fontWeight: '700' }}>
                              <ShieldCheck size={10} /> STRIPE VERIFIED
                            </span>
                          )}
                          {isHistorical && (
                            <span style={{ fontSize: '0.6rem', background: 'rgba(255,159,10,0.12)', color: '#ff9f0a', border: '1px solid rgba(255,159,10,0.25)', borderRadius: '4px', padding: '1px 5px', fontWeight: '700' }}>HISTORICAL</span>
                          )}
                        </div>
                        {record.created_at && (
                          <div style={{ fontSize: '0.72rem', color: 'var(--apple-text-secondary)', marginBottom: '4px' }}>
                            Logged: {new Date(record.created_at).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}
                          </div>
                        )}
                        <div style={{ fontSize: '0.8rem', color: 'var(--apple-text-secondary)', fontWeight: '600' }}>{record.teams?.name || '—'}</div>
                        <div style={{ fontSize: '0.75rem', color: 'var(--apple-text-secondary)', marginTop: '4px' }}>
                          {record.week_number ? `Week ${record.week_number}` : 'No Week'} ·{' '}
                          {!record.client_name ? 'No Client' : record.client_name === 'NONAME' ? 'No Client' : record.client_name} ·{' '}
                          {record.source ? (record.source === 'UNKNOWN' ? 'Unknown' : record.source) : '—'}
                        </div>
                      </div>
                      <div style={{ fontWeight: '800', color: 'var(--apple-accent-green)', fontSize: '1.05rem', whiteSpace: 'nowrap', textAlign: 'right' }}>
                        ${Number(record.amount).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                        <div style={{ marginTop: '8px', display: 'flex', gap: '8px', justifyContent: 'flex-end' }}>
                          {isStripeVerified && !isAdminView ? (
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', fontSize: '0.72rem', color: 'var(--apple-text-secondary)', opacity: 0.75 }}>
                              <Lock size={12} /> Locked
                            </span>
                          ) : (
                            <>
                              <button onClick={() => startEdit(record)} style={{ background: 'rgba(0,113,227,0.1)', border: '1px solid rgba(0,113,227,0.2)', borderRadius: '6px', color: 'var(--apple-accent-blue)', cursor: 'pointer', padding: '4px 8px', display: 'flex', alignItems: 'center', gap: '4px', fontSize: '0.75rem' }}>
                                <Edit2 size={12} /> Edit
                              </button>
                              <button onClick={() => handleDelete(record)} style={{ background: 'rgba(255,69,58,0.1)', border: '1px solid rgba(255,69,58,0.2)', borderRadius: '6px', color: 'var(--apple-accent-red)', cursor: 'pointer', padding: '4px 8px', display: 'flex', alignItems: 'center', gap: '4px', fontSize: '0.75rem' }}>
                                <Trash2 size={12} /> Delete
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                )
              })}
              {/* Mobile total */}
              <div style={{ padding: '14px 16px', background: 'rgba(48,213,200,0.06)', border: '1px solid rgba(48,213,200,0.15)', borderRadius: '12px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ fontSize: '0.82rem', fontWeight: '700', color: 'var(--apple-text-secondary)', textTransform: 'uppercase', letterSpacing: '0.05em' }}>Total ({filtered.length})</span>
                <span style={{ fontWeight: '800', color: 'var(--apple-accent-green)', fontSize: '1.05rem' }}>
                  ${filteredTotal.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </span>
              </div>
            </div>
          </>
        )}
      </div>

      {/* Edit Modal */}
      {editingRecord && (
        <div style={{
          position: 'fixed', top: 0, left: 0, right: 0, bottom: 0,
          background: 'rgba(0,0,0,0.6)', backdropFilter: 'blur(4px)',
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          zIndex: 1000, padding: '20px'
        }}>
          <div className="apple-card" style={{ width: '100%', maxWidth: '400px', padding: '24px' }}>
            <h3 style={{ margin: '0 0 20px 0', fontSize: '1.2rem', color: '#fff' }}>Edit Revenue Record</h3>
            
            <div style={{ marginBottom: '16px' }}>
              <label className="apple-form-label">Amount (USD)</label>
              <input
                type="text"
                inputMode="decimal"
                pattern="[0-9]*\.?[0-9]*"
                value={editAmount}
                onChange={e => {
                  const val = e.target.value
                  if (val === '' || /^\d*\.?\d*$/.test(val)) setEditAmount(val)
                }}
                className="apple-input"
                style={{ width: '100%' }}
              />
            </div>

            <div style={{ marginBottom: '16px' }}>
              <label className="apple-form-label">Client Name</label>
              <input type="text" value={editClient} onChange={e => setEditClient(e.target.value)} placeholder="Leave blank for No Client" className="apple-input" style={{ width: '100%' }} />
            </div>

            <div style={{ marginBottom: '16px' }}>
              <label className="apple-form-label">Source</label>
              <select value={editSource} onChange={e => setEditSource(e.target.value)} className="apple-input" style={{ width: '100%' }}>
                {SOURCE_OPTIONS.map(s => <option key={s} value={s}>{s}</option>)}
              </select>
            </div>

            <div style={{ marginBottom: '24px' }}>
              <label className="apple-form-label">Week</label>
              <select value={editWeek} onChange={e => setEditWeek(e.target.value)} className="apple-input" style={{ width: '100%' }}>
                <option value={1}>Week 1</option>
                <option value={2}>Week 2</option>
                <option value={3}>Week 3</option>
                <option value={4}>Week 4</option>
              </select>
            </div>

            <div style={{ display: 'flex', gap: '12px', justifyContent: 'flex-end' }}>
              <button onClick={() => setEditingRecord(null)} className="apple-btn apple-btn-secondary" style={{ padding: '8px 16px', borderRadius: '8px' }}>Cancel</button>
              <button onClick={handleEditSave} className="apple-btn apple-btn-primary" style={{ padding: '8px 16px', borderRadius: '8px' }}>Save Changes</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

function Chip({ label, onRemove }) {
  return (
    <span style={{
      display: 'inline-flex', alignItems: 'center', gap: '4px',
      padding: '3px 8px 3px 10px',
      background: 'rgba(0,113,227,0.12)', border: '1px solid rgba(0,113,227,0.25)',
      borderRadius: '20px', color: 'var(--apple-accent-blue)',
      fontSize: '0.75rem', fontWeight: '600'
    }}>
      {label}
      <button onClick={onRemove} style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'inherit', padding: '0', display: 'flex', alignItems: 'center', opacity: 0.7 }}>
        <X size={11} />
      </button>
    </span>
  )
}
