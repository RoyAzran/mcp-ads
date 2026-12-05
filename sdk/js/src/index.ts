/**
 * The official JavaScript/TypeScript client for the MCP Ads Developer API
 * (https://mcp-ads.com/v1/openapi.json).
 *
 *   import { McpAds } from 'mcp-ads'
 *   const ads = new McpAds({ apiKey: process.env.MCP_ADS_API_KEY })
 *   const profile = await ads.profiles.create({ name: 'Acme', external_id: 'cust_1' })
 *   const link = await ads.connect.createLink('meta_ads', { profile_id: profile.id })
 *   // ...the customer opens link.connect_url and connects; then:
 *   const accounts = await ads.tools.run('meta_ads_action', 'meta_ads_list_ad_accounts', {}, { profileId: profile.id })
 *
 *   // A slow report: start it as a job (202) and wait for it.
 *   const report = await ads.tools.runAsync('ga4_action', 'ga4_run_report', { ... }, { profileId: profile.id })
 *
 *   // Every profile, page by page (cursors are followed for you).
 *   for await (const p of ads.profiles.iterate()) console.log(p.id)
 *
 * No dependencies: it uses the global fetch (Node 18+, Deno, Bun, browsers).
 */

export const DEFAULT_BASE_URL = 'https://mcp-ads.com'

export interface McpAdsOptions {
  /** An mcp_live_ key from the developer console (https://mcp-ads.com/console). */
  apiKey?: string
  /** Defaults to https://mcp-ads.com. */
  baseUrl?: string
  /** Retries on 429, on a still-running idempotent write, and on a failed read (honouring Retry-After). Default 2. */
  maxRetries?: number
  fetch?: typeof fetch
}

export interface RequestOptions {
  /** Act for one of your customers (X-Profile-Id). */
  profileId?: string
  /** Makes a POST/PATCH safe to retry; generated for you when left out. */
  idempotencyKey?: string
  /** Test mode: check the call without running it (X-Dry-Run). */
  dryRun?: boolean
  /** Answer 202 with a job instead of waiting for the platform (Prefer: respond-async). */
  async?: boolean
  signal?: AbortSignal
}

export interface WaitOptions {
  /** Give up after this long (default 5 minutes). */
  timeoutMs?: number
  /** Time between polls (default 2 seconds). */
  intervalMs?: number
  signal?: AbortSignal
}

export interface RateLimit {
  limit: number | null
  remaining: number | null
  resetSeconds: number | null
}

export class McpAdsError extends Error {
  readonly status: number
  readonly detail: string
  readonly rateLimit: RateLimit

  constructor(status: number, detail: string, rateLimit: RateLimit) {
    super(`MCP Ads API ${status}: ${detail}`)
    this.name = 'McpAdsError'
    this.status = status
    this.detail = detail
    this.rateLimit = rateLimit
  }
}

export interface Profile {
  id: string
  name: string
  external_id: string | null
  metadata: Record<string, unknown> | null
  created_at: string
  [key: string]: unknown
}

export interface ToolRun<T = unknown> {
  action: string
  category: string
  profile_id: string | null
  ok: boolean
  result: T
}

export interface DryRun {
  dry_run: true
  action: string
  category: string
  writes: boolean
  would_run: boolean
  missing_required: string[]
  unknown_arguments: string[]
  [key: string]: unknown
}

/** A page of a list. Pass next_cursor back as cursor until has_more is false. */
export interface Page<T> {
  items: T[]
  has_more: boolean
  next_cursor: string | null
  total?: number
  limit?: number
  [key: string]: unknown
}

export type JobStatus = 'queued' | 'running' | 'succeeded' | 'failed'

/** A tool call started with Prefer: respond-async; GET /v1/jobs/{id}. */
export interface Job<T = unknown> {
  id: string
  object: 'job'
  status: JobStatus
  category: string
  action: string
  profile_id: string | null
  status_url: string
  created_at: string
  started_at: string | null
  finished_at: string | null
  /** When succeeded: what tools.run() returns. */
  result?: ToolRun<T>
  /** When failed: the status and detail the synchronous call would have answered. */
  error?: { status: number; detail: string }
}

export interface SandboxCheck extends DryRun {
  sandbox: true
  key_allows: null
}

type Json = Record<string, unknown>

function query(values: Record<string, string | number | undefined>): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(values)) if (value !== undefined) params.set(key, String(value))
  const qs = params.toString()
  return qs ? `?${qs}` : ''
}

const toolPath = (category: string, action: string) =>
  `/v1/tools/${encodeURIComponent(category)}/${encodeURIComponent(action)}`

async function parseBody(response: Response): Promise<unknown> {
  const text = await response.text()
  try { return text ? JSON.parse(text) : null } catch { return text }
}

