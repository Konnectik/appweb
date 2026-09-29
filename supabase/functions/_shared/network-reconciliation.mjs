export function revocationFailureState(attempts, message, nowMs = Date.now()) {
  const exhausted = attempts >= 8;
  const delayMinutes = Math.min(60, 2 ** Math.min(attempts, 6));
  return {
    exhausted,
    update: {
      network_status: exhausted ? 'revocation_exhausted' : 'revocation_error',
      network_last_error: message,
      network_next_retry_at: exhausted ? null : new Date(nowMs + delayMinutes * 60_000).toISOString()
    }
  };
}
