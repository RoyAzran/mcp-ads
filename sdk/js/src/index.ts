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

type Json = Record<string, unknown>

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
      const text = await response.text()
      let parsed: unknown = text
      try { parsed = text ? JSON.parse(text) : null } catch { /* not JSON */ }
      if (!response.ok) {
        const detail = (parsed as { detail?: unknown } | null)?.detail
        throw new McpAdsError(response.status, typeof detail === 'string' ? detail : text, this.lastRateLimit)
      }
      return parsed as T
    }
  }

  readonly profiles = {
    create: (body: { name: string; external_id?: string; metadata?: Json }, options?: RequestOptions) =>
      this.request<Profile>('POST', '/v1/profiles', body, options),
    list: (query: { external_id?: string; limit?: number; offset?: number } = {}) => {
      const params = new URLSearchParams()
      for (const [key, value] of Object.entries(query)) if (value !== undefined) params.set(key, String(value))
      const qs = params.toString()
      return this.request<{ items: Profile[]; total: number; limit: number; offset: number }>('GET', `/v1/profiles${qs ? `?${qs}` : ''}`)
    },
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
    list: (query: { category?: string; search?: string; limit?: number; offset?: number } = {}) => {
      const params = new URLSearchParams()
      for (const [key, value] of Object.entries(query)) if (value !== undefined) params.set(key, String(value))
      const qs = params.toString()
      return this.request<Json>('GET', `/v1/tools${qs ? `?${qs}` : ''}`)
    },
    run: <T = unknown>(category: string, action: string, args: Json = {}, options?: RequestOptions) =>
      this.request<ToolRun<T>>('POST', `/v1/tools/${encodeURIComponent(category)}/${encodeURIComponent(action)}`, args, options),
    /** Test mode: what run() would do, without running it. */
    dryRun: (category: string, action: string, args: Json = {}, options: RequestOptions = {}) =>
      this.request<DryRun>('POST', `/v1/tools/${encodeURIComponent(category)}/${encodeURIComponent(action)}`, args, { ...options, dryRun: true }),
  }
}

export default McpAds
