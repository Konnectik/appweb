"use client"

import { FunctionsFetchError, FunctionsHttpError } from "@supabase/supabase-js"
import { supabase } from "./client"

// The request never got an HTTP answer (connection lost, captive Wi-Fi...).
// The server may still have processed it: callers decide whether to retry.
export class NetworkUnreachableError extends Error {
  code = "NETWORK_UNREACHABLE"
  constructor(name: string) {
    super(`Connexion perdue pendant l’appel à ${name}`)
    this.name = "NetworkUnreachableError"
  }
}

export class EdgeRequestError extends Error {
  constructor(message: string, public code?: string, public status?: number, public transactionId?: string) {
    super(message)
    this.name = "EdgeRequestError"
  }
}

async function invoke<T>(name: string, body: Record<string, unknown>): Promise<T> {
  const financial = name === "purchase-bundle" || name === "initiate-recharge"
  const sessionError = () => new EdgeRequestError("Session invalide ou expirée. Reconnectez-vous.", "AUTH_REQUIRED", 401)
  const call = (token?: string) => supabase.functions.invoke<T>(name, {
    body,
    ...(token ? { headers: { Authorization: `Bearer ${token}` } } : {}),
  })
  let result
  if (financial) {
    const { data, error } = await supabase.auth.getSession()
    const session = data.session
    if (error || !session?.access_token) throw sessionError()
    result = await call(session.access_token)
    // These two handlers only return 401 before creating any financial record.
    // Keep the original body (including the purchase idempotency key).
    if (result.error instanceof FunctionsHttpError && result.error.context?.status === 401) {
      const refreshed = await supabase.auth.refreshSession()
      if (refreshed.error || !refreshed.data.session?.access_token ||
          refreshed.data.session.user.id !== session.user.id) throw sessionError()
      result = await call(refreshed.data.session.access_token)
    }
  } else {
    result = await call()
  }
  const { data, error } = result
  if (error) {
    if (error instanceof FunctionsFetchError) throw new NetworkUnreachableError(name)
    const response = error instanceof FunctionsHttpError ? (error.context as Response | undefined) : undefined
    if (response) {
      let payload: { error?: string; code?: string; message?: string; transaction_id?: string } = {}
      try { payload = await response.clone().json() ?? {} } catch { /* non-JSON response */ }
      if (financial && response.status === 401) throw sessionError()
      throw new EdgeRequestError(
        payload.error || payload.message || `Edge function ${name} failed (${response.status})`,
        payload.code, response.status, payload.transaction_id
      )
    }
    throw new Error((error as { message?: string }).message || `Edge function ${name} failed`)
  }
  if (!data) throw new Error(`Edge function ${name} returned no data`)
  return data
}

// --- purchase-bundle ----------------------------------------------------------

export interface PurchaseBundleResponse {
  bundle_id: string
  new_balance_xaf?: number
  message?: string
}
export function purchaseBundleFn(plan_id: string, idempotency_key?: string) {
  return invoke<PurchaseBundleResponse>("purchase-bundle", { plan_id, idempotency_key })
}

// --- start-segment ------------------------------------------------------------

export interface StartSegmentResponse {
  segment_id: string
  started_at: string
  scheduled_end: string
  remaining_minutes: number
  mikrotik_user_name?: string
  message?: string
}
export interface ActivationLocation {
  latitude: number
  longitude: number
  accuracy_m: number
  captured_at: string
}
export function startSegmentFn(
  bundle_id: string,
  ap_id: string,
  location: ActivationLocation,
  mac_address?: string,
  activation_id: string = crypto.randomUUID()
) {
  return invoke<StartSegmentResponse>("start-segment", {
    bundle_id,
    ap_id,
    mac_address,
    user_lat: location.latitude,
    user_lng: location.longitude,
    gps_accuracy_m: location.accuracy_m,
    user_location_at: location.captured_at,
    activation_id,
  })
}

// --- end-segment --------------------------------------------------------------

export interface EndSegmentResponse {
  segment_id: string
  time_used_minutes: number
  remaining_minutes: number
  bundle_status?: "active" | "exhausted" | string
  /** Usage-metered sessions are paused (time kept) rather than closed. */
  paused?: boolean
  already_ended?: boolean
  message?: string
}
export function endSegmentFn(segment_id: string) {
  return invoke<EndSegmentResponse>("end-segment", { segment_id })
}

// --- initiate-recharge --------------------------------------------------------

export interface InitiateRechargeResponse {
  transaction_id: string
  reference: string
  aggregator_ref?: string
  status?: 'pending' | 'confirmed' | 'failed'
  amount_xaf: number
  total_charged_xaf: number
  fee_xaf: number
  message?: string
}
export function initiateRechargeFn(amount_xaf: number, payment_method: "momo" | "om", phone_number: string) {
  return invoke<InitiateRechargeResponse>("initiate-recharge", {
    amount_xaf,
    payment_method,
    phone_number,
  })
}
