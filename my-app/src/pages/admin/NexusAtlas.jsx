import { useState, useEffect, useMemo } from 'react'
import { supabase } from '../../supabaseClient'
import {
  ChevronLeft,
  ChevronRight,
  Trophy,
  Users,
  Calendar,
  TrendingUp,
  Search,
  Layers
} from 'lucide-react'
import {
  sumRevenues,
  normalizeMonth,
  toRevenueMonthString,
  formatRevenueMonth,
  fetchAllMonthlyRevenues
} from '../../utils/revenueUtils'

// Verified group rosters (kept independent of existing teams — no DB team changes)
const NEXUS_USER_IDS = [
  '4be84f91-5ffc-4855-9cc4-71544a0005d2', // Abdul Basheer
  'a0b37bd8-8784-41d6-a42a-c6fd066202a5', // Malika Moturi
  '68586d6d-6de3-496d-8fd1-ee06f546d9d6', // Sheeba Thimmapuram
  '8b857cd6-85a3-4d26-af52-975f0d9beb32', // Yasaswi Devalla
  '4a0d04f4-7c2a-4030-bb15-04f80c2c82e6', // Suresh Vasamsetti
  '64b42883-805a-4059-b6c7-263d3f2a35d3', // Sai Kiran
  '72d138b1-82cf-4435-b983-fa73fcd2c7e7', // Usha Medicharla
  '7405c936-fd15-49e7-9469-83040c2e89c0', // srinath reddy Alwala
  '95bf5b33-67a7-4425-a59f-bf08525ab1fc', // Roshini Alluri
  'b0f9a481-bb7d-4f45-9eae-499ef08ae6c3', // Pavani Adiripati
  '3f46e8c2-bf04-4034-95e7-c6cf8c2a4428', // Janardhan Reddy Duddugunta
  'e6f3c3d7-23ff-4d38-89ef-ff3c7744b6fa', // Roshan Kumar
  '4cef5d1c-6a31-4ed8-b859-68aab3c67bab', // Raghu Mudunuri
  '9f8c8a47-8d53-4049-9458-82df7592cc6a', // Sriranjani Medipally
  'bf7c272b-cdd3-41bc-809d-5a408ffe55e4', // ANUSHA CHADALADA
  '52cfeb4d-7e8b-484a-9c2d-36e1c9e341a8', // Kavya sri Yasarla
  '8ab75b3b-1be5-4a67-bfcb-7677cce9227f', // Adabala Bhavani deekshitha
  '570cb3de-a1fe-4f77-a2cb-61b36a9aefeb', // Hujurunisa Begum
  'fee5ea80-6b99-4dd5-a3da-b5632ac3ac8f', // Venkataraju Bh
  'ca87a4c0-bdb5-45e1-83ce-ede951d7276f', // Santhosh Gadi raju
]

const ATLAS_USER_IDS = [
  '96d41ce6-0957-49f7-a28b-708f6e0f268d', // Lavanya A
  '54032495-c01d-4cdb-9b97-b5d17fd30c89', // D Varalaxmi
  'e6f17c5c-2287-4d0a-91aa-2a815983c609', // Safura Tahseen
  'ee0ba119-6aad-46e3-9c4e-c6723bee5aff', // varma p
  '37087a96-cdc3-475a-b88f-9477511e1dea', // Anil Kumar
  '691e5ba7-c45f-4cae-a435-68e770eaf3a5', // Gouse Jilani
  'bdaae3a1-044a-47fd-b749-cdabc41497e5', // Sai Nag
  '0d3964d5-c067-43a0-9e59-1b7767ceef4a', // Teja Varma
  'd5147714-37a0-403a-9b81-f7bb96ea283d', // Vankayala Kala Hari Priya
  '69fd8280-4cbc-444a-a8b1-0685070ef8bf', // Navyasri Sonthena
  'abc43ca3-d92d-4980-8a6d-b87b5f39cd3f', // Sri Lakshmi
  '6886ed3b-598c-41a1-9359-75bc2862c010', // Deepthi Adidala
  'd1d17887-4415-46cf-b0cf-8d1a083b05cd', // Deepthi Sree
  '2baf5b87-13e3-47dd-a649-099b26b784a0', // Ramya Kadari
  '2c13d2bb-cdb6-4d0b-9bb3-f6a265e225c7', // Kattamuri Sai Gopi Kiran
  '0b7cfdf5-35bc-4453-94c7-def531d01221', // abhinaya devi
]

