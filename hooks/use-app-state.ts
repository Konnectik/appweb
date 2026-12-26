"use client"

import { useState, useCallback, useEffect, useMemo, useRef } from "react"
import { toast } from "sonner"
import { useQueryClient } from "@tanstack/react-query"
import { useAuth } from "@/contexts/auth-context"
import {
  useAccessPoints,
  usePlans,
  useUserBundles,
  useSessionSegments,
  useWalletTransactions,
  useNotifications,
  useMarkNotificationRead,
  useMarkAllNotificationsRead,
} from "@/lib/supabase/queries"
import {
  purchaseBundleFn,
  startSegmentFn,
  endSegmentFn,
  initiateRechargeFn,
  NetworkUnreachableError,
  EdgeRequestError,
} from "@/lib/supabase/edge-functions"
import type { ActivationLocation } from "@/lib/supabase/edge-functions"
import type {
  AccessPoint as DbAP,
  Bundle as DbBundle,
  UserBundle as DbUB,
  SessionSegment as DbSeg,
  WalletTransaction as DbTx,
  AppNotification as DbNotif,
} from "@/lib/supabase/types"
import type {
  AccessPoint as UiAP,
  Plan as UiPlan,
  UserBundle as UiUB,
  SessionSegment as UiSeg,
  WalletTransaction as UiTx,
  AppNotification as UiNotif,
} from "@/lib/mock-data"
import { mockReferralStats, computeBundleRemainingMinutes, getActiveBundle, getActiveSegment } from "@/lib/mock-data"

export type Screen = "main" | "notifications" | "rewards" | "profile" | "settings" | "help" | "login" | "register" | "bundles" | "usage" | "gifts"
export type TabId = "wallet" | "map" | "sessions"

type StableCommand = { intent: string; key: string }
const PURCHASE_COMMAND_STORAGE = "konnectik:purchase-command"
const ACTIVATION_COMMAND_STORAGE = "konnectik:activation-command"

function stableCommand(ref: { current: StableCommand | null }, storageKey: string, intent: string): StableCommand {
  if (ref.current?.intent === intent) return ref.current
  let stored: StableCommand | null = null
  try {
    const raw = sessionStorage.getItem(storageKey)
    const parsed = raw ? JSON.parse(raw) : null
    if (parsed?.intent === intent && typeof parsed.key === "string") stored = parsed
  } catch { /* unavailable/corrupt storage: generate a fresh command */ }
  const command = stored ?? { intent, key: crypto.randomUUID() }
  ref.current = command
  try { sessionStorage.setItem(storageKey, JSON.stringify(command)) } catch { /* in-memory fallback */ }
  return command
}

function clearStableCommand(ref: { current: StableCommand | null }, storageKey: string) {
  ref.current = null
  try { sessionStorage.removeItem(storageKey) } catch { /* in-memory fallback */ }
}

// --- DB → UI mapping --------------------------------------------------------

function durationToMinutes(d: number, unit: string | null): number {
  const u = (unit || "minutes").toLowerCase()
  if (u.startsWith("min")) return d
  if (u.startsWith("h")) return d * 60
  if (u.startsWith("d")) return d * 60 * 24
  if (u.startsWith("w")) return d * 60 * 24 * 7
  if (u.startsWith("mo")) return d * 60 * 24 * 30
  return d
}

const AP_HEALTH_FRESHNESS_MS = 180_000

function effectiveAPStatus(ap: DbAP): UiAP["status"] {
  if (ap.availability_status === "maintenance" || ap.status === "maintenance") return "maintenance"
  if (!ap.availability_checked_at) return "unknown"
  const checkedAt = Date.parse(ap.availability_checked_at)
  if (!Number.isFinite(checkedAt)) return "unknown"
  const age = Date.now() - checkedAt
  if (age < -5_000 || age > AP_HEALTH_FRESHNESS_MS) return "unknown"
  return (ap.availability_status as UiAP["status"]) || "unknown"
}

