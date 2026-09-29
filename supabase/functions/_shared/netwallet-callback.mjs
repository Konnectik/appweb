export function mapNetwalletStatus(status) {
  switch (String(status).toUpperCase()) {
    case "SUCCESS": return "confirmed"
    case "PENDING": return "pending"
    case "FAILED":
    case "CANCELLED":
    case "TIMEOUT":
    default: return "failed"
  }
}

export async function expectedCallbackToken(orderId, secondaryKey) {
  if (!orderId || !secondaryKey) throw new Error("callback token inputs are required")
  const bytes = new TextEncoder().encode(`${orderId}_${secondaryKey}`)
  const digest = await crypto.subtle.digest("SHA-256", bytes)
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("")
}

export async function validateCallbackToken(token, orderId, secondaryKey) {
  if (!token || !secondaryKey) return false
  const expected = await expectedCallbackToken(orderId, secondaryKey)
  if (token.length !== expected.length) return false
  let difference = 0
  for (let i = 0; i < expected.length; i += 1) {
    difference |= token.charCodeAt(i) ^ expected.charCodeAt(i)
  }
  return difference === 0
}
