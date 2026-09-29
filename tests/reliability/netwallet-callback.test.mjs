import test from "node:test"
import assert from "node:assert/strict"
import {
  expectedCallbackToken,
  mapNetwalletStatus,
  validateCallbackToken,
} from "../../supabase/functions/_shared/netwallet-callback.mjs"

test("a missing callback token is never authentic", async () => {
  assert.equal(await validateCallbackToken(null, "ORDER1", "secondary"), false)
})

test("an invalid callback token is rejected", async () => {
  assert.equal(await validateCallbackToken("invalid", "ORDER1", "secondary"), false)
})

test("the documented order-based callback token validates", async () => {
  const token = await expectedCallbackToken("ORDER1", "secondary")
  assert.equal(await validateCallbackToken(token, "ORDER1", "secondary"), true)
  assert.equal(await validateCallbackToken(token, "ORDER2", "secondary"), false)
})

test("provider statuses map to terminal states conservatively", () => {
  assert.equal(mapNetwalletStatus("SUCCESS"), "confirmed")
  assert.equal(mapNetwalletStatus("PENDING"), "pending")
  assert.equal(mapNetwalletStatus("unexpected"), "failed")
})