function mapAP(ap: DbAP): UiAP {
  return {
    id: ap.id,
    name: ap.zone_label || "K-Zone",
    location: ap.location || "",
    provider_id: ap.provider_id,
    provider_name: "",
    status: effectiveAPStatus(ap),
    zone_label: ap.zone_label || "K-Zone",
    lat: ap.latitude ?? 0,
    lng: ap.longitude ?? 0,
    latitude: ap.latitude ?? undefined,
    longitude: ap.longitude ?? undefined,
    ssid: ap.ssid ?? "",
    bssid: "",
    propagation_radius_m: ap.propagation_radius_m ?? 60,
    distance_m: undefined,
    availability_checked_at: ap.availability_checked_at,
    availability_reason: ap.availability_reason,
    proximity_status: "unverified",
    avg_rating: ap.avg_rating ? Number(ap.avg_rating) : 0,
    rating: ap.avg_rating ? Number(ap.avg_rating) : 0,
  }
}

function mapPlan(b: DbBundle): UiPlan {
  return {
    id: b.id,
    name: b.name,
    price_xaf: b.price,
    duration_minutes: durationToMinutes(b.duration, b.duration_unit),
    speed_profile: b.speed_profile_name ?? "",
    session_type: (b.session_type as UiPlan["session_type"]) ?? "paid",
    is_active: b.is_active ?? true,
    speed_profile_name: b.speed_profile_name ?? null,
  }
}

function mapUB(ub: DbUB, planNameById: Map<string, string>): UiUB {
  // The database keeps status 'active' after expires_at until something
  // touches the row, so the validity date is authoritative here. Otherwise an
  // expired bundle is offered as "Reprendre" and refused by start-segment.
  const expiresAt = ub.expires_at ? new Date(ub.expires_at) : null
  const rawStatus = (ub.status as UiUB["status"]) ?? "active"
  const status = rawStatus === "active" && expiresAt && expiresAt.getTime() <= Date.now() ? "expired" : rawStatus
  return {
    id: ub.id,
    user_id: ub.user_id,
    plan_id: ub.plan_id ?? "",
    plan_name: (ub.plan_id && planNameById.get(ub.plan_id)) || "",
    session_type: (ub.session_type as UiUB["session_type"]) ?? "paid",
    total_minutes: ub.total_minutes ?? 0,
    status,
    purchased_at: new Date(ub.purchased_at),
    expires_at: expiresAt,
  } as UiUB
}

function mapSeg(s: DbSeg, apById: Map<string, UiAP>): UiSeg {
  const ap = s.ap_id ? apById.get(s.ap_id) : undefined
  return {
    id: s.id,
    bundle_id: s.bundle_id,
    ap_id: s.ap_id,
    ap_name: ap?.name ?? "",
    provider_name: ap?.provider_name ?? "",
    user_id: s.user_id,
    status: (s.status as UiSeg["status"]) ?? "active",
    started_at: s.started_at ? new Date(s.started_at) : null,
    scheduled_end: s.scheduled_end ? new Date(s.scheduled_end) : null,
    ended_at: s.ended_at ? new Date(s.ended_at) : null,
    time_used_minutes: s.time_used_minutes ?? 0,
    time_limit_minutes: 0,
    gross_earned_xaf: 0,
    provider_net_xaf: 0,
    network_username: s.mikrotik_user_name ?? null,
    network_status: s.network_status ?? null,
    ap_ssid: ap?.ssid || null,
    metering: s.metering ?? "wall_clock",
    allotted_minutes: s.allotted_minutes ?? null,
    network_uptime_seconds: s.network_uptime_seconds ?? 0,
    network_online: s.network_online ?? false,
    network_usage_seen_at: s.network_usage_seen_at ? new Date(s.network_usage_seen_at) : null,
    paused_at: s.paused_at ? new Date(s.paused_at) : null,
  } as UiSeg
}

function mapTx(t: DbTx): UiTx {
  return {
    id: t.id,
    user_id: t.user_id,
    type: t.type as UiTx["type"],
    amount_xaf: Number(t.amount_xaf),
    fee_xaf: t.fee_xaf ? Number(t.fee_xaf) : 0,
    net_xaf: Number(t.net_xaf),
    description: undefined,
    reference: t.reference,
    created_at: new Date(t.created_at),
  } as UiTx
}

function mapNotif(n: DbNotif): UiNotif {
  return {
    id: n.id,
    user_id: n.user_id,
    title: n.title,
    body: n.body,
    category: n.category as UiNotif["category"],
    read_at: n.read_at ? new Date(n.read_at) : null,
    created_at: new Date(n.created_at),
  } as UiNotif
}

// --- Hook -------------------------------------------------------------------

