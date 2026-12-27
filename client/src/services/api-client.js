export async function apiRequest(path, { method = 'GET', token, body } = {}) {
  const response = await fetch(path, {
    method,
    headers: {
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  })
  let payload
  try {
    payload = await response.json()
  } catch {
    if (response.ok) throw new Error('The server returned an invalid response.')
  }
  if (!response.ok) {
    const error = new Error(
      response.status >= 500
        ? 'The service is temporarily unavailable. Please try again.'
        : payload?.error?.message ?? `Request failed (${response.status}).`,
    )
    error.status = response.status
    error.code = payload?.error?.code ?? null
    throw error
  }
  if (!payload || !Object.hasOwn(payload, 'data')) {
    throw new Error('The server returned an invalid response.')
  }
  return payload.data
}
