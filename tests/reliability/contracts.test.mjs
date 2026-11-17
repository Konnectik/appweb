import test from "node:test"
import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"

const read = (path) => readFile(new URL(`../../${path}`, import.meta.url), "utf8")

test("recharge command is persisted before contacting Netwallet", async () => {
  const source = await read("supabase/functions/initiate-recharge/index.ts")
  assert.ok(source.indexOf("provider_request_status: 'created'") < source.indexOf("request-payment"))
})

test("webhook uses the atomic credit RPC and requires authentication", async () => {
  const source = await read("supabase/functions/recharge-webhook/index.ts")
  assert.match(source, /confirm_recharge_atomic/)
  assert.match(source, /!callbackToken/)
})

test("purchase uses one atomic RPC", async () => {
  const source = await read("supabase/functions/purchase-bundle/index.ts")
  assert.match(source, /purchase_bundle_atomic/)
  assert.doesNotMatch(source, /from\('profiles'\)\.update/)
})

test("PWA no longer starts an arbitrary cached bundle after a timer", async () => {
  const page = await read("app/page.tsx")
  assert.doesNotMatch(page, /setTimeout\(.*startSession/s)
  assert.doesNotMatch(page, /bundles\[0\]/)
})

test("activation propagates GPS and a stable operation ID", async () => {
  const source = await read("lib/supabase/edge-functions.ts")
  assert.match(source, /user_lat: location\.latitude/)
  assert.match(source, /activation_id/)
})

test("activation and revocation require authoritative relay read-back", async () => {
  const start = await read("supabase/functions/start-segment/index.ts")
  const end = await read("supabase/functions/end-segment/index.ts")
  assert.match(start, /relayResult\?\.status !== 'applied'/)
  assert.match(start, /network_status: 'verified'/)
  assert.match(start, /priorActivation\.user_id !== user\.id/)
  assert.match(end, /revokeResult\?\.status !== 'revoked'/)
  assert.match(end, /access point has no router_ip/)
})

test("purchase and activation command IDs survive a page refresh", async () => {
  const source = await read("hooks/use-app-state.ts")
  assert.match(source, /sessionStorage\.getItem\(storageKey\)/)
  assert.match(source, /PURCHASE_COMMAND_STORAGE/)
  assert.match(source, /ACTIVATION_COMMAND_STORAGE/)
  assert.ok(source.indexOf("sessionStorage.setItem") < source.indexOf("purchaseBundleFn(plan.id"))
  assert.ok(source.indexOf("sessionStorage.setItem") < source.indexOf("startSegmentFn(bundleId"))
})

test("initial authentication waits for the profile before leaving the splash screen", async () => {
  const source = await read("contexts/auth-context.tsx")
  assert.match(source, /await loadProfile\(newSession\.user\.id\)/)
  assert.match(source, /if \(active\) setLoading\(false\)/)
  assert.match(source, /event === "INITIAL_SESSION"/)
  assert.doesNotMatch(source, /if \(data\.session\?\.user\) loadProfile/)
})

test("help, password reset and referral actions are wired to real handlers", async () => {
  const page = await read("app/page.tsx")
  assert.match(page, /currentScreen === "help"/)
  assert.match(page, /resetPasswordForEmail/)
  assert.match(page, /navigator\.clipboard\.writeText/)
  assert.match(page, /https:\/\/wa\.me\/\?text=/)
  assert.doesNotMatch(page, /onForgotPassword=\{\(\) => \{\}\}/)
  assert.doesNotMatch(page, /onShare=\{\(\) => \{\}\}/)
})
