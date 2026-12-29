import { useState, useEffect, useMemo, useRef } from 'react'
import { supabase } from '../../supabaseClient'
import {
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  Trophy,
  Users,
  Calendar,
  TrendingUp,
  Search,
  Layers,
  Filter,
  X,
  RotateCcw,
  Check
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
  const [selectedGroup, setSelectedGroup] = useState('ALL') // 'ALL' | 'NEXUS' | 'ATLAS' | 'VIZAG' | 'OTHER'
  const [revenueFilter, setRevenueFilter] = useState('all') // 'all' | 'with' | 'without'

  const handleSelectGroup = (groupKey) => {
    setSelectedGroup(groupKey)
  }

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

  const groupConfigs = useMemo(() => [
    {
      key: 'NEXUS',
      label: 'NEXUS',
      pillLabel: 'NEXUS',
      accent: '#3b82f6',
      accentSoft: 'rgba(59, 130, 246, 0.12)',
      data: nexus,
      sharePct: nexusShare
    },
    {
      key: 'ATLAS',
      label: 'ATLAS',
      pillLabel: 'ATLAS',
      accent: '#10b981',
      accentSoft: 'rgba(16, 185, 129, 0.12)',
      data: atlas,
      sharePct: atlasShare
    },
    {
      key: 'VIZAG',
      label: 'PROSUMMITS VIZAG',
      pillLabel: 'PROSUMMITS',
      accent: '#f59e0b',
      accentSoft: 'rgba(245, 158, 11, 0.12)',
      data: vizag,
      sharePct: vizagShare
    },
    {
      key: 'OTHER',
      label: 'OTHER',
      pillLabel: 'OTHER',
      accent: '#8b5cf6',
      accentSoft: 'rgba(139, 92, 246, 0.12)',
      data: other,
      sharePct: otherShare
    }
  ], [nexus, atlas, vizag, other, nexusShare, atlasShare, vizagShare, otherShare])

  const totalMembersCount = nexus.count + atlas.count + vizag.count + other.count
  const activeGroupConfig = useMemo(
    () => groupConfigs.find(g => g.key === selectedGroup) || null,
    [groupConfigs, selectedGroup]
  )

  const q = searchQuery.trim().toLowerCase()

  // Unified list of all members across all groups (for "All Members" view)
  const allMembersCombined = useMemo(() => {
    const flat = groupConfigs.flatMap(g =>
      g.data.members.map(m => ({
        ...m,
        groupKey: g.key,
        groupLabel: g.pillLabel,
        groupFullLabel: g.label,
        groupAccent: g.accent,
        groupAccentSoft: g.accentSoft,
        globalSharePct: combinedTotal > 0 ? (m.revenue / combinedTotal) * 100 : 0
      }))
    )
    flat.sort((a, b) => b.revenue - a.revenue || a.name.localeCompare(b.name))
    return flat.map((m, idx) => ({ ...m, globalRank: idx + 1 }))
  }, [groupConfigs, combinedTotal])

  const displayedMembers = useMemo(() => {
    let list = selectedGroup === 'ALL'
      ? allMembersCombined
      : (activeGroupConfig?.data.members || []).map(m => ({
          ...m,
          groupKey: activeGroupConfig.key,
          groupLabel: activeGroupConfig.pillLabel,
          groupFullLabel: activeGroupConfig.label,
          groupAccent: activeGroupConfig.accent,
          groupAccentSoft: activeGroupConfig.accentSoft,
          globalRank: m.rank,
          globalSharePct: m.sharePct
        }))

    if (revenueFilter === 'with') {
      list = list.filter(m => m.revenue > 0)
    } else if (revenueFilter === 'without') {
      list = list.filter(m => m.revenue <= 0)
    }

    if (q) {
      list = list.filter(
        m =>
          m.name.toLowerCase().includes(q) ||
          m.team.toLowerCase().includes(q) ||
          m.groupLabel.toLowerCase().includes(q)
      )
    }

    return list
  }, [selectedGroup, allMembersCombined, activeGroupConfig, revenueFilter, q])

  const totalContributorsCount = nexus.contributors + atlas.contributors + vizag.contributors + other.contributors
  const activeScopeTotalCount = selectedGroup === 'ALL' ? totalMembersCount : (activeGroupConfig?.data.count || 0)
  const activeScopeContributorsCount = selectedGroup === 'ALL' ? totalContributorsCount : (activeGroupConfig?.data.contributors || 0)
  const activeScopeNoRevenueCount = activeScopeTotalCount - activeScopeContributorsCount
  const activeScopeRevenueTotal = selectedGroup === 'ALL' ? combinedTotal : (activeGroupConfig?.data.total || 0)
  const displayedRevenueSum = useMemo(
    () => displayedMembers.reduce((acc, m) => acc + m.revenue, 0),
    [displayedMembers]
  )

  const teamDropdownOptions = useMemo(() => [
    {
      value: 'ALL',
      label: 'All Members',
      count: totalMembersCount,
      accent: 'var(--apple-accent-blue)',
      accentSoft: 'rgba(59, 130, 246, 0.12)',
      icon: Users
    },
    ...groupConfigs.map(g => ({
      value: g.key,
      label: g.pillLabel,
      count: g.data.count,
      accent: g.accent,
      accentSoft: g.accentSoft,
      dot: g.accent
    }))
  ], [groupConfigs, totalMembersCount])

  const revenueDropdownOptions = useMemo(() => [
    {
      value: 'all',
      label: 'Both',
      count: activeScopeTotalCount,
      accent: activeGroupConfig ? activeGroupConfig.accent : 'var(--apple-accent-blue)',
      accentSoft: activeGroupConfig ? activeGroupConfig.accentSoft : 'rgba(59, 130, 246, 0.12)',
      icon: Filter
    },
    {
      value: 'with',
      label: 'With Revenue',
      count: activeScopeContributorsCount,
      accent: '#10b981',
      accentSoft: 'rgba(16, 185, 129, 0.12)',
      dot: '#10b981'
    },
    {
      value: 'without',
      label: 'No Revenue',
      count: activeScopeNoRevenueCount,
      accent: '#64748b',
      accentSoft: 'rgba(100, 116, 139, 0.14)',
      dot: '#94a3b8'
    }
  ], [activeScopeTotalCount, activeScopeContributorsCount, activeScopeNoRevenueCount, activeGroupConfig])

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
        {groupConfigs.map(g => (
          <GroupSummaryCard
            key={g.key}
            title={g.label}
            accent={g.accent}
            accentSoft={g.accentSoft}
            data={g.data}
            sharePct={g.sharePct}
            isLeading={leader?.key === g.key}
            isSelected={selectedGroup === g.key}
            onClick={() => handleSelectGroup(selectedGroup === g.key ? 'ALL' : g.key)}
          />
        ))}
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

      {/* ── Clean Single-Row Filter Toolbar (Custom Styled Dropdowns + Search) ── */}
      <style>{`
        .na-row { transition: background-color 0.15s ease; }
        .na-row:hover { background-color: rgba(128, 128, 128, 0.05); }
        .na-select-wrap:focus-within { border-color: var(--apple-accent-blue) !important; box-shadow: 0 0 0 3px rgba(59, 130, 246, 0.14); }
        .na-group-badge:hover { filter: brightness(0.92); transform: translateY(-1px); }
        .na-dd-trigger:hover { background: rgba(128, 128, 128, 0.09) !important; }
        .na-dd-item { transition: background-color 0.12s ease; }
        .na-dd-item:hover { background-color: rgba(128, 128, 128, 0.08) !important; }
        @keyframes naDropdownIn {
          from { opacity: 0; transform: translateY(-4px) scale(0.98); }
          to { opacity: 1; transform: translateY(0) scale(1); }
        }
      `}</style>
      <div
        className="card"
        style={{
          position: 'relative',
          zIndex: 20,
          background: 'var(--apple-card-bg)',
          border: '1px solid var(--apple-border)',
          borderRadius: '14px',
          padding: '12px 16px',
          marginBottom: '18px',
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '12px'
        }}
      >
        {/* Left: Team & Revenue Dropdowns */}
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '10px' }}>
          <StyledDropdown
            ariaLabel="Filter by team"
            value={selectedGroup}
            options={teamDropdownOptions}
            onChange={handleSelectGroup}
            minWidth="178px"
          />

          <StyledDropdown
            ariaLabel="Filter by revenue status"
            value={revenueFilter}
            options={revenueDropdownOptions}
            onChange={setRevenueFilter}
            minWidth="176px"
          />

          {/* Reset Filters Button */}
          {(selectedGroup !== 'ALL' || revenueFilter !== 'all' || searchQuery.trim()) && (
            <button
              type="button"
              onClick={() => {
                setSelectedGroup('ALL')
                setRevenueFilter('all')
                setSearchQuery('')
              }}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '5px',
                height: '38px',
                padding: '0 12px',
                borderRadius: '10px',
                border: '1px solid var(--apple-border)',
                background: 'transparent',
                color: 'var(--apple-text-secondary)',
                fontSize: '0.8rem',
                fontWeight: '600',
                cursor: 'pointer',
                transition: 'all 0.15s ease'
              }}
            >
              <RotateCcw size={13} />
              <span>Reset</span>
            </button>
          )}
        </div>

        {/* Right: Count + Search Input */}
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '12px', flex: '1 1 auto', justifyContent: 'flex-end' }}>
          <span style={{ fontSize: '0.8rem', color: 'var(--apple-text-secondary)', whiteSpace: 'nowrap' }}>
            Showing <strong style={{ color: 'var(--apple-text-primary)' }}>{displayedMembers.length}</strong> of{' '}
            <strong style={{ color: 'var(--apple-text-primary)' }}>{activeScopeTotalCount}</strong>
          </span>

          <div
            className="na-select-wrap"
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
              background: 'rgba(128, 128, 128, 0.05)',
              border: '1px solid var(--apple-border)',
              borderRadius: '10px',
              padding: '0 12px',
              height: '38px',
              width: '100%',
              maxWidth: '250px',
              transition: 'border-color 0.2s ease, box-shadow 0.2s ease'
            }}
          >
            <Search size={14} style={{ color: 'var(--apple-text-secondary)', flexShrink: 0 }} />
            <input
              type="text"
              placeholder="Search member or team..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              style={{
                background: 'transparent',
                border: 'none',
                outline: 'none',
                color: 'var(--apple-text-primary)',
                fontSize: '0.83rem',
                width: '100%'
              }}
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                title="Clear search"
                style={{
                  background: 'transparent',
                  border: 'none',
                  padding: '2px',
                  cursor: 'pointer',
                  color: 'var(--apple-text-secondary)',
                  display: 'flex',
                  alignItems: 'center'
                }}
              >
                <X size={13} />
              </button>
            )}
          </div>
        </div>
      </div>

      {/* ── Unified Clean Contributions Table ── */}
      <ContributionsLeaderboardTable
        title={activeGroupConfig ? `${activeGroupConfig.label} Contributions` : 'All Members Contributions'}
        accent={activeGroupConfig ? activeGroupConfig.accent : 'var(--apple-accent-blue)'}
        accentSoft={activeGroupConfig ? activeGroupConfig.accentSoft : 'rgba(59, 130, 246, 0.12)'}
        total={activeScopeRevenueTotal}
        displayedSum={displayedRevenueSum}
        totalCount={activeScopeTotalCount}
        members={displayedMembers}
        showGroupColumn={selectedGroup === 'ALL'}
        revenueFilter={revenueFilter}
        hasSearch={Boolean(q)}
        onSelectGroup={handleSelectGroup}
      />
    </div>
  )
}