const PROSUMMITS_VIZAG_TEAM_ID = 'db869c92-b1db-4ed0-babc-9e39049fd277'

const fmtCurrency = (n) =>
  `$${Number(n || 0).toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  })}`

function shiftMonth(monthStr, delta) {
  const [y, m] = monthStr.split('-').map(Number)
  const d = new Date(y, m - 1 + delta, 1)
  return toRevenueMonthString(d.getFullYear(), d.getMonth())
}

export default function NexusAtlas() {
  const [loading, setLoading] = useState(true)
  const [profiles, setProfiles] = useState([])
  const [teams, setTeams] = useState([])
  const [revenues, setRevenues] = useState([])

  const currentMonthStr = useMemo(() => {
    const now = new Date()
    return toRevenueMonthString(now.getFullYear(), now.getMonth())
  }, [])

  const [viewMode, setViewMode] = useState('month') // 'month' | 'all'
  const [selectedMonth, setSelectedMonth] = useState(currentMonthStr)
  const [searchQuery, setSearchQuery] = useState('')

  useEffect(() => {
    async function loadData() {
      try {
        const [profilesRes, teamsRes, revData] = await Promise.all([
          supabase.from('profiles').select('id, first_name, last_name, email, team_id, secondary_team_id, platform_role, is_deactivated'),
          supabase.from('teams').select('id, name'),
          fetchAllMonthlyRevenues()
        ])
        if (profilesRes.data) setProfiles(profilesRes.data)
        if (teamsRes.data) setTeams(teamsRes.data)
        if (revData) setRevenues(revData)
      } catch (err) {
        console.error('Error loading NEXUS_ATLAS data:', err)
      } finally {
        setLoading(false)
      }
    }
    loadData()

    const sub = supabase
      .channel('nexus-atlas-revenues')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'monthly_revenues' }, async () => {
        try {
          const fresh = await fetchAllMonthlyRevenues()
          if (fresh) setRevenues(fresh)
        } catch (err) {
          console.error('Error refreshing NEXUS_ATLAS revenues:', err)
        }
      })
      .subscribe()

    return () => { supabase.removeChannel(sub) }
  }, [])

  const teamMap = useMemo(() => {
    const map = {}
    for (const t of teams) {
      map[t.id] = (t.name || '').trim()
    }
    return map
  }, [teams])

  const profileMap = useMemo(() => {
    const map = {}
    for (const p of profiles) {
      map[p.id] = p
    }
    return map
  }, [profiles])

  // Available months for the dropdown (current month + all months present in revenue records)
  const availableMonths = useMemo(() => {
    const set = new Set([currentMonthStr, selectedMonth])
    for (const r of revenues) {
      const m = normalizeMonth(r.revenue_month)
      if (m) set.add(m)
    }
    return Array.from(set).sort((a, b) => b.localeCompare(a))
  }, [revenues, currentMonthStr, selectedMonth])

  // Filtered revenues based on selected month or All Time
  const filteredRevenues = useMemo(() => {
    if (viewMode === 'all') return revenues
    return revenues.filter(r => normalizeMonth(r.revenue_month) === selectedMonth)
  }, [revenues, viewMode, selectedMonth])

  // Aggregate revenue per user_id
  const revenueByUser = useMemo(() => {
    const map = {}
    for (const r of filteredRevenues) {
      if (!r.user_id) continue
      map[r.user_id] = (map[r.user_id] || 0) + Number(r.amount || 0)
    }
    return map
  }, [filteredRevenues])

  const buildGroupData = (userIds) => {
    const members = userIds.map((id) => {
      const p = profileMap[id]
      const name = p
        ? [p.first_name, p.last_name].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim()
        : 'Unknown User'
      const teamLabel = p?.team_id ? teamMap[p.team_id] || '' : ''
      const revenue = revenueByUser[id] || 0
      return {
        id,
        name,
        email: p?.email || '',
        team: teamLabel,
        revenue
      }
    })

    const total = members.reduce((acc, m) => acc + m.revenue, 0)
    const contributors = members.filter(m => m.revenue > 0).length

    members.sort((a, b) => b.revenue - a.revenue || a.name.localeCompare(b.name))

    return {
      total,
      count: members.length,
      contributors,
      average: members.length > 0 ? total / members.length : 0,
      members: members.map((m, idx) => ({
        ...m,
        rank: idx + 1,
        sharePct: total > 0 ? (m.revenue / total) * 100 : 0
      }))
    }
  }

  // Dynamically resolve active non-admin PROSUMMITS_VIZAG members
  const prosummitsVizagIds = useMemo(() => {
    const excluded = new Set([...NEXUS_USER_IDS, ...ATLAS_USER_IDS])
    const vizagTeam = teams.find(
      t => t.id === PROSUMMITS_VIZAG_TEAM_ID || (t.name || '').trim().toUpperCase() === 'PROSUMMITS_VIZAG'
    )
    const targetTeamId = vizagTeam?.id || PROSUMMITS_VIZAG_TEAM_ID
    return profiles
      .filter(p =>
        !p.is_deactivated &&
        p.platform_role !== 'admin' &&
        !excluded.has(p.id) &&
        (p.team_id === targetTeamId || p.secondary_team_id === targetTeamId)
      )
      .map(p => p.id)
  }, [profiles, teams])

  // All remaining active non-admin members not in NEXUS, ATLAS, or PROSUMMITS_VIZAG
  const otherUserIds = useMemo(() => {
    const assigned = new Set([...NEXUS_USER_IDS, ...ATLAS_USER_IDS, ...prosummitsVizagIds])
    return profiles
      .filter(p =>
        !p.is_deactivated &&
        p.platform_role !== 'admin' &&
        !assigned.has(p.id)
      )
      .map(p => p.id)
  }, [profiles, prosummitsVizagIds])

  const nexus = useMemo(() => buildGroupData(NEXUS_USER_IDS), [profileMap, teamMap, revenueByUser])
  const atlas = useMemo(() => buildGroupData(ATLAS_USER_IDS), [profileMap, teamMap, revenueByUser])
  const vizag = useMemo(() => buildGroupData(prosummitsVizagIds), [prosummitsVizagIds, profileMap, teamMap, revenueByUser])
  const other = useMemo(() => buildGroupData(otherUserIds), [otherUserIds, profileMap, teamMap, revenueByUser])

  const combinedTotal = nexus.total + atlas.total + vizag.total + other.total
  const nexusShare = combinedTotal > 0 ? (nexus.total / combinedTotal) * 100 : 0
  const atlasShare = combinedTotal > 0 ? (atlas.total / combinedTotal) * 100 : 0
  const vizagShare = combinedTotal > 0 ? (vizag.total / combinedTotal) * 100 : 0
  const otherShare = combinedTotal > 0 ? (other.total / combinedTotal) * 100 : 0

  const rankedGroups = useMemo(() => {
    return [
      { key: 'NEXUS', label: 'NEXUS', total: nexus.total, color: '#3b82f6' },
      { key: 'ATLAS', label: 'ATLAS', total: atlas.total, color: '#10b981' },
      { key: 'VIZAG', label: 'PROSUMMITS VIZAG', total: vizag.total, color: '#f59e0b' },
      { key: 'OTHER', label: 'OTHER', total: other.total, color: '#8b5cf6' },
    ].sort((a, b) => b.total - a.total)
  }, [nexus.total, atlas.total, vizag.total, other.total])

  const isTie = rankedGroups[0].total === rankedGroups[1].total
  const leader = isTie || rankedGroups[0].total === 0 ? null : rankedGroups[0]
  const leadDiff = leader ? rankedGroups[0].total - rankedGroups[1].total : 0

  const periodLabel = viewMode === 'all' ? 'All Time' : formatRevenueMonth(selectedMonth)

  const q = searchQuery.trim().toLowerCase()
  const filteredNexusMembers = useMemo(
    () => (q ? nexus.members.filter(m => m.name.toLowerCase().includes(q) || m.team.toLowerCase().includes(q)) : nexus.members),
    [nexus.members, q]
  )
  const filteredAtlasMembers = useMemo(
    () => (q ? atlas.members.filter(m => m.name.toLowerCase().includes(q) || m.team.toLowerCase().includes(q)) : atlas.members),
    [atlas.members, q]
  )
  const filteredVizagMembers = useMemo(
    () => (q ? vizag.members.filter(m => m.name.toLowerCase().includes(q) || m.team.toLowerCase().includes(q)) : vizag.members),
    [vizag.members, q]
  )
  const filteredOtherMembers = useMemo(
    () => (q ? other.members.filter(m => m.name.toLowerCase().includes(q) || m.team.toLowerCase().includes(q)) : other.members),
    [other.members, q]
  )

  if (loading) {
    return (
      <div style={{ color: 'var(--apple-text-secondary)', padding: '60px 20px', textAlign: 'center' }}>
        Loading NEXUS_ATLAS revenue comparison...
      </div>
    )
  }

  return (
    <div style={{ animation: 'fadeIn 0.35s var(--apple-ease)', paddingBottom: '48px', maxWidth: '1320px', margin: '0 auto' }}>
      {/* ── Header & Month Controls ── */}
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: '16px',
          marginBottom: '24px'
        }}
      >
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <Layers size={24} style={{ color: 'var(--apple-accent-blue)' }} />
            <h1 style={{ margin: 0, fontSize: '1.65rem', fontWeight: '700', color: 'var(--apple-text-primary)', letterSpacing: '-0.02em' }}>
              NEXUS_ATLAS
            </h1>
          </div>
          <p style={{ margin: '4px 0 0', fontSize: '0.88rem', color: 'var(--apple-text-secondary)' }}>
            Revenue comparison & individual contributions — <strong>{periodLabel}</strong>
          </p>
        </div>

        {/* Period & Month Switcher */}
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '10px' }}>
          {/* Mode Toggle */}
          <div
            style={{
              display: 'inline-flex',
              background: 'var(--apple-card-bg)',
              border: '1px solid var(--apple-border)',
              borderRadius: '10px',
              padding: '3px'
            }}
          >
            <button
              onClick={() => setViewMode('month')}
              style={{
                padding: '6px 14px',
                borderRadius: '7px',
                border: 'none',
                cursor: 'pointer',
                fontSize: '0.82rem',
                fontWeight: '600',
                background: viewMode === 'month' ? 'var(--apple-accent-blue)' : 'transparent',
                color: viewMode === 'month' ? '#fff' : 'var(--apple-text-secondary)',
                transition: 'all 0.2s ease'
              }}
            >
              Monthly
            </button>
            <button
              onClick={() => setViewMode('all')}
              style={{
                padding: '6px 14px',
                borderRadius: '7px',
                border: 'none',
                cursor: 'pointer',
                fontSize: '0.82rem',
                fontWeight: '600',
                background: viewMode === 'all' ? 'var(--apple-accent-blue)' : 'transparent',
                color: viewMode === 'all' ? '#fff' : 'var(--apple-text-secondary)',
                transition: 'all 0.2s ease'
              }}
            >
              All Time
            </button>
          </div>

          {/* Month Stepper & Dropdown */}
          {viewMode === 'month' && (
            <div
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '4px',
                background: 'var(--apple-card-bg)',
                border: '1px solid var(--apple-border)',
                borderRadius: '10px',
                padding: '4px 6px'
              }}
            >
              <button
                onClick={() => setSelectedMonth(prev => shiftMonth(prev, -1))}
                title="Previous Month"
                style={{
                  background: 'transparent',
                  border: 'none',
                  color: 'var(--apple-text-primary)',
                  cursor: 'pointer',
                  padding: '5px',
                  borderRadius: '6px',
                  display: 'flex',
                  alignItems: 'center'
                }}
              >
                <ChevronLeft size={17} />
              </button>

              <Calendar size={14} style={{ color: 'var(--apple-text-secondary)', marginLeft: '2px' }} />
              <select
                value={selectedMonth}
                onChange={(e) => setSelectedMonth(e.target.value)}
                style={{
                  background: 'transparent',
                  border: 'none',
                  color: 'var(--apple-text-primary)',
                  fontSize: '0.85rem',
                  fontWeight: '600',
                  cursor: 'pointer',
                  outline: 'none',
                  padding: '4px 6px'
                }}
              >
                {availableMonths.map((m) => (
                  <option key={m} value={m} style={{ background: 'var(--apple-card-bg)', color: 'var(--apple-text-primary)' }}>
                    {formatRevenueMonth(m)}
                  </option>
                ))}
              </select>

              <button
                onClick={() => setSelectedMonth(prev => shiftMonth(prev, 1))}
                title="Next Month"
                style={{
                  background: 'transparent',
                  border: 'none',
                  color: 'var(--apple-text-primary)',
                  cursor: 'pointer',
                  padding: '5px',
                  borderRadius: '6px',
                  display: 'flex',
                  alignItems: 'center'
                }}
              >
                <ChevronRight size={17} />
              </button>
            </div>
          )}
        </div>
      </div>

      {/* ── Top Comparison Cards (NEXUS vs ATLAS vs PROSUMMITS VIZAG vs OTHER) ── */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(230px, 1fr))',
          gap: '16px',
          marginBottom: '16px'
        }}
      >
        {/* NEXUS Summary Card */}
        <GroupSummaryCard
          title="NEXUS"
          accent="#3b82f6"
          accentSoft="rgba(59, 130, 246, 0.12)"
          data={nexus}
          sharePct={nexusShare}
          isLeading={leader?.key === 'NEXUS'}
        />

        {/* ATLAS Summary Card */}
        <GroupSummaryCard
          title="ATLAS"
          accent="#10b981"
          accentSoft="rgba(16, 185, 129, 0.12)"
          data={atlas}
          sharePct={atlasShare}
          isLeading={leader?.key === 'ATLAS'}
        />

        {/* PROSUMMITS VIZAG Summary Card */}
        <GroupSummaryCard
          title="PROSUMMITS VIZAG"
          accent="#f59e0b"
          accentSoft="rgba(245, 158, 11, 0.12)"
          data={vizag}
          sharePct={vizagShare}
          isLeading={leader?.key === 'VIZAG'}
        />

        {/* OTHER Summary Card */}
        <GroupSummaryCard
          title="OTHER"
          accent="#8b5cf6"
          accentSoft="rgba(139, 92, 246, 0.12)"
          data={other}
          sharePct={otherShare}
          isLeading={leader?.key === 'OTHER'}
        />
      </div>

      {/* ── Visual Head-to-Head Split Bar ── */}
      <div
        className="card"
        style={{
          background: 'var(--apple-card-bg)',
          border: '1px solid var(--apple-border)',
          borderRadius: '16px',
          padding: '18px 22px',
          marginBottom: '24px'
        }}
      >
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: '12px',
            marginBottom: '12px'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '0.88rem', fontWeight: '600', color: 'var(--apple-text-primary)' }}>
            <TrendingUp size={16} style={{ color: 'var(--apple-accent-blue)' }} />
            <span>Combined Total: {fmtCurrency(combinedTotal)}</span>
          </div>

          <div style={{ fontSize: '0.84rem', color: 'var(--apple-text-secondary)', fontWeight: '500' }}>
            {!leader ? (
              <span>{combinedTotal === 0 ? 'No revenue recorded for this period' : 'Top groups are tied'}</span>
            ) : (
              <span>
                <strong style={{ color: leader.color }}>{leader.label}</strong> leads {rankedGroups[1].label} by{' '}
                <strong style={{ color: 'var(--apple-text-primary)' }}>{fmtCurrency(leadDiff)}</strong>
              </span>
            )}
          </div>
        </div>

        {/* Split Bar */}
        <div
          style={{
            display: 'flex',
            height: '12px',
            borderRadius: '999px',
            overflow: 'hidden',
            background: 'rgba(128, 128, 128, 0.15)'
          }}
        >
          <div
            style={{
              width: `${nexusShare}%`,
              background: 'linear-gradient(90deg, #2563eb, #60a5fa)',
              transition: 'width 0.4s ease'
            }}
            title={`NEXUS: ${nexusShare.toFixed(1)}%`}
          />
          <div
            style={{
              width: `${atlasShare}%`,
              background: 'linear-gradient(90deg, #059669, #34d399)',
              transition: 'width 0.4s ease'
            }}
            title={`ATLAS: ${atlasShare.toFixed(1)}%`}
          />
          <div
            style={{
              width: `${vizagShare}%`,
              background: 'linear-gradient(90deg, #d97706, #fbbf24)',
              transition: 'width 0.4s ease'
            }}
            title={`PROSUMMITS VIZAG: ${vizagShare.toFixed(1)}%`}
          />
          <div
            style={{
              width: `${otherShare}%`,
              background: 'linear-gradient(90deg, #7c3aed, #a78bfa)',
              transition: 'width 0.4s ease'
            }}
            title={`OTHER: ${otherShare.toFixed(1)}%`}
          />
        </div>

        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            justifyContent: 'space-between',
            gap: '10px',
            marginTop: '8px',
            fontSize: '0.78rem',
            fontWeight: '600'
          }}
        >
          <span style={{ color: '#3b82f6' }}>NEXUS ({nexusShare.toFixed(1)}%)</span>
          <span style={{ color: '#10b981' }}>ATLAS ({atlasShare.toFixed(1)}%)</span>
          <span style={{ color: '#f59e0b' }}>PROSUMMITS VIZAG ({vizagShare.toFixed(1)}%)</span>
          <span style={{ color: '#8b5cf6' }}>OTHER ({otherShare.toFixed(1)}%)</span>
        </div>
      </div>

      {/* ── Quick Member Search ── */}
      <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: '14px' }}>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '8px',
            background: 'var(--apple-card-bg)',
            border: '1px solid var(--apple-border)',
            borderRadius: '10px',
            padding: '7px 12px',
            width: '100%',
            maxWidth: '280px'
          }}
        >
          <Search size={14} style={{ color: 'var(--apple-text-secondary)', flexShrink: 0 }} />
          <input
            type="text"
            placeholder="Filter member or team..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            style={{
              background: 'transparent',
              border: 'none',
              outline: 'none',
              color: 'var(--apple-text-primary)',
              fontSize: '0.84rem',
              width: '100%'
            }}
          />
        </div>
      </div>

      {/* ── Side-by-Side Employee Contributions ── */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))',
          gap: '18px',
          alignItems: 'start'
        }}
      >
        <MemberContributionTable
          title="NEXUS"
          accent="#3b82f6"
          accentSoft="rgba(59, 130, 246, 0.12)"
          total={nexus.total}
          totalCount={nexus.count}
          members={filteredNexusMembers}
        />

        <MemberContributionTable
          title="ATLAS"
          accent="#10b981"
          accentSoft="rgba(16, 185, 129, 0.12)"
          total={atlas.total}
          totalCount={atlas.count}
          members={filteredAtlasMembers}
        />

        <MemberContributionTable
          title="PROSUMMITS VIZAG"
          accent="#f59e0b"
          accentSoft="rgba(245, 158, 11, 0.12)"
          total={vizag.total}
          totalCount={vizag.count}
          members={filteredVizagMembers}
        />

        <MemberContributionTable
          title="OTHER"
          accent="#8b5cf6"
          accentSoft="rgba(139, 92, 246, 0.12)"
          total={other.total}
          totalCount={other.count}
          members={filteredOtherMembers}
        />
      </div>
    </div>
  )
}

