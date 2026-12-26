// Netwallet's documented success is statusCode 200 plus a transaction ID.
export function safeProviderCode(value) {
  return (typeof value === 'string' || typeof value === 'number') &&
    /^[A-Za-z0-9_-]{1,40}$/.test(String(value)) ? String(value) : null;
}

export function classifyCollectionResponse(ok, httpStatus, body) {
  const status = safeProviderCode(body?.statusCode);
  const errorCode = safeProviderCode(body?.errorCode);
  if (ok && status === '200' && typeof body?.data === 'string' && body.data.trim()) {
    return { outcome: 'accepted', aggregatorRef: body.data.trim(), status, errorCode };
  }
  // The repository documents 4007 as "order info invalid". Only this verified
  // rejection is considered terminal here, never a transport failure or 5xx.
  if (httpStatus >= 200 && httpStatus < 500 &&
      ![408, 409, 425, 429].includes(httpStatus) &&
      (status === '4007' || errorCode === '4007') && status !== '200' && !body?.data) {
    return { outcome: 'rejected', status, errorCode };
  }
  return { outcome: 'unknown', status, errorCode };
}