function StyledDropdown({ ariaLabel, value, options, onChange, minWidth = '175px' }) {
  const [open, setOpen] = useState(false)
  const containerRef = useRef(null)
  const selected = options.find(o => o.value === value) || options[0]
  const SelectedIcon = selected?.icon

  useEffect(() => {
    if (!open) return
    const handleClickOutside = (e) => {
      if (containerRef.current && !containerRef.current.contains(e.target)) {
        setOpen(false)
      }
    }
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', handleClickOutside)
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('mousedown', handleClickOutside)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [open])

  return (
    <div ref={containerRef} style={{ position: 'relative', minWidth }}>
      <button
        type="button"
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        className="na-dd-trigger"
        onClick={() => setOpen(prev => !prev)}
        style={{
          width: '100%',
          height: '38px',
          padding: '0 12px',
          borderRadius: '10px',
          border: `1px solid ${open ? selected.accent : 'var(--apple-border)'}`,
          boxShadow: open ? `0 0 0 3px ${selected.accentSoft}` : 'none',
          background: 'rgba(128, 128, 128, 0.05)',
          color: 'var(--apple-text-primary)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '10px',
          cursor: 'pointer',
          fontSize: '0.84rem',
          fontWeight: '600',
          transition: 'all 0.18s ease'
        }}
      >
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', minWidth: 0 }}>
          {selected.dot ? (
            <span
              style={{
                width: '8px',
                height: '8px',
                borderRadius: '50%',
                background: selected.dot,
                flexShrink: 0
              }}
            />
          ) : SelectedIcon ? (
            <SelectedIcon size={14} style={{ color: selected.accent, flexShrink: 0 }} />
          ) : null}
          <span style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
            {selected.label}
          </span>
          <span
            style={{
              fontSize: '0.72rem',
              fontWeight: '700',
              padding: '1px 7px',
              borderRadius: '999px',
              background: selected.accentSoft,
              color: selected.accent,
              fontVariantNumeric: 'tabular-nums'
            }}
          >
            {selected.count}
          </span>
        </span>

        <ChevronDown
          size={14}
          style={{
            color: 'var(--apple-text-secondary)',
            flexShrink: 0,
            transform: open ? 'rotate(180deg)' : 'rotate(0deg)',
            transition: 'transform 0.18s ease'
          }}
        />
      </button>

      {open && (
        <div
          role="listbox"
          aria-label={ariaLabel}
          style={{
            position: 'absolute',
            top: 'calc(100% + 6px)',
            left: 0,
            minWidth: '100%',
            width: 'max-content',
            background: 'var(--apple-card-bg)',
            border: '1px solid var(--apple-border)',
            borderRadius: '12px',
            padding: '6px',
            boxShadow: '0 12px 32px rgba(0, 0, 0, 0.12), 0 2px 6px rgba(0, 0, 0, 0.06)',
            zIndex: 50,
            animation: 'naDropdownIn 0.16s ease'
          }}
        >
          {options.map(opt => {
            const isSelected = opt.value === value
            const OptIcon = opt.icon
            return (
              <button
                key={opt.value}
                type="button"
                role="option"
                aria-selected={isSelected}
                className="na-dd-item"
                onClick={() => {
                  onChange(opt.value)
                  setOpen(false)
                }}
                style={{
                  width: '100%',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '14px',
                  padding: '8px 10px',
                  borderRadius: '8px',
                  border: 'none',
                  background: isSelected ? opt.accentSoft : 'transparent',
                  color: isSelected ? opt.accent : 'var(--apple-text-primary)',
                  fontSize: '0.83rem',
                  fontWeight: isSelected ? '700' : '500',
                  cursor: 'pointer',
                  textAlign: 'left'
                }}
              >
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '8px' }}>
                  {opt.dot ? (
                    <span
                      style={{
                        width: '7px',
                        height: '7px',
                        borderRadius: '50%',
                        background: opt.dot,
                        flexShrink: 0
                      }}
                    />
                  ) : OptIcon ? (
                    <OptIcon size={13} style={{ color: opt.accent, flexShrink: 0 }} />
                  ) : null}
                  <span>{opt.label}</span>
                </span>

                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '7px' }}>
                  <span
                    style={{
                      fontSize: '0.72rem',
                      fontWeight: '700',
                      padding: '1px 7px',
                      borderRadius: '999px',
                      background: isSelected ? 'rgba(255, 255, 255, 0.65)' : 'rgba(128, 128, 128, 0.1)',
                      color: isSelected ? opt.accent : 'var(--apple-text-secondary)',
                      fontVariantNumeric: 'tabular-nums'
                    }}
                  >
                    {opt.count}
                  </span>
                  <span style={{ width: '14px', display: 'inline-flex', justifyContent: 'center' }}>
                    {isSelected && <Check size={14} style={{ color: opt.accent }} />}
                  </span>
                </span>
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}

function GroupSummaryCard({ title, accent, accentSoft, data, sharePct, isLeading, isSelected, onClick }) {
  return (
    <div
      className="card"
      onClick={onClick}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          onClick?.()
        }
      }}
      style={{
        background: 'var(--apple-card-bg)',
        border: `1px solid ${isSelected || isLeading ? accent : 'var(--apple-border)'}`,
        boxShadow: isSelected ? `0 0 0 3px ${accentSoft}` : undefined,
        borderRadius: '16px',
        padding: '22px 24px',
        position: 'relative',
        overflow: 'hidden',
        cursor: 'pointer',
        transition: 'border-color 0.2s ease, box-shadow 0.2s ease, transform 0.2s ease'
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

function ContributionsLeaderboardTable({
  title,
  accent,
  accentSoft,
  total,
  displayedSum,
  totalCount,
  members,
  showGroupColumn,
  revenueFilter,
  hasSearch,
  onSelectGroup
}) {
  const isFiltered = members.length !== totalCount
  const emptyMessage = hasSearch
    ? 'No matching members found.'
    : revenueFilter === 'without'
      ? `All members here have recorded revenue for this period.`
      : revenueFilter === 'with'
        ? `No members with revenue for this period.`
        : 'No members in this group.'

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
          padding: '16px 22px',
          borderBottom: '1px solid var(--apple-border)',
          display: 'flex',
          flexWrap: 'wrap',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: '12px'
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
          <Users size={17} style={{ color: accent }} />
          <span style={{ fontWeight: '700', fontSize: '0.98rem', color: 'var(--apple-text-primary)', letterSpacing: '-0.01em' }}>
            {title}
          </span>
          <span
            style={{
              fontSize: '0.74rem',
              fontWeight: '700',
              padding: '2px 9px',
              borderRadius: '999px',
              background: accentSoft,
              color: accent
            }}
          >
            {isFiltered ? `${members.length} / ${totalCount}` : totalCount}
          </span>
          {revenueFilter !== 'all' && (
            <span
              style={{
                fontSize: '0.73rem',
                fontWeight: '600',
                padding: '2px 9px',
                borderRadius: '999px',
                background: revenueFilter === 'with' ? 'rgba(16, 185, 129, 0.12)' : 'rgba(100, 116, 139, 0.14)',
                color: revenueFilter === 'with' ? '#10b981' : '#64748b'
              }}
            >
              {revenueFilter === 'with' ? 'With Revenue' : 'No Revenue'}
            </span>
          )}
        </div>

        <div style={{ display: 'flex', alignItems: 'baseline', gap: '8px', fontVariantNumeric: 'tabular-nums' }}>
          {isFiltered && (
            <span style={{ fontSize: '0.78rem', color: 'var(--apple-text-secondary)' }}>
              Filtered: <strong style={{ color: 'var(--apple-text-primary)' }}>{fmtCurrency(displayedSum)}</strong> ·
            </span>
          )}
          <span style={{ fontWeight: '700', fontSize: '1rem', color: accent }}>
            {fmtCurrency(total)}
          </span>
        </div>
      </div>

      {/* Table Body */}
      {members.length === 0 ? (
        <div style={{ padding: '44px 20px', textAlign: 'center', color: 'var(--apple-text-secondary)', fontSize: '0.88rem' }}>
          {emptyMessage}
        </div>
      ) : (
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', minWidth: '640px', borderCollapse: 'collapse' }}>
            <thead>
              <tr
                style={{
                  background: 'rgba(128, 128, 128, 0.04)',
                  borderBottom: '1px solid var(--apple-border)',
                  textAlign: 'left',
                  fontSize: '0.72rem',
                  fontWeight: '700',
                  textTransform: 'uppercase',
                  letterSpacing: '0.05em',
                  color: 'var(--apple-text-secondary)'
                }}
              >
                <th style={{ padding: '11px 16px 11px 22px', width: '64px' }}>Rank</th>
                <th style={{ padding: '11px 16px' }}>Member</th>
                {showGroupColumn ? (
                  <th style={{ padding: '11px 16px', width: '150px' }}>Group</th>
                ) : (
                  <th style={{ padding: '11px 16px', width: '170px' }}>Team</th>
                )}
                <th style={{ padding: '11px 16px', width: '220px' }}>
                  {showGroupColumn ? 'Share of Total' : 'Team Share'}
                </th>
                <th style={{ padding: '11px 22px 11px 16px', textAlign: 'right', width: '140px' }}>Revenue</th>
              </tr>
            </thead>
            <tbody>
              {members.map((m) => {
                const rowAccent = showGroupColumn ? m.groupAccent : accent
                const rowAccentSoft = showGroupColumn ? m.groupAccentSoft : accentSoft
                const rank = showGroupColumn ? m.globalRank : m.rank
                const share = showGroupColumn ? m.globalSharePct : m.sharePct
                const isTopThree = rank <= 3 && m.revenue > 0

                return (
                  <tr
                    key={m.id}
                    className="na-row"
                    style={{
                      borderBottom: '1px solid var(--apple-border)'
                    }}
                  >
                    {/* Rank */}
                    <td style={{ padding: '12px 16px 12px 22px', verticalAlign: 'middle' }}>
                      <span
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          minWidth: '30px',
                          height: '24px',
                          padding: '0 7px',
                          borderRadius: '7px',
                          fontSize: '0.78rem',
                          fontWeight: '700',
                          fontVariantNumeric: 'tabular-nums',
                          background: isTopThree ? rowAccentSoft : 'transparent',
                          color: isTopThree ? rowAccent : 'var(--apple-text-secondary)'
                        }}
                      >
                        #{rank}
                      </span>
                    </td>

                    {/* Member */}
                    <td style={{ padding: '12px 16px', verticalAlign: 'middle' }}>
                      <div style={{ fontSize: '0.9rem', fontWeight: '600', color: 'var(--apple-text-primary)' }}>
                        {m.name}
                      </div>
                      {showGroupColumn && m.team && (
                        <div style={{ fontSize: '0.73rem', color: 'var(--apple-text-secondary)', marginTop: '1px' }}>
                          {m.team}
                        </div>
                      )}
                    </td>

                    {/* Group Badge (All Members) or Team Name (Single Group) */}
                    <td style={{ padding: '12px 16px', verticalAlign: 'middle' }}>
                      {showGroupColumn ? (
                        <button
                          type="button"
                          className="na-group-badge"
                          onClick={() => onSelectGroup(m.groupKey)}
                          title={`Filter by ${m.groupFullLabel}`}
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '6px',
                            padding: '4px 10px',
                            borderRadius: '999px',
                            border: 'none',
                            background: m.groupAccentSoft,
                            color: m.groupAccent,
                            fontSize: '0.74rem',
                            fontWeight: '700',
                            cursor: 'pointer',
                            transition: 'all 0.15s ease'
                          }}
                        >
                          <span
                            style={{
                              width: '6px',
                              height: '6px',
                              borderRadius: '50%',
                              background: m.groupAccent
                            }}
                          />
                          {m.groupLabel}
                        </button>
                      ) : (
                        <span style={{ fontSize: '0.82rem', color: 'var(--apple-text-secondary)', fontWeight: '500' }}>
                          {m.team || '—'}
                        </span>
                      )}
                    </td>

                    {/* Share Progress Bar */}
                    <td style={{ padding: '12px 16px', verticalAlign: 'middle' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                        <div
                          style={{
                            flex: 1,
                            height: '6px',
                            borderRadius: '999px',
                            background: 'rgba(128, 128, 128, 0.12)',
                            overflow: 'hidden'
                          }}
                        >
                          <div
                            style={{
                              width: `${Math.min(100, share)}%`,
                              height: '100%',
                              background: rowAccent,
                              borderRadius: '999px',
                              transition: 'width 0.35s ease'
                            }}
                          />
                        </div>
                        <span
                          style={{
                            width: '44px',
                            textAlign: 'right',
                            fontSize: '0.78rem',
                            fontWeight: '600',
                            fontVariantNumeric: 'tabular-nums',
                            color: m.revenue > 0 ? 'var(--apple-text-primary)' : 'var(--apple-text-secondary)'
                          }}
                        >
                          {share.toFixed(1)}%
                        </span>
                      </div>
                    </td>

                    {/* Revenue */}
                    <td
                      style={{
                        padding: '12px 22px 12px 16px',
                        textAlign: 'right',
                        verticalAlign: 'middle',
                        fontVariantNumeric: 'tabular-nums'
                      }}
                    >
                      <span
                        style={{
                          fontSize: '0.92rem',
                          fontWeight: '700',
                          color: m.revenue > 0 ? 'var(--apple-text-primary)' : 'var(--apple-text-secondary)'
                        }}
                      >
                        {fmtCurrency(m.revenue)}
                      </span>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