function GroupSummaryCard({ title, accent, accentSoft, data, sharePct, isLeading }) {
  return (
    <div
      className="card"
      style={{
        background: 'var(--apple-card-bg)',
        border: `1px solid ${isLeading ? accent : 'var(--apple-border)'}`,
        borderRadius: '16px',
        padding: '22px 24px',
        position: 'relative',
        overflow: 'hidden'
      }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
          <span
            style={{
              width: '10px',
              height: '10px',
              borderRadius: '50%',
              background: accent,
              display: 'inline-block'
            }}
          />
          <span style={{ fontSize: '1.05rem', fontWeight: '700', letterSpacing: '0.04em', color: 'var(--apple-text-primary)' }}>
            {title}
          </span>
        </div>

        {isLeading && (
          <span
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '5px',
              padding: '4px 10px',
              borderRadius: '999px',
              fontSize: '0.73rem',
              fontWeight: '700',
              background: accentSoft,
              color: accent
            }}
          >
            <Trophy size={12} /> Leading
          </span>
        )}
      </div>

      <div style={{ fontSize: '2rem', fontWeight: '800', color: 'var(--apple-text-primary)', letterSpacing: '-0.02em', marginBottom: '14px' }}>
        {fmtCurrency(data.total)}
      </div>

      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(3, 1fr)',
          gap: '10px',
          paddingTop: '12px',
          borderTop: '1px solid var(--apple-border)'
        }}
      >
        <div>
          <div style={{ fontSize: '0.72rem', color: 'var(--apple-text-secondary)', marginBottom: '2px' }}>Members</div>
          <div style={{ fontSize: '0.9rem', fontWeight: '700', color: 'var(--apple-text-primary)' }}>
            {data.contributors} / {data.count}
          </div>
        </div>
        <div>
          <div style={{ fontSize: '0.72rem', color: 'var(--apple-text-secondary)', marginBottom: '2px' }}>Avg / Member</div>
          <div style={{ fontSize: '0.9rem', fontWeight: '700', color: 'var(--apple-text-primary)' }}>
            {fmtCurrency(data.average)}
          </div>
        </div>
        <div>
          <div style={{ fontSize: '0.72rem', color: 'var(--apple-text-secondary)', marginBottom: '2px' }}>Share</div>
          <div style={{ fontSize: '0.9rem', fontWeight: '700', color: accent }}>
            {sharePct.toFixed(1)}%
          </div>
        </div>
      </div>
    </div>
  )
}

