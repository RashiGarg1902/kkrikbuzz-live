import test from 'node:test'
import assert from 'node:assert/strict'
import { apiRequest } from './api-client.js'

test('rejects a successful non-JSON response instead of reporting empty data', async (t) => {
  const originalFetch = globalThis.fetch
  t.after(() => { globalThis.fetch = originalFetch })
  globalThis.fetch = async () => new Response('<html></html>', { status: 200 })

  await assert.rejects(apiRequest('/api/test'), /invalid response/)
})

test('does not expose internal server error messages', async (t) => {
  const originalFetch = globalThis.fetch
  t.after(() => { globalThis.fetch = originalFetch })
  globalThis.fetch = async () => Response.json({
    error: { code: 'INTERNAL_ERROR', message: 'private database details' },
  }, { status: 500 })

  await assert.rejects(apiRequest('/api/test'), (error) =>
    error.status === 500 && !error.message.includes('private database details'),
  )
})
