"use client"

import { useQuery, useMutation, useQueryClient, type QueryKey } from "@tanstack/react-query"
import { useEffect, useRef } from "react"
import { supabase } from "./client"
import { useAuth } from "@/contexts/auth-context"
import type {
  AccessPoint,
  Bundle,
  UserBundle,
  SessionSegment,
  WalletTransaction,
  AppNotification,
  GiftCredit,
} from "./types"

// --- Realtime ----------------------------------------------------------------
//
// Each subscription invalidates its queries when a row changes. It also
// invalidates every time the channel (re)subscribes: a phone switching Wi-Fi
// or leaving a captive portal drops the socket, and the events missed while
// offline are not replayed. Bursts (e.g. AP health every 30 s) are debounced.
// Tables must be in the supabase_realtime publication; RLS limits each user
// to their own rows.

type ChangeSpec = { table: string; event?: "*" | "INSERT" | "UPDATE" | "DELETE"; filter?: string }

export function useRealtimeInvalidation(
  channelName: string | null,
  changes: ChangeSpec[],
  queryKeys: QueryKey[],
  debounceMs = 300,
) {
  const qc = useQueryClient()
  const keysRef = useRef(queryKeys)
  keysRef.current = queryKeys
  const specKey = JSON.stringify(changes)

  useEffect(() => {
    if (!channelName) return
    let timer: ReturnType<typeof setTimeout> | null = null
    const invalidate = () => {
      if (timer) clearTimeout(timer)
      timer = setTimeout(() => {
        for (const key of keysRef.current) qc.invalidateQueries({ queryKey: key })
      }, debounceMs)
    }
    let channel = supabase.channel(channelName)
    for (const change of JSON.parse(specKey) as ChangeSpec[]) {
      channel = channel.on(
        "postgres_changes",
        { event: change.event ?? "*", schema: "public", table: change.table, ...(change.filter ? { filter: change.filter } : {}) },
        invalidate,
      )
    }
    channel.subscribe((status) => {
      if (status === "SUBSCRIBED") invalidate()
    })
    return () => {
      if (timer) clearTimeout(timer)
      supabase.removeChannel(channel)
    }
  }, [channelName, specKey, debounceMs, qc])
}

// --- Access points (public; readable by all signed-in users) ------------------

export function useAccessPoints() {
  const { user } = useAuth()
  // Availability changes (heartbeat every 30 s) reach the map without reload.
  useRealtimeInvalidation(user ? `access-points:${user.id}` : null, [{ table: "access_points" }], [["access-points"]], 2_000)
  return useQuery({
    queryKey: ["access-points"],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("list_access_points_catalog")
      if (error) throw error
      return (data ?? []) as AccessPoint[]
    },
    staleTime: 60_000,
    refetchInterval: 60_000,
  })
}

// --- Plans (active bundles, public) -------------------------------------------

export function usePlans() {
  return useQuery({
    queryKey: ["plans"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("bundles")
        .select("*")
        .eq("is_active", true)
        .order("price", { ascending: true })
      if (error) throw error
      return (data ?? []) as Bundle[]
    },
    staleTime: 5 * 60_000,
  })
}

// --- User bundles (RLS gated) -------------------------------------------------

export function useUserBundles() {
  const { user } = useAuth()
  useRealtimeInvalidation(
    user ? `bundles:${user.id}` : null,
    [{ table: "user_bundles", filter: `user_id=eq.${user?.id}` }],
    [["user-bundles", user?.id]],
  )
  return useQuery({
    queryKey: ["user-bundles", user?.id],
    enabled: !!user,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("user_bundles")
        .select("*")
        .eq("user_id", user!.id)
        .order("purchased_at", { ascending: false })
      if (error) throw error
      return (data ?? []) as UserBundle[]
    },
  })
}

// --- Session segments (RLS gated) ---------------------------------------------

export function useSessionSegments() {
  const { user } = useAuth()

  const query = useQuery({
    queryKey: ["session-segments", user?.id],
    enabled: !!user,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("session_segments")
        .select("*")
        .eq("user_id", user!.id)
        .order("started_at", { ascending: false })
        .limit(100)
      if (error) throw error
      return (data ?? []) as SessionSegment[]
    },
    // Safety net while visible (React Query pauses it in the background):
    // session end, pause and usage also arrive by realtime.
    refetchInterval: 30_000,
  })

  // Session start/pause/end and router-measured usage. A session ending also
  // changes the bundle's remaining time.
  useRealtimeInvalidation(
    user ? `segments:${user.id}` : null,
    [{ table: "session_segments", filter: `user_id=eq.${user?.id}` }],
    [["session-segments", user?.id], ["user-bundles", user?.id]],
  )

  return query
}

// --- Wallet transactions ------------------------------------------------------

export function useWalletTransactions() {
  const { user } = useAuth()

  const query = useQuery({
    queryKey: ["wallet-transactions", user?.id],
    enabled: !!user,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("wallet_transactions")
        .select("*")
        .eq("user_id", user!.id)
        .order("created_at", { ascending: false })
        .limit(50)
      if (error) throw error
      return (data ?? []) as WalletTransaction[]
    },
  })

  // Balance itself is pushed by the profile channel in auth-context.
  useRealtimeInvalidation(
    user ? `wallet:${user.id}` : null,
    [{ table: "wallet_transactions", filter: `user_id=eq.${user?.id}` }],
    [["wallet-transactions", user?.id]],
  )

  return query
}

// --- Notifications ------------------------------------------------------------

export function useNotifications() {
  const { user } = useAuth()

  const query = useQuery({
    queryKey: ["notifications", user?.id],
    enabled: !!user,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("notifications")
        .select("*")
        .eq("user_id", user!.id)
        .order("created_at", { ascending: false })
        .limit(50)
      if (error) throw error
      return (data ?? []) as AppNotification[]
    },
  })

  useRealtimeInvalidation(
    user ? `notifs:${user.id}` : null,
    [{ table: "notifications", filter: `user_id=eq.${user?.id}` }],
    [["notifications", user?.id]],
  )

  return query
}

// --- Gift credits -------------------------------------------------------------

export function useGiftCredits() {
  const { user } = useAuth()

  const query = useQuery({
    queryKey: ["gift-credits", user?.id],
    enabled: !!user,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("gift_credits")
        .select("*")
        .eq("user_id", user!.id)
        .order("granted_at", { ascending: false })
      if (error) throw error
      return (data ?? []) as GiftCredit[]
    },
  })

  useRealtimeInvalidation(
    user ? `gifts:${user.id}` : null,
    [{ table: "gift_credits", filter: `user_id=eq.${user?.id}` }],
    [["gift-credits", user?.id]],
  )

  return query
}

// --- Mutations ----------------------------------------------------------------

export function useMarkNotificationRead() {
  const { user } = useAuth()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (notificationId: string) => {
      const { error } = await supabase
        .from("notifications")
        .update({ read_at: new Date().toISOString() })
        .eq("id", notificationId)
      if (error) throw error
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["notifications", user?.id] }),
  })
}

export function useMarkAllNotificationsRead() {
  const { user } = useAuth()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async () => {
      const { error } = await supabase
        .from("notifications")
        .update({ read_at: new Date().toISOString() })
        .eq("user_id", user!.id)
        .is("read_at", null)
      if (error) throw error
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["notifications", user?.id] }),
  })
}