function MemberContributionTable({ title, accent, accentSoft, total, totalCount, members }) {
  return (
    <div
      className="card"
      style={{
        background: 'var(--apple-card-bg)',
        border: '1px solid var(--apple-border)',
        borderRadius: '16px',
        overflow: 'hidden'
      }}
    >
      {/* Card Header */}
      <div
        style={{
          padding: '16px 20px',
          borderBottom: '1px solid var(--apple-border)',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center'
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <Users size={16} style={{ color: accent }} />
          <span style={{ fontWeight: '700', fontSize: '0.95rem', color: 'var(--apple-text-primary)' }}>
            {title} Contributions
          </span>
          <span
            style={{
              fontSize: '0.74rem',
              fontWeight: '600',
              padding: '2px 8px',
              borderRadius: '999px',
              background: accentSoft,
              color: accent
            }}
          >
            {totalCount}
          </span>
        </div>
        <span style={{ fontWeight: '700', fontSize: '0.92rem', color: accent }}>
          {fmtCurrency(total)}
        </span>
      </div>

      {/* Rows */}
      <div style={{ padding: '6px 0' }}>
        {members.length === 0 ? (
          <div style={{ padding: '28px 20px', textAlign: 'center', color: 'var(--apple-text-secondary)', fontSize: '0.85rem' }}>
            No matching members.
          </div>
        ) : (
          members.map((m) => (
            <div
              key={m.id}
              style={{
                padding: '11px 20px',
                borderBottom: '1px solid var(--apple-border)',
                display: 'flex',
                flexDirection: 'column',
                gap: '6px'
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0 }}>
                  <span
                    style={{
                      width: '24px',
                      fontSize: '0.78rem',
                      fontWeight: '700',
                      color: m.rank <= 3 && m.revenue > 0 ? accent : 'var(--apple-text-secondary)',
                      flexShrink: 0
                    }}
                  >
                    #{m.rank}
                  </span>
                  <div style={{ minWidth: 0 }}>
                    <div
                      style={{
                        fontSize: '0.88rem',
                        fontWeight: '600',
                        color: 'var(--apple-text-primary)',
                        whiteSpace: 'nowrap',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis'
                      }}
                    >
                      {m.name}
                    </div>
                    {m.team && (
                      <div style={{ fontSize: '0.72rem', color: 'var(--apple-text-secondary)' }}>
                        {m.team}
                      </div>
                    )}
                  </div>
                </div>

                <div style={{ textAlign: 'right', flexShrink: 0 }}>
                  <div
                    style={{
                      fontSize: '0.9rem',
                      fontWeight: '700',
                      color: m.revenue > 0 ? 'var(--apple-text-primary)' : 'var(--apple-text-secondary)'
                    }}
                  >
                    {fmtCurrency(m.revenue)}
                  </div>
                  <div style={{ fontSize: '0.72rem', color: 'var(--apple-text-secondary)' }}>
                    {m.sharePct.toFixed(1)}%
                  </div>
                </div>
              </div>

              {/* Contribution Progress Bar */}
              <div
                style={{
                  height: '4px',
                  borderRadius: '999px',
                  background: 'rgba(128, 128, 128, 0.12)',
                  overflow: 'hidden',
                  marginLeft: '34px'
                }}
              >
                <div
                  style={{
                    width: `${Math.min(100, m.sharePct)}%`,
                    height: '100%',
                    background: accent,
                    borderRadius: '999px',
                    transition: 'width 0.35s ease'
                  }}
                />
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  )
}
