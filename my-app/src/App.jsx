import { useEffect, useState, useRef } from 'react'
import { BrowserRouter as Router, Routes, Route, Navigate, useNavigate } from 'react-router-dom'
import AdminRoleManager from './pages/admin/AdminRoleManager'
import { supabase } from './supabaseClient'
import { SpeedInsights } from "@vercel/speed-insights/react"

// Components
import Layout from './components/Layout'
import MaintenanceScreen from './components/MaintenanceScreen'
import PageTracker from './components/PageTracker'
import PullToRefresh from './components/PullToRefresh'
import Login from './pages/homeprofile/Login'
import UserHome from './pages/user/UserHome'
import UserTeam from './pages/user/UserTeam'
import UserRevenue from './pages/user/UserRevenue'
import UserHistoricalRevenue from './pages/user/UserHistoricalRevenue'
import RevenueHistory from './pages/user/RevenueHistory'
import UserDis from './pages/user/UserDis'
import TeamAnalytics from './pages/user/TeamAnalytics'
import TeamManagement from './pages/user/TeamManagement'
import CompleteProfile from './pages/homeprofile/CompleteProfile'
import ProfileSettings from './pages/homeprofile/ProfileSettings'
import ForgotPassword from './pages/homeprofile/ForgotPassword'
import ResetPassword from './pages/homeprofile/ResetPassword'
import Leaderboard from './pages/user/Leaderboard'
import Milestones from './pages/user/Milestones'
import TeamDisReport from './pages/user/TeamDisReport'
import SalesExecutive from './pages/user/SalesExecutive'
import UserReviews from './pages/user/UserReviews'
import UserSettings from './pages/user/UserSettings'
import Attendance from './pages/user/Attendance'
import UserAnnouncements from './pages/user/UserAnnouncements'
import Meetings from './pages/common/Meetings'
import UserAiCopilot from './pages/user/UserAiCopilot'
import UserMailingRoster from './pages/user/UserMailingRoster'
import UserPushNotifications from './pages/user/UserPushNotifications'
import UserStripePayments from './pages/user/UserStripePayments'

import SpeakersList from './pages/crm/SpeakersList'
import SpeakerProfile from './pages/crm/SpeakerProfile'
import AddSpeaker from './pages/crm/AddSpeaker'
// Admin Components
import AdminLayout from './pages/admin/AdminLayout'
import AdminHome from './pages/admin/AdminHome'
import AdminTeams from './pages/admin/AdminTeams'
import AdminRevenue from './pages/admin/AdminRevenue'
import AdminStripePayments from './pages/admin/AdminStripePayments'
import AdminMonthlyStats from './pages/admin/AdminMonthlyStats'
import NexusAtlas from './pages/admin/NexusAtlas'
import AdminDis from './pages/admin/AdminDis'
import AdminSettings from './pages/admin/AdminSettings'
import AdminUsers from './pages/admin/AdminUsers'
import AdminUserControlPanel from './pages/admin/AdminUserControlPanel'
import AdminAnalytics from './pages/admin/AdminAnalytics'
import AdminAuditLogs from './pages/admin/AdminAuditLogs'
import AdminReviews from './pages/admin/AdminReviews'
import MtdContributors from './pages/admin/MtdContributors'

import AdminAiCopilot from './pages/admin/AdminAiCopilot'
import AdminAttendance from './pages/admin/attendance/AdminAttendance'
import AdminAnnouncements from './pages/admin/AdminAnnouncements'
import AdminExportData from './pages/admin/AdminExportData'
import VirtualTemplatesHome from './pages/admin/virtualtemplates/VirtualTemplatesHome'
import Template3 from './pages/admin/virtualtemplates/Template3'
import Testing from './pages/admin/virtualtemplates/Testing'
import AdminShortcuts from './pages/admin/AdminShortcuts'
import AnalyticsBentoPreview from './pages/admin/AnalyticsBentoPreview'
import AdminPushManager from './pages/admin/AdminPushManager'
import { registerServiceWorker } from './utils/pushNotificationHelper'

