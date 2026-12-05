# mcp-ads

The official JavaScript/TypeScript SDK and CLI for the [MCP Ads](https://mcp-ads.com) Developer API.
Use it to connect your customers' Meta Ads, Google Ads, GA4, Search Console, TikTok, LinkedIn and other
accounts through a hosted link, then run MCP Ads tools on those accounts. There are no dependencies; it
uses the global `fetch` (Node 18+, Deno, Bun).

- API reference (OpenAPI): https://mcp-ads.com/v1/openapi.json
- Developer docs: https://mcp-ads.com/developers
- API keys: https://mcp-ads.com/console

## Install

```sh
npm install mcp-ads
```

## Use

```ts
import { McpAds } from 'mcp-ads'

const ads = new McpAds({ apiKey: process.env.MCP_ADS_API_KEY })

// One profile per end customer of your app.
const profile = await ads.profiles.create({ name: 'Acme', external_id: 'cust_1' })

// Send the customer to link.connect_url; they sign in with Meta itself.
const link = await ads.connect.createLink('meta_ads', { profile_id: profile.id })

// Then run any tool for that customer.
const accounts = await ads.tools.run('meta_ads_action', 'meta_ads_list_ad_accounts', {}, { profileId: profile.id })

// Test mode: check a call (action, key scope, profile, required arguments) without running it.
const check = await ads.tools.dryRun('meta_ads_action', 'meta_ads_update_status', { status: 'PAUSED' }, { profileId: profile.id })

// A slow report: start it as a job (202 Accepted) and wait for the result.
const report = await ads.tools.runAsync('ga4_action', 'ga4_run_report', { /* ... */ }, { profileId: profile.id })
// Or start it and follow it yourself:
const job = await ads.tools.start('ga4_action', 'ga4_run_report', { /* ... */ }, { profileId: profile.id })
const sameJob = await ads.jobs.get(job.id)   // queued | running | succeeded | failed

// Lists come in pages (items, has_more, next_cursor). iterate() follows the cursors for you.
for await (const p of ads.profiles.iterate()) console.log(p.id)
```

### Sandbox (no key)

```ts
import { sandboxCheck } from 'mcp-ads'

// Checks the action and arguments against the tool's schema. Nothing reaches a platform.
const result = await sandboxCheck('meta_ads_action', 'meta_ads_get_insights', { date_preset: 'last_7d' })
```

Every POST and PATCH is sent with an `Idempotency-Key`. A retry with the same key returns the first
response and doesn't run the call again. The client retries 429 responses using the server's
`Retry-After`. The latest `RateLimit-*` headers are in `ads.lastRateLimit`. Errors are thrown as
`McpAdsError`, with `status` and `detail`.

## CLI

```sh
export MCP_ADS_API_KEY=mcp_live_...
npx mcp-ads tools                                  # categories
npx mcp-ads tools meta_ads_action --search insights
npx mcp-ads run meta_ads_action meta_ads_list_ad_accounts '{}' --profile <id>
npx mcp-ads run meta_ads_action meta_ads_update_status '{"status":"PAUSED"}' --profile <id> --dry-run
npx mcp-ads run ga4_action ga4_run_report '{...}' --profile <id> --async   # 202, then waits
npx mcp-ads job <job-id> --wait
npx mcp-ads sandbox meta_ads_action meta_ads_get_insights '{}'             # no key needed
npx mcp-ads profiles --all
npx mcp-ads profile-create "Acme" --external-id cust_1
npx mcp-ads connect meta_ads --profile <id>
```

## License

MIT
