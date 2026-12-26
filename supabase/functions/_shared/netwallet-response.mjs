// Netwallet's documented success is statusCode 200 plus a transaction ID.
export function safeProviderCode(value) {
  return (typeof value === 'string' || typeof value === 'number') &&
    /^[A-Za-z0-9_-]{1,40}$/.test(String(value)) ? String(value) : null;
}

export function classifyCollectionResponse(ok, httpStatus, body) {
  const status = safeProviderCode(body?.statusCode);
  const errorCode = safeProviderCode(body?.errorCode);
  if (ok && (!errorCode || errorCode === "200") && status === '200' && typeof body?.data === 'string' && body.data.trim()) {
    return { outcome: 'accepted', aggregatorRef: body.data.trim(), status, errorCode };
  }
  // 4005: invalid phone; 4007: invalid order. Conflicting codes or
  // any possible acceptance evidence must remain reconcilable.
  const codes = [status, errorCode].filter(Boolean);
  const rejectionCode = codes[0];
  if (httpStatus >= 200 && httpStatus < 500 &&
      ![408, 409, 425, 429].includes(httpStatus) &&
      ['4005', '4007'].includes(rejectionCode) &&
      codes.every(code => code === rejectionCode) && !body?.data) {
    return { outcome: 'rejected', status, errorCode, rejectionCode };
  }
  return { outcome: 'unknown', status, errorCode };
}