export function useAppState() {
  const auth = useAuth()

  const [authScreen, setAuthScreen] = useState<"login" | "register">("login")
  const [authError, setAuthError] = useState<string | null>(null)
  const [authBusy, setAuthBusy] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)

  // Live data
  const apsQ = useAccessPoints()
  const plansQ = usePlans()
  const ubQ = useUserBundles()
  const segQ = useSessionSegments()
  const txQ = useWalletTransactions()
  const notifQ = useNotifications()
  const markRead = useMarkNotificationRead()
  const markAllRead = useMarkAllNotificationsRead()

  // Maps for enrichment
  const accessPoints = useMemo(() => (apsQ.data ?? []).map(mapAP), [apsQ.data])
  const apById = useMemo(() => new Map(accessPoints.map((a) => [a.id, a])), [accessPoints])

  const plans = useMemo(() => (plansQ.data ?? []).map(mapPlan), [plansQ.data])
  const planNameById = useMemo(() => new Map(plans.map((p) => [p.id, p.name])), [plans])

  const bundles = useMemo(() => (ubQ.data ?? []).map((b) => mapUB(b, planNameById)), [ubQ.data, planNameById])
  const segments = useMemo(() => (segQ.data ?? []).map((s) => mapSeg(s, apById)), [segQ.data, apById])
  const transactions = useMemo(() => (txQ.data ?? []).map(mapTx), [txQ.data])
  const notifications = useMemo(() => (notifQ.data ?? []).map(mapNotif), [notifQ.data])

  // Navigation / UI
  const [currentScreen, setCurrentScreen] = useState<Screen>("main")
  const queryClient = useQueryClient()
  const [activeTab, setActiveTab] = useState<TabId>("map")
  const [menuOpen, setMenuOpen] = useState(false)
  const [selectedAP, setSelectedAP] = useState<UiAP | null>(null)
  const [showRechargeSheet, setShowRechargeSheet] = useState(false)
  const [showBundlePurchaseConfirm, setShowBundlePurchaseConfirm] = useState(false)
  const [selectedPlan, setSelectedPlan] = useState<UiPlan | null>(null)
  const [sessionTimer, setSessionTimer] = useState(0)

  // --- Recharge progress (live status from initiate-recharge → webhook) ---
  type RechargeDraft = { amountXaf: number; method: "mtn" | "orange"; phone: string }
  const [rechargeDraft, setRechargeDraft] = useState<RechargeDraft | null>(null)
  type PendingRecharge = {
    transactionId: string
    amountXaf: number
    method: "mtn" | "orange"
    phone: string
    startedAt: number
    status: "initiating" | "awaiting_ussd" | "confirmed" | "failed" | "timeout"
  }
  const [pendingRecharge, setPendingRecharge] = useState<PendingRecharge | null>(null)

  // Computed
  const activeBundle = getActiveBundle(bundles)
  const activeSegment = getActiveSegment(segments)
  const remainingMinutes = activeBundle ? computeBundleRemainingMinutes(activeBundle, segments) : 0
  const unreadNotifications = notifications.filter((n) => !n.read_at).length

  // User shape (mock-compatible, fed by real profile)
  const user = useMemo(() => {
    if (!auth.session) return null
    const p = auth.profile
    return {
      id: auth.user?.id ?? "",
      full_name: p?.full_name ?? auth.user?.user_metadata?.full_name ?? "",
      email: p?.email ?? auth.user?.email ?? "",
      phone: p?.phone ?? auth.user?.user_metadata?.phone ?? "",
      avatar_url: p?.avatar_url ?? null,
      wallet_balance_xaf: p?.wallet_balance_xaf ?? 0,
      referral_code: p?.referral_code ?? "",
      referred_by: p?.referred_by ?? null,
      first_trial_used_at: p?.first_trial_used_at ?? null,
    }
  }, [auth.session, auth.profile, auth.user])

  // Session countdown timer (UI only — segments cache is refreshed via realtime)
  useEffect(() => {
    if (!activeSegment || activeSegment.status !== "active") {
      setSessionTimer(0)
      return
    }
    const tick = () => {
      const now = Date.now()
      const started = activeSegment.started_at ? new Date(activeSegment.started_at).getTime() : now
      setSessionTimer(Math.floor((now - started) / 1000))
    }
    tick()
    const id = setInterval(tick, 1000)
    return () => clearInterval(id)
  }, [activeSegment])

  // -------- Auth actions ---------
  const login = useCallback(async (email: string, password: string) => {
    setAuthBusy(true); setAuthError(null)
    const { error } = await auth.signIn(email, password)
    setAuthBusy(false)
    if (error) setAuthError(error)
    else setCurrentScreen("main")
  }, [auth])

  const loginWithGoogle = useCallback(async () => {
    setAuthBusy(true); setAuthError(null)
    const { error } = await auth.signInWithGoogle()
    setAuthBusy(false)
    if (error) setAuthError(error)
  }, [auth])

  const register = useCallback(async (data: {
    name: string
    email: string
    phone?: string
    password: string
    date_of_birth?: string
    gender?: string
    terms_agreed?: boolean
    referralCode?: string
  }) => {
    setAuthBusy(true); setAuthError(null)
    const { error } = await auth.signUp({
      email: data.email,
      password: data.password,
      full_name: data.name,
      phone: data.phone,
      date_of_birth: data.date_of_birth,
      gender: data.gender,
      terms_agreed: data.terms_agreed,
      referral_code: data.referralCode,
    })
    setAuthBusy(false)
    if (error) setAuthError(error)
    else setCurrentScreen("main")
  }, [auth])

  // Profile completeness — used to route Google sign-ins (and stale users) to
  // the complete-profile screen if required fields are missing.
  const profileComplete = useMemo(() => {
    if (!auth.session) return true // n'a pas d'importance si pas connecté
    const p = auth.profile
    if (!p) return false
    return !!(p.phone && p.date_of_birth && p.terms_agreed_at)
  }, [auth.session, auth.profile])

  const logout = useCallback(async () => {
    await auth.signOut()
    setAuthScreen("login")
  }, [auth])

  // -------- Domain actions (edge functions) ---------

  const failAction = useCallback((title: string, e: unknown) => {
    const msg = (e as Error)?.message || "Unknown error"
    setActionError(msg)
    toast.error(title, { description: msg })
  }, [])

  const rechargeInFlightRef = useRef(false)
  const rechargeWallet = useCallback(async (amount: number, method: "mtn" | "orange", phone: string) => {
    if (!user || rechargeInFlightRef.current) return
    setActionError(null)
    const scheduleRefreshes = () => {
      for (const delay of [5000, 15000, 30000, 60000]) {
        setTimeout(() => { auth.refreshProfile() }, delay)
      }
    }
    if (!phone) {
      toast.error("Numéro requis", { description: "Saisissez un numéro de téléphone pour la recharge." })
      return
    }
    rechargeInFlightRef.current = true
    setShowRechargeSheet(false)
    setRechargeDraft(null)
    setPendingRecharge({
      transactionId: "",
      amountXaf: amount,
      method,
      phone,
      startedAt: Date.now(),
      status: "initiating",
    })
    try {
      const res = await initiateRechargeFn(amount, method === "mtn" ? "momo" : "om", phone)
      setPendingRecharge((prev) => prev ? {
        ...prev,
        transactionId: res.transaction_id,
        status: res.status === "confirmed" ? "confirmed" : res.status === "failed" ? "failed" : "awaiting_ussd",
      } : null)
      scheduleRefreshes()
    } catch (e) {
      const err = e instanceof EdgeRequestError ? e : null
      const rejected = err?.code === "RECHARGE_REJECTED" || err?.code === "RECHARGE_NOT_SUBMITTED" || err?.code === "AUTH_REQUIRED" || err?.code === "RECHARGE_PHONE_INVALID" || err?.code === "RECHARGE_OPERATOR_MISMATCH" || err?.status === 400
      setPendingRecharge((prev) => prev ? {
        ...prev, transactionId: err?.transactionId || prev.transactionId,
        status: rejected ? "failed" : "timeout",
      } : null)
      failAction(rejected ? "Échec de la recharge" : "Statut de la recharge à vérifier", e)
      if (!rejected) scheduleRefreshes()
    } finally {
      rechargeInFlightRef.current = false
    }
  }, [user, auth, failAction])

  // Watch the transactions cache for the pending recharge's lifecycle.
  useEffect(() => {
    if (!pendingRecharge?.transactionId) return
    if (pendingRecharge.status === "confirmed" || pendingRecharge.status === "failed") return
    const tx = transactions.find((t) => t.id === pendingRecharge.transactionId)
    if (!tx) return
    if (tx.status === "confirmed") {
      setPendingRecharge((prev) => prev ? { ...prev, status: "confirmed" } : null)
      auth.refreshProfile()
      toast.success("Recharge confirmée", {
        description: `${pendingRecharge.amountXaf.toLocaleString()} XAF crédités`,
      })
    } else if (tx.status === "failed") {
      setPendingRecharge((prev) => prev ? { ...prev, status: "failed" } : null)
      toast.error("Recharge échouée", { description: "Vérifiez votre historique avant de réessayer." })
    }
  }, [transactions, pendingRecharge, auth])

  // Timeout — 3 min after init, if still pending, surface that.
  useEffect(() => {
    if (!pendingRecharge) return
    if (pendingRecharge.status !== "awaiting_ussd" && pendingRecharge.status !== "initiating") return
    const elapsed = Date.now() - pendingRecharge.startedAt
    const remaining = 3 * 60 * 1000 - elapsed
    if (remaining <= 0) {
      setPendingRecharge((prev) => prev ? { ...prev, status: "timeout" } : null)
      return
    }
    const id = setTimeout(() => {
      setPendingRecharge((prev) => {
        if (!prev) return null
        if (prev.status === "awaiting_ussd" || prev.status === "initiating") {
          return { ...prev, status: "timeout" }
        }
        return prev
      })
    }, remaining)
    return () => clearTimeout(id)
  }, [pendingRecharge])

  const closePendingRecharge = useCallback(() => {
    setPendingRecharge(null)
  }, [])

  const retryPendingRecharge = useCallback(() => {
    if (pendingRecharge?.status !== "failed") return
    const { amountXaf, method, phone } = pendingRecharge
    setRechargeDraft({ amountXaf, method, phone })
    setPendingRecharge(null)
    setShowRechargeSheet(true)
  }, [pendingRecharge])

  const closeRechargeSheet = useCallback(() => {
    setRechargeDraft(null)
    setShowRechargeSheet(false)
  }, [])

  const purchaseInFlightRef = useRef(false)
  const purchaseCommandRef = useRef<StableCommand | null>(null)
  const activationCommandRef = useRef<StableCommand | null>(null)

  const requestActivationLocation = useCallback((): Promise<ActivationLocation> => {
    return new Promise((resolve, reject) => {
      if (typeof navigator === "undefined" || !navigator.geolocation) {
        reject(new Error("La géolocalisation n’est pas disponible sur cet appareil."))
        return
      }
      if (!window.isSecureContext) {
        reject(new Error("La géolocalisation nécessite une connexion HTTPS."))
        return
      }
      navigator.geolocation.getCurrentPosition(
        (position) => resolve({
          latitude: position.coords.latitude,
          longitude: position.coords.longitude,
          accuracy_m: position.coords.accuracy,
          captured_at: new Date(position.timestamp).toISOString(),
        }),
        (error) => {
          const message = error.code === error.PERMISSION_DENIED
            ? "Autorisez la localisation pour activer le forfait sur cette K-Zone. Le forfait acheté reste disponible."
            : error.code === error.TIMEOUT
            ? "La localisation a expiré. Le forfait acheté reste disponible pour une nouvelle tentative."
            : "Position indisponible. Le forfait acheté reste disponible pour une nouvelle tentative."
          reject(new Error(message))
        },
        { enableHighAccuracy: true, timeout: 12_000, maximumAge: 30_000 }
      )
    })
  }, [])

  const startSession = useCallback(async (bundleId: string, ap: UiAP) => {
    setActionError(null)
    try {
      const location = await requestActivationLocation()
      const intent = `${bundleId}:${ap.id}`
      const command = stableCommand(activationCommandRef, ACTIVATION_COMMAND_STORAGE, intent)
      await startSegmentFn(bundleId, ap.id, location, undefined, command.key)
      clearStableCommand(activationCommandRef, ACTIVATION_COMMAND_STORAGE)
      toast.success("Session prête", {
        description: "Connectez-vous au Wi-Fi : le temps ne s’écoule que pendant la connexion.",
      })
      setSelectedAP(null)
      // Show the session (and its Wi-Fi credentials) right away instead of
      // waiting for the realtime update to land.
      await queryClient.invalidateQueries({ queryKey: ["session-segments"] })
      setCurrentScreen("usage")
      return true
    } catch (e) {
      failAction("Impossible d’activer la session", e)
      return false
    }
  }, [failAction, requestActivationLocation, queryClient])

  const purchaseBundle = useCallback(async (plan: UiPlan, ap: UiAP) => {
    if (!user) return
    if (purchaseInFlightRef.current) return
    purchaseInFlightRef.current = true
    setActionError(null)
    try {
      const intent = `${user.id}:${plan.id}:${ap.id}`
      const command = stableCommand(purchaseCommandRef, PURCHASE_COMMAND_STORAGE, intent)
      const result = await purchaseBundleFn(plan.id, command.key)
      await auth.refreshProfile()
      toast.success("Bundle acheté", { description: plan.name })
      setShowBundlePurchaseConfirm(false)
      setSelectedPlan(null)
      clearStableCommand(purchaseCommandRef, PURCHASE_COMMAND_STORAGE)
      // Activation is a separate, explicit step. A GPS refusal keeps the paid
      // entitlement intact and available from the Sessions/Map screens.
      await startSession(result.bundle_id, ap)
      return result.bundle_id
    } catch (e) {
      failAction("Échec de l'achat", e)
    } finally {
      purchaseInFlightRef.current = false
    }
  }, [user, auth, failAction, startSession])

  const endSession = useCallback(async (segmentId: string) => {
    setActionError(null)
    // Disconnecting removes this phone's Wi-Fi access, so the reply can be lost
    // while the phone falls back to mobile data. end-segment is idempotent
    // (a closed segment answers already_ended), so retrying is safe.
    const retryDelaysMs = [2_000, 4_000, 8_000]
    for (let attempt = 0; ; attempt++) {
      try {
        const result = await endSegmentFn(segmentId)
        if (result.paused) {
          toast.success("Session en pause", {
            description: "Votre temps restant est conservé. Reconnectez-vous au Wi-Fi pour reprendre.",
          })
        } else {
          toast.success("Session terminée")
        }
        await queryClient.invalidateQueries({ queryKey: ["session-segments"] })
        return
      } catch (e) {
        if (e instanceof NetworkUnreachableError && attempt < retryDelaysMs.length) {
          await new Promise((resolve) => setTimeout(resolve, retryDelaysMs[attempt]))
          continue
        }
        if (e instanceof NetworkUnreachableError) {
          toast.info("Arrêt envoyé, confirmation en attente", {
            description: "La connexion a été interrompue. L’état de la session se mettra à jour dès le retour du réseau.",
          })
          return
        }
        failAction("Échec de l'arrêt de session", e)
        return
      }
    }
  }, [failAction, queryClient])

  const resumeSession = useCallback(async (ap: UiAP) => {
    if (!activeBundle) return
    await startSession(activeBundle.id, ap)
  }, [activeBundle, startSession])

  const markNotificationRead = useCallback((id: string) => {
    markRead.mutate(id)
  }, [markRead])

  const markAllNotificationsRead = useCallback(() => {
    markAllRead.mutate()
  }, [markAllRead])

  return {
    // Auth
    isAuthenticated: !!auth.session,
    authLoading: auth.loading,
    authBusy,
    authError,
    authScreen,
    user,
    actionError,

    // Data (mapped DB rows)
    accessPoints,
    plans,
    bundles,
    segments,
    transactions,
    notifications,
    referralStats: mockReferralStats,
    profileComplete,
    activeBundle,
    activeSegment,
    remainingMinutes,
    unreadNotifications,

    // Loading flags
    dataLoading: apsQ.isLoading || plansQ.isLoading || ubQ.isLoading || segQ.isLoading || txQ.isLoading || notifQ.isLoading,

    // Nav / UI
    currentScreen,
    activeTab,
    menuOpen,
    selectedAP,
    showRechargeSheet,
    showBundlePurchaseConfirm,
    selectedPlan,
    sessionTimer,

    // Auth actions
    login,
    loginWithGoogle,
    register,
    logout,
    setAuthScreen,

    // Nav actions
    setCurrentScreen,
    setActiveTab,
    setMenuOpen,
    setSelectedAP,
    setShowRechargeSheet,
    setShowBundlePurchaseConfirm,
    setSelectedPlan,

    // Recharge progress
    pendingRecharge,
    rechargeDraft,
    closeRechargeSheet,
    closePendingRecharge,
    retryPendingRecharge,

    // Domain actions
    rechargeWallet,
    purchaseBundle,
    startSession,
    endSession,
    resumeSession,
    markNotificationRead,
    markAllNotificationsRead,
  }
}