function errorFrom(response: Response, parsed: unknown, rateLimit: RateLimit): McpAdsError {
  const detail = (parsed as { detail?: unknown } | null)?.detail
  return new McpAdsError(response.status, typeof detail === 'string' ? detail : String(parsed ?? ''), rateLimit)
}

/**
 * The public sandbox: check a tool call with no API key. Nothing reaches a
 * platform and nothing changes; use it to try call shapes before you have a key.
 */
export async function sandboxCheck(
  category: string,
  action: string,
  args: Json = {},
  options: { baseUrl?: string; fetch?: typeof fetch; signal?: AbortSignal } = {},
): Promise<SandboxCheck> {
  const base = (options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, '')
  const response = await (options.fetch ?? fetch)(
    `${base}/v1/sandbox/tools/${encodeURIComponent(category)}/${encodeURIComponent(action)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(args),
      signal: options.signal,
    },
  )
  const parsed = await parseBody(response)
  if (!response.ok) throw errorFrom(response, parsed, readRateLimit(response.headers))
  return parsed as SandboxCheck
}

function readRateLimit(headers: Headers): RateLimit {
  const num = (name: string) => {
    const value = headers.get(name)
    return value === null ? null : Number(value)
  }
  return { limit: num('RateLimit-Limit'), remaining: num('RateLimit-Remaining'), resetSeconds: num('RateLimit-Reset') }
}

function newIdempotencyKey(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto
  return c?.randomUUID ? c.randomUUID() : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

export class McpAds {
  readonly baseUrl: string
  /** The rate-limit headers of the last response. */
  lastRateLimit: RateLimit = { limit: null, remaining: null, resetSeconds: null }
  private readonly apiKey: string
  private readonly maxRetries: number
  private readonly fetchImpl: typeof fetch

  constructor(options: McpAdsOptions = {}) {
    const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env ?? {}
    const apiKey = options.apiKey ?? env.MCP_ADS_API_KEY
    if (!apiKey) throw new Error('Pass apiKey or set MCP_ADS_API_KEY (an mcp_live_ key from https://mcp-ads.com/console).')
    this.apiKey = apiKey
    this.baseUrl = (options.baseUrl ?? env.MCP_ADS_BASE_URL ?? DEFAULT_BASE_URL).replace(/\/+$/, '')
    this.maxRetries = options.maxRetries ?? 2
    this.fetchImpl = options.fetch ?? fetch
  }

  /** Any /v1 call. Returns the parsed JSON body; throws McpAdsError on a non-2xx answer. */
  async request<T = unknown>(method: string, path: string, body?: unknown, options: RequestOptions = {}): Promise<T> {
    const headers: Record<string, string> = { Authorization: `Bearer ${this.apiKey}`, Accept: 'application/json' }
    if (body !== undefined) headers['Content-Type'] = 'application/json'
    if (options.profileId) headers['X-Profile-Id'] = options.profileId
    if (options.dryRun) headers['X-Dry-Run'] = 'true'
    if (options.async) headers.Prefer = 'respond-async'
    if (method === 'POST' || method === 'PATCH') headers['Idempotency-Key'] = options.idempotencyKey ?? newIdempotencyKey()

    for (let attempt = 0; ; attempt++) {
      const response = await this.fetchImpl(`${this.baseUrl}${path}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: options.signal,
      })
      this.lastRateLimit = readRateLimit(response.headers)
      // 429: nothing ran. 409 with Retry-After: the same Idempotency-Key is still
      // running, and the retry returns its response. 5xx only for reads: a write
      // the platform half-did must not be sent again blindly.
      const retryable = response.status === 429
        || (response.status === 409 && response.headers.has('Retry-After'))
        || (response.status >= 500 && method === 'GET')
      if (retryable && attempt < this.maxRetries) {
        const after = Number(response.headers.get('Retry-After'))
        await sleep((Number.isFinite(after) && after > 0 ? after : 2 ** attempt) * 1000)
        continue  // same Idempotency-Key, so a write is never run twice
      }
      const parsed = await parseBody(response)
      if (!response.ok) throw errorFrom(response, parsed, this.lastRateLimit)
      return parsed as T
    }
  }

  readonly profiles = {
    create: (body: { name: string; external_id?: string; metadata?: Json }, options?: RequestOptions) =>
      this.request<Profile>('POST', '/v1/profiles', body, options),
    /** One page, newest first. Pass the page's next_cursor as cursor for the next one. */
    list: (q: { external_id?: string; limit?: number; cursor?: string } = {}) =>
      this.request<Page<Profile>>('GET', `/v1/profiles${query(q)}`),
    /** Every profile, following cursors. */
    iterate: (q: { external_id?: string; limit?: number } = {}) =>
      this.paginate<Profile>((cursor) => this.request<Page<Profile>>('GET', `/v1/profiles${query({ ...q, cursor })}`)),
    get: (profileId: string) => this.request<Profile>('GET', `/v1/profiles/${encodeURIComponent(profileId)}`),
    update: (profileId: string, body: { name?: string; external_id?: string; metadata?: Json }, options?: RequestOptions) =>
      this.request<Profile>('PATCH', `/v1/profiles/${encodeURIComponent(profileId)}`, body, options),
    delete: (profileId: string) => this.request<Json>('DELETE', `/v1/profiles/${encodeURIComponent(profileId)}`),
    accounts: (profileId: string) =>
      this.request<{ profile_id: string; items: Json[] }>('GET', `/v1/profiles/${encodeURIComponent(profileId)}/accounts`),
    disconnect: (profileId: string, connectionId: string) =>
      this.request<Json>('DELETE', `/v1/profiles/${encodeURIComponent(profileId)}/accounts/${encodeURIComponent(connectionId)}`),
  }

  readonly connect = {
    platforms: () => this.request<{ items: Json[] }>('GET', '/v1/connect/platforms'),
    /** A single-use link (30 minutes) your customer opens to connect one platform. */
    createLink: (platform: string, body: { profile_id: string; redirect_url?: string }, options?: RequestOptions) =>
      this.request<{ connect_url: string; [key: string]: unknown }>('POST', `/v1/connect/${encodeURIComponent(platform)}`, body, options),
  }

  readonly tools = {
    /** Categories, or one category's actions with their JSON Schema parameters. */
    list: (q: { category?: string; search?: string; limit?: number; cursor?: string } = {}) =>
      this.request<Json>('GET', `/v1/tools${query(q)}`),
    /** Every action in one category, following cursors. */
    iterate: (category: string, q: { search?: string; limit?: number } = {}) =>
      this.paginate<Json>((cursor) => this.request<Page<Json>>('GET', `/v1/tools${query({ category, ...q, cursor })}`)),
    run: <T = unknown>(category: string, action: string, args: Json = {}, options?: RequestOptions) =>
      this.request<ToolRun<T>>('POST', toolPath(category, action), args, options),
    /** Test mode: what run() would do, without running it. */
    dryRun: (category: string, action: string, args: Json = {}, options: RequestOptions = {}) =>
      this.request<DryRun>('POST', toolPath(category, action), args, { ...options, dryRun: true }),
    /** Start the call as a job (202) and return the job at once; follow it with jobs.get or jobs.wait. */
    start: <T = unknown>(category: string, action: string, args: Json = {}, options: RequestOptions = {}) =>
      this.request<Job<T>>('POST', toolPath(category, action), args, { ...options, async: true }),
    /** start() then jobs.wait(): what run() returns, without holding one long request open. */
    runAsync: async <T = unknown>(category: string, action: string, args: Json = {},
                                  options: RequestOptions & WaitOptions = {}): Promise<ToolRun<T>> => {
      const job = await this.tools.start<T>(category, action, args, options)
      if (job.status === 'succeeded' && job.result) return job.result
      return this.jobs.wait<T>(job.id, options)
    },
  }

  readonly jobs = {
    get: <T = unknown>(jobId: string, options: { signal?: AbortSignal } = {}) =>
      this.request<Job<T>>('GET', `/v1/jobs/${encodeURIComponent(jobId)}`, undefined, options),
    /** Poll until the job ends. Resolves with its result; throws McpAdsError with the call's own status if it failed. */
    wait: async <T = unknown>(jobId: string, options: WaitOptions = {}): Promise<ToolRun<T>> => {
      const deadline = Date.now() + (options.timeoutMs ?? 5 * 60_000)
      for (;;) {
        const job = await this.jobs.get<T>(jobId, options)
        if (job.status === 'succeeded') return job.result as ToolRun<T>
        if (job.status === 'failed') {
          throw new McpAdsError(job.error?.status ?? 500, job.error?.detail ?? 'The job failed.', this.lastRateLimit)
        }
        if (Date.now() >= deadline) {
          throw new McpAdsError(504, `Job ${jobId} is still ${job.status}; poll it again later.`, this.lastRateLimit)
        }
        await sleep(options.intervalMs ?? 2000)
      }
    },
  }

  private async *paginate<T>(fetchPage: (cursor?: string) => Promise<Page<T>>): AsyncGenerator<T> {
    let cursor: string | undefined
    for (;;) {
      const page = await fetchPage(cursor)
      for (const item of page.items ?? []) yield item
      if (!page.has_more || !page.next_cursor) return
      cursor = page.next_cursor
    }
  }
}

export default McpAds
