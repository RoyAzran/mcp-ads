// node --test test/  (after npm run build)
import assert from 'node:assert/strict'
import test from 'node:test'

import { McpAds, McpAdsError, sandboxCheck } from '../dist/index.js'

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

test('runAsync starts a job with Prefer: respond-async and polls it to the result', async () => {
  const job = { id: 'job_1', object: 'job', status: 'queued', status_url: '/v1/jobs/job_1' }
  const fetch = fakeFetch([
    { status: 202, body: job, headers: { Location: '/v1/jobs/job_1' } },
    { body: { ...job, status: 'running' } },
    { body: { ...job, status: 'succeeded', result: { ok: true, result: { rows: 3 } } } },
  ])
  const ads = new McpAds({ apiKey: 'k', fetch })
  const out = await ads.tools.runAsync('ga4_action', 'ga4_run_report', {}, { profileId: 'p1', intervalMs: 1 })
  assert.deepEqual(out.result, { rows: 3 })
  assert.equal(fetch.calls[0].headers.Prefer, 'respond-async')
  assert.equal(fetch.calls[1].url, 'https://mcp-ads.com/v1/jobs/job_1')
  assert.equal(fetch.calls.length, 3)
})

test('a failed job throws with the call status', async () => {
  const fetch = fakeFetch([{ body: { id: 'job_2', status: 'failed', error: { status: 409, detail: 'Not connected.' } } }])
  const ads = new McpAds({ apiKey: 'k', fetch })
  await assert.rejects(ads.jobs.wait('job_2'), (err) => err instanceof McpAdsError && err.status === 409 && err.detail === 'Not connected.')
})

test('iterate follows next_cursor', async () => {
  const fetch = fakeFetch([
    { body: { items: [{ id: 'a' }, { id: 'b' }], has_more: true, next_cursor: 'c2' } },
    { body: { items: [{ id: 'c' }], has_more: false, next_cursor: null } },
  ])
  const ads = new McpAds({ apiKey: 'k', fetch })
  const ids = []
  for await (const p of ads.profiles.iterate({ limit: 2 })) ids.push(p.id)
  assert.deepEqual(ids, ['a', 'b', 'c'])
  assert.equal(fetch.calls[1].url, 'https://mcp-ads.com/v1/profiles?limit=2&cursor=c2')
})

test('sandboxCheck needs no key', async () => {
  const fetch = fakeFetch([{ body: { sandbox: true, dry_run: true, would_run: true } }])
  const out = await sandboxCheck('meta_ads_action', 'meta_ads_get_insights', {}, { fetch })
  assert.equal(out.sandbox, true)
  assert.equal(fetch.calls[0].url, 'https://mcp-ads.com/v1/sandbox/tools/meta_ads_action/meta_ads_get_insights')
  assert.equal(fetch.calls[0].headers.Authorization, undefined)
})
