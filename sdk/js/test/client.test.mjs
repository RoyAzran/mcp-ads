// node --test test/  (after npm run build)
import assert from 'node:assert/strict'
import test from 'node:test'

import { McpAds, McpAdsError } from '../dist/index.js'

function fakeFetch(responses) {
  const calls = []
  const fn = async (url, init) => {
    calls.push({ url, ...init })
    const next = responses.shift()
    return new Response(JSON.stringify(next.body), { status: next.status ?? 200, headers: next.headers ?? {} })
  }
  fn.calls = calls
  return fn
}

test('sends the key, profile, dry-run and an idempotency key', async () => {
  const fetch = fakeFetch([{ body: { dry_run: true, would_run: true }, headers: { 'RateLimit-Remaining': '599' } }])
  const ads = new McpAds({ apiKey: 'mcp_live_x', fetch })
  const out = await ads.tools.dryRun('meta_ads_action', 'meta_ads_list_ad_accounts', {}, { profileId: 'p1' })
  assert.equal(out.dry_run, true)
  const call = fetch.calls[0]
  assert.equal(call.url, 'https://mcp-ads.com/v1/tools/meta_ads_action/meta_ads_list_ad_accounts')
  assert.equal(call.method, 'POST')
  assert.equal(call.headers.Authorization, 'Bearer mcp_live_x')
  assert.equal(call.headers['X-Profile-Id'], 'p1')
  assert.equal(call.headers['X-Dry-Run'], 'true')
  assert.ok(call.headers['Idempotency-Key'])
  assert.equal(ads.lastRateLimit.remaining, 599)
})

test('retries a 429 with the same idempotency key, never a failed write', async () => {
  const fetch = fakeFetch([
    { status: 429, body: { detail: 'slow down' }, headers: { 'Retry-After': '0' } },
    { status: 201, body: { id: 'p1', name: 'Acme' } },
  ])
  const ads = new McpAds({ apiKey: 'k', fetch })
  const profile = await ads.profiles.create({ name: 'Acme' })
  assert.equal(profile.id, 'p1')
  assert.equal(fetch.calls.length, 2)
  assert.equal(fetch.calls[0].headers['Idempotency-Key'], fetch.calls[1].headers['Idempotency-Key'])

  const failing = fakeFetch([{ status: 502, body: { detail: 'platform failed' } }])
  const ads2 = new McpAds({ apiKey: 'k', fetch: failing })
  await assert.rejects(ads2.tools.run('c', 'a'), (err) => err instanceof McpAdsError && err.status === 502 && err.detail === 'platform failed')
  assert.equal(failing.calls.length, 1)
})

test('needs a key', () => {
  const saved = process.env.MCP_ADS_API_KEY
  delete process.env.MCP_ADS_API_KEY
  assert.throws(() => new McpAds({}), /MCP_ADS_API_KEY/)
  if (saved) process.env.MCP_ADS_API_KEY = saved
})
