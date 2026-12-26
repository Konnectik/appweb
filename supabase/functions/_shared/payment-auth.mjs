// Shared by user-facing financial Edge Functions. Never trust decoded claims or
// a caller-supplied user ID: validate the bearer token with Supabase Auth.
export async function authenticatePaymentRequest(req, createClient, env) {
  const match = /^Bearer\s+(\S+)$/i.exec(req.headers.get('Authorization') || '');
  if (!match) return { status: 401, code: 'AUTH_REQUIRED' };
  const url = env('SUPABASE_URL');
  const key = env('SUPABASE_ANON_KEY');
  if (!url || !key) return { status: 503, code: 'AUTH_UNAVAILABLE' };
  try {
    const client = createClient(url, key, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }
    });
    const { data, error } = await client.auth.getUser(match[1]);
    if (!error && data?.user?.id) return { user: data.user };
    const status = error?.status;
    const code = typeof error?.code === 'string' && /^[a-z0-9_]{1,64}$/i.test(error.code)
      ? error.code : undefined;
    if (typeof status === 'number' && status >= 400 && status < 500 && status !== 429) {
      return { status: 401, code: 'AUTH_REQUIRED', authStatus: status, authCode: code };
    }
    if (!error) return { status: 401, code: 'AUTH_REQUIRED' };
    return { status: 503, code: 'AUTH_UNAVAILABLE', authStatus: status, authCode: code };
  } catch {
    return { status: 503, code: 'AUTH_UNAVAILABLE' };
  }
}

export function authFailureResponse(result, corsHeaders, functionName) {
  console.warn(`[${functionName}] auth rejected`, {
    status: result.status, code: result.code,
    authStatus: result.authStatus, authCode: result.authCode
  });
  return new Response(JSON.stringify({
    error: result.status === 401 ? 'Session invalide ou expirée. Reconnectez-vous.' : 'Service d’authentification temporairement indisponible.',
    code: result.code
  }), { status: result.status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
}