import { PresenceProvider } from './components/PresenceProvider'

function GlobalShortcuts({ isAdmin, user, shortcutsConfig }) {
  const navigate = useNavigate();

  useEffect(() => {
    const handleKeyDown = (e) => {
      // Do not trigger shortcuts when typing in inputs/textareas
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName) || e.target.isContentEditable) {
        return;
      }

      // Check master toggle
      if (!shortcutsConfig || shortcutsConfig.enabled === false) return;

      // Support both Ctrl on Windows/Linux and Cmd on Mac
      if (e.ctrlKey || e.metaKey) { 
        const key = e.key.toLowerCase();
        const shortcuts = ['l', 'u', 't', 'r', 's', 'd', 'm', 'a'];
        
        if (shortcuts.includes(key) && shortcutsConfig[key] !== false) {
          e.preventDefault();
          if (user) {
            switch (key) {
              case 'l': navigate(isAdmin ? '/admin/leaderboard' : '/leaderboard'); break;
              case 'u': if (isAdmin) navigate('/admin/users'); break;
              case 't': navigate(isAdmin ? '/admin/teams' : '/team'); break;
              case 'r': navigate(isAdmin ? '/admin/revenue' : '/revenue'); break;
              case 's': navigate(isAdmin ? '/admin/settings' : '/settings'); break;
              case 'd': navigate(isAdmin ? '/admin/dis' : '/dis'); break;
              case 'm': navigate(isAdmin ? '/admin/milestones' : '/milestones'); break;
              case 'a': navigate(isAdmin ? '/admin/analytics' : '/team-analytics'); break;
            }
          }
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [navigate, isAdmin, user, shortcutsConfig]);

  return null;
}

function App() {
  const [user, setUser] = useState(null)
  const [hasProfile, setHasProfile] = useState(null)
  const [isAdmin, setIsAdmin] = useState(false)
  const [isHr, setIsHr] = useState(false)
  const [isExecutive, setIsExecutive] = useState(false)
  const [featureAccess, setFeatureAccess] = useState(null)
  const [isDeactivated, setIsDeactivated] = useState(false)
  const [loading, setLoading] = useState(true)
  const [systemSettings, setSystemSettings] = useState({ maintenance_mode: false, show_leaderboard: true })

  // Prevent duplicate profile checks
  const profileFetchedFor = useRef(null)

  useEffect(() => {
    registerServiceWorker()
  }, [])

  useEffect(() => {
    // On mount — restore session from localStorage, no loading flash
    supabase.auth.getSession().then(({ data: { session }, error }) => {
      if (error) {
        console.error("Error getting session:", error)
        setLoading(false)
        return
      }
      handleSession(session, 'INITIAL_SESSION')
    })

    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      // If we already have this exact user loaded, ignore any event except SIGNED_OUT
      // This prevents the page from reloading/resetting state when switching tabs
      if (
        session?.user?.id &&
        profileFetchedFor.current === session.user.id &&
        event !== 'SIGNED_OUT'
      ) {
        return
      }

      handleSession(session, event)
    })

    const fetchSettings = async () => {
      const { data } = await supabase.from('system_settings').select('*').eq('id', 1).maybeSingle()
      if (data) setSystemSettings(data)
    }
    fetchSettings()

    const channel = supabase.channel('system_settings_changes')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'system_settings' }, payload => {
        setSystemSettings(payload.new)
      })
      .subscribe()

    return () => {
      subscription.unsubscribe()
      supabase.removeChannel(channel)
    }
  }, [])

  // Push Notifications for Announcements
  useEffect(() => {
    if (!user) return

    // Request Notification permission
    if (window.Notification && Notification.permission !== "granted") {
      Notification.requestPermission()
    }

    const annChannel = supabase.channel('public:announcements')
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'announcements' }, payload => {
        if (payload.new && payload.new.status === 'published') {
          if (window.Notification && Notification.permission === "granted") {
            new Notification("New Announcement", {
              body: payload.new.title,
              icon: '/allhands_logo_cropped.png'
            });
          }
        }
      })
      .subscribe()

    return () => {
      supabase.removeChannel(annChannel)
    }
  }, [user])

  useEffect(() => {
    if (!user) return

    const profileChannel = supabase.channel(`user_profile_${user.id}`)
      .on('postgres_changes', { 
        event: 'UPDATE', 
        schema: 'public', 
        table: 'profiles',
        filter: `id=eq.${user.id}`
      }, payload => {
        if (payload.new) {
          if (typeof payload.new.is_deactivated !== 'undefined') {
            setIsDeactivated(payload.new.is_deactivated === true)
          }
          if (payload.new.feature_access !== undefined) {
            setFeatureAccess(payload.new.feature_access || null)
          }
        }
      })
      .subscribe()

    return () => {
      supabase.removeChannel(profileChannel)
    }
  }, [user])

  const handleSession = async (session, event) => {
    try {
      const currentUser = session?.user ?? null

      if (!currentUser) {
        // Only reset state if it's explicitly a sign out or initial empty session
        if (event === 'SIGNED_OUT' || event === 'INITIAL_SESSION') {
          setUser(null)
          setHasProfile(false)
          setIsAdmin(false)
          setIsHr(false)
          setIsExecutive(false)
          setIsDeactivated(false)
          profileFetchedFor.current = null
          setLoading(false)
        }
        return
      }

      // Same user already checked — don't re-fetch, just ensure loading is off
      if (profileFetchedFor.current === currentUser.id) {
        setLoading(false)
        return
      }

      // Mark user as being fetched immediately to prevent race conditions
      // (e.g., getSession and onAuthStateChange firing simultaneously)
      profileFetchedFor.current = currentUser.id

      // New user — do full check
      setLoading(true)
      setUser(currentUser)
      setHasProfile(null)
      await checkProfile(currentUser)

    } catch (err) {
      console.error("Session handler error:", err)
      setLoading(false)
    }
  }

  const checkProfile = async (currentUser) => {
    const userId = currentUser.id
    try {
      let data = null

      const res = await supabase
        .from('profiles')
        .select('first_name, profile_completed, platform_role, is_deactivated, feature_access')
        .eq('id', userId)
        .maybeSingle()

      if (res.error) {
        // Fallback if is_deactivated column not migrated yet
        const fallbackRes = await supabase
          .from('profiles')
          .select('first_name, profile_completed, platform_role, feature_access')
          .eq('id', userId)
          .maybeSingle()
        if (fallbackRes.error) throw fallbackRes.error
        data = fallbackRes.data
      } else {
        data = res.data
      }

      if (data) {
        if (data.is_deactivated === true) {
          setIsDeactivated(true)
        } else {
          setIsDeactivated(false)
        }

        const deviceInfo = (() => {
          const ua = navigator.userAgent
          if (/Windows/i.test(ua)) return 'Windows'
          if (/Mac/i.test(ua)) return 'Mac'
          if (/iPhone/i.test(ua)) return 'iPhone'
          if (/iPad/i.test(ua)) return 'iPad'
          if (/Android/i.test(ua)) return 'Android'
          if (/Linux/i.test(ua)) return 'Linux'
          return 'Unknown Device'
        })();

        if (data.platform_role === 'admin' || data.platform_role === 'executive') {
          setIsAdmin(true)
          setIsHr(false)
          setIsExecutive(data.platform_role === 'executive')
          setFeatureAccess(data.feature_access || null)
          setHasProfile(true)
          supabase.from('audit_logs').insert({
            user_id: userId,
            action_type: 'admin_activity',
            details: { description: `${data.platform_role === 'executive' ? 'Executive' : 'Admin'} logged in`, email: currentUser.email, device: deviceInfo }
          }).then()
        } else if (data.platform_role === 'hr') {
          setIsAdmin(false)
          setIsHr(true)
          setIsExecutive(false)
          setFeatureAccess(data.feature_access || null)
          setHasProfile(true)
          supabase.from('audit_logs').insert({
            user_id: userId,
            action_type: 'login',
            details: { email: currentUser.email, device: deviceInfo, role: 'HR' }
          }).then()
        } else {
          setIsAdmin(false)
          setIsHr(false)
          setIsExecutive(false)
          setFeatureAccess(data.feature_access || null)
          const completed = !!data.first_name || data.profile_completed === true
          setHasProfile(completed)
          supabase.from('audit_logs').insert({
            user_id: userId,
            action_type: 'login',
            details: { email: currentUser.email, device: deviceInfo }
          }).then()
        }
      } else {
        // No profile row — check auth metadata as fallback
        const { data: { user: authUser }, error: authError } = await supabase.auth.getUser()
        
        // If there's an auth error (e.g. user deleted in backend but session exists locally), sign them out
        if (authError || !authUser) {
          console.warn("User auth invalid (likely deleted). Signing out...")
          await supabase.auth.signOut()
          setUser(null)
          setHasProfile(false)
          setIsDeactivated(false)
          setIsAdmin(false)
          setIsHr(false)
          setIsExecutive(false)
          setFeatureAccess(null)
          return
        }

        if (authUser?.user_metadata?.profile_completed === true) {
          setHasProfile(true)
        } else {
          setHasProfile(false)
        }
        setIsDeactivated(false)
        setIsAdmin(false)
        setIsHr(false)
        setIsExecutive(false)
        setFeatureAccess(null)
      }

      // Mark this user as fully loaded — prevents re-fetch on tab switch
      profileFetchedFor.current = userId

    } catch (err) {
      console.error("Profile check error:", err)
      setHasProfile(false)
      setIsDeactivated(false)
      setIsAdmin(false)
      setIsHr(false)
      setIsExecutive(false)
    } finally {
      setLoading(false)
    }
  }

  const handleProfileCompleted = () => {
    setHasProfile(true)
    setIsAdmin(false)
    setIsHr(false)
    setIsExecutive(false)
    setIsDeactivated(true)
  }

  if (loading || (user && hasProfile === null)) {
    return (
      <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', height: '100vh', color: '#fff' }}>
        Loading...
      </div>
    )
  }

  // Handle Maintenance Mode
  // If the user is logged in but is NOT an admin, block them with the maintenance screen.
  // Unauthenticated users (user === null) will see the login screen, allowing admins to log in.
  // Additionally, if the admin is specifically forced into maintenance mode, block them.
  if ((systemSettings.maintenance_mode && user && !isAdmin) || (user && featureAccess?.maintenanceModeForced)) {
    return <MaintenanceScreen />
  }

  const withAccess = (pageKey, element) => {
    const isGranted = systemSettings?.user_pages_access?.[pageKey] !== false
    return isGranted ? element : <Navigate to="/home" replace />
  }

  return (
    <PresenceProvider user={user}>
      <PullToRefresh>
        <Router>
          <GlobalShortcuts isAdmin={isAdmin} user={user} shortcutsConfig={systemSettings.shortcuts_config || { enabled: true, u: true, t: true, r: true, s: true, d: true, m: true, a: true, l: true }} />
          <PageTracker user={user} />
          <SpeedInsights />
          <Routes>
          {/* Login/Auth Routes */}
        <Route
          path="/"
          element={
            user
              ? (isAdmin ? <Navigate to="/admin/home" replace /> : <Navigate to={hasProfile ? "/home" : "/complete-profile"} replace />)
              : <Login user={user} isAdmin={isAdmin} />
          }
        />
        <Route path="/forgot-password" element={user ? <Navigate to="/" replace /> : <ForgotPassword />} />
        <Route path="/reset-password" element={<ResetPassword />} />
        <Route path="/bento-preview" element={<AnalyticsBentoPreview />} />

        {/* Complete Profile */}
        <Route
          path="/complete-profile"
          element={
            !user ? <Navigate to="/" replace />
              : isAdmin ? <Navigate to="/admin/home" replace />
               
                  : hasProfile === null ? <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', height: '100vh', color: '#fff' }}>Loading...</div>
                    : hasProfile ? <Navigate to="/home" replace />
                      : <CompleteProfile user={user} onComplete={handleProfileCompleted} />
          }
        />

        {/* Regular User Routes */}
        <Route element={<Layout user={user} isDeactivated={isDeactivated} featureAccess={featureAccess} userPagesAccess={systemSettings.user_pages_access || {}} />}>
          <Route path="/home" element={hasProfile && !isAdmin ? <UserHome user={user} /> : <Navigate to="/complete-profile" replace />} />
          <Route path="/team" element={hasProfile && !isAdmin ? withAccess('team', <UserTeam user={user} />) : <Navigate to="/complete-profile" replace />} />
          <Route path="/revenue" element={hasProfile && !isAdmin ? withAccess('revenue', <UserRevenue user={user} />) : <Navigate to="/complete-profile" replace />} />
          <Route path="/stripe-payments" element={hasProfile && !isAdmin ? withAccess('stripePayments', <UserStripePayments user={user} />) : <Navigate to="/complete-profile" replace />} />
          <Route path="/historical-revenue" element={hasProfile && !isAdmin ? withAccess('revenue', <UserHistoricalRevenue user={user} />) : <Navigate to="/complete-profile" replace />} />
          <Route path="/dis" element={hasProfile && !isAdmin ? withAccess('dis', <UserDis />) : <Navigate to="/complete-profile" replace />} />
          <Route path="/team-analytics" element={hasProfile && !isAdmin ? withAccess('teamHub', <TeamAnalytics user={user} />) : <Navigate to="/complete-profile" replace />} />
          <Route path="/team-management" element={hasProfile && !isAdmin ? withAccess('teamHub', <TeamManagement user={user} />) : <Navigate to="/complete-profile" replace />} />
          <Route path="/team-dis-report" element={hasProfile && !isAdmin ? withAccess('teamHub', <TeamDisReport user={user} />) : <Navigate to="/complete-profile" replace />} />
          <Route path="/leaderboard" element={hasProfile && !isAdmin ? (systemSettings.show_leaderboard ? withAccess('leaderboard', <Leaderboard user={user} />) : <Navigate to="/home" replace />) : <Navigate to="/complete-profile" replace />} />
          <Route path="/milestones" element={hasProfile && !isAdmin ? withAccess('milestones', <Milestones user={user} />) : <Navigate to="/complete-profile" replace />} />
          <Route path="/sales-analytics" element={hasProfile && !isAdmin ? withAccess('salesAnalytics', <SalesExecutive user={user} />) : <Navigate to="/complete-profile" replace />} />
          <Route path="/reviews" element={hasProfile && !isAdmin ? withAccess('reviews', <UserReviews user={user} />) : <Navigate to="/complete-profile" replace />} />
          <Route path="/profile" element={hasProfile && !isAdmin ? <ProfileSettings user={user} /> : <Navigate to="/complete-profile" replace />} />
          <Route path="/settings" element={<Navigate to="/profile" replace />} />
          <Route path="/attendance" element={hasProfile && !isAdmin ? <Attendance user={user} /> : <Navigate to="/complete-profile" replace />} />
          <Route path="/ai-copilot" element={hasProfile && !isAdmin ? withAccess('aiCopilot', <UserAiCopilot user={user} />) : <Navigate to="/complete-profile" replace />} />

          <Route path="/announcements" element={hasProfile && !isAdmin ? withAccess('announcements', <UserAnnouncements user={user} />) : <Navigate to="/home" replace />} />
          <Route path="/meetings" element={hasProfile && !isAdmin ? withAccess('meetings', <Meetings user={user} />) : <Navigate to="/complete-profile" replace />} />
          <Route path="/mailing-roster" element={hasProfile && !isAdmin ? <UserMailingRoster /> : <Navigate to="/complete-profile" replace />} />
          <Route path="/push-notifications" element={hasProfile && !isAdmin ? <UserPushNotifications user={user} /> : <Navigate to="/complete-profile" replace />} />
          <Route path="/virtual-events" element={hasProfile && !isAdmin ? withAccess('virtualEvents', <VirtualTemplatesHome />) : <Navigate to="/complete-profile" replace />} />
          <Route path="/virtual-events/template3" element={hasProfile && !isAdmin ? withAccess('virtualEvents', <Template3 />) : <Navigate to="/complete-profile" replace />} />
          <Route path="/virtual-events/testing" element={hasProfile && !isAdmin ? withAccess('virtualEvents', <Testing />) : <Navigate to="/complete-profile" replace />} />
          <Route path="/crm/speakers" element={hasProfile ? withAccess('speakersCRM', <SpeakersList user={user} />) : <Navigate to="/complete-profile" replace />} />
          <Route path="/crm/speakers/new" element={hasProfile ? withAccess('speakersCRM', <AddSpeaker user={user} />) : <Navigate to="/complete-profile" replace />} />
          <Route path="/crm/speakers/:id" element={hasProfile ? withAccess('speakersCRM', <SpeakerProfile user={user} />) : <Navigate to="/complete-profile" replace />} />
        </Route>



        {/* Admin Routes */}
        <Route path="/admin" element={isAdmin ? <AdminLayout user={user} isDeactivated={isDeactivated} isExecutive={isExecutive} featureAccess={featureAccess} /> : <Navigate to="/" replace />}>
          <Route index element={<Navigate to="home" replace />} />
          <Route path="home" element={<AdminHome />} />
          <Route path="mailing-roster" element={<UserMailingRoster />} />
          <Route path="mtd-contributors" element={<MtdContributors />} />
          <Route path="role-manager" element={<AdminRoleManager />} />
          <Route path="teams" element={<AdminTeams />} />
          <Route path="users" element={<AdminUsers />} />
          <Route path="users/:id" element={<AdminUserControlPanel />} />
          <Route path="revenue" element={<AdminRevenue />} />
          <Route path="stripe-payments" element={<AdminStripePayments />} />
          <Route path="monthly-stats" element={<AdminMonthlyStats />} />
          <Route path="nexus-atlas" element={<NexusAtlas />} />
          <Route path="dis" element={<AdminDis />} />
          <Route path="analytics" element={<AdminAnalytics />} />
          
          <Route path="ai-copilot" element={<AdminAiCopilot user={user} />} />
          <Route path="write-ups" element={<Navigate to="/admin/reviews?tab=write-ups" replace />} />
          <Route path="reviews" element={<AdminReviews />} />
          <Route path="milestones" element={<Milestones user={user} />} />
          <Route path="leaderboard" element={<Leaderboard user={user} />} />
          <Route path="auditlogs" element={<AdminAuditLogs />} />
          <Route path="writeups" element={<Navigate to="/admin/reviews?tab=write-ups" replace />} />
          <Route path="announcements" element={<AdminAnnouncements />} />
          <Route path="push-notifications" element={<AdminPushManager user={user} />} />

          <Route path="virtual-events" element={<VirtualTemplatesHome />} />
          <Route path="export-data" element={<AdminExportData />} />
          <Route path="virtual-events">
            <Route index element={<VirtualTemplatesHome />} />
            <Route path="template3" element={<Template3 />} />
            <Route path="testing" element={<Testing />} />
          </Route>
          <Route path="attendance" element={<AdminAttendance />} />
          <Route path="meetings" element={<Meetings user={user} />} />
          <Route path="crm/speakers" element={<SpeakersList user={user} />} />
          <Route path="crm/speakers/new" element={<AddSpeaker user={user} />} />
          <Route path="crm/speakers/:id" element={<SpeakerProfile user={user} />} />
          <Route path="settings" element={<AdminSettings />} />
          <Route path="shortcuts" element={<AdminShortcuts />} />
          <Route path="bento-preview" element={<AnalyticsBentoPreview />} />
        </Route>

        <Route path="*" element={
          loading || (user && hasProfile === null)
            ? <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', height: '100vh', color: '#fff' }}>Loading...</div>
            : <Navigate to={user ? (isAdmin ? "/admin/home" : (hasProfile ? "/home" : "/complete-profile")) : "/"} replace />
        } />
      </Routes>
    </Router>
      </PullToRefresh>
    </PresenceProvider>
  )
}

export default App
