#!/usr/bin/env node
/* mcp-ads: the MCP Ads Developer API from a shell.
 *
 *   MCP_ADS_API_KEY=mcp_live_... npx mcp-ads tools
 *   npx mcp-ads tools meta_ads_action --search insights
 *   npx mcp-ads run meta_ads_action meta_ads_list_ad_accounts '{}' --profile <id> [--dry-run | --async]
 *   npx mcp-ads sandbox meta_ads_action meta_ads_get_insights '{}'   (no key needed)
 *   npx mcp-ads profiles | profile-create "Acme" [--external-id cust_1] | connect meta_ads --profile <id>
 *
 * Prints JSON to stdout; errors go to stderr with a non-zero exit code.
 */
import { McpAds, McpAdsError, sandboxCheck } from './index.js'

const HELP = `mcp-ads <command> [args] [options]

Commands
  tools [category] [--search text]        List categories, or one category's actions
  run <category> <action> [json-args]     Run an action (--profile <id>, --dry-run, --async)
  job <job-id> [--wait]                   An async job's state (--wait: until it ends)
  sandbox <category> <action> [json-args] Check a call with no API key; nothing runs
  profiles [--external-id id] [--all]     List your customers' profiles (--all: every page)
  profile-create <name> [--external-id id]
  accounts --profile <id>                 A profile's connected accounts
  platforms                               Platforms a connect link can connect
  connect <platform> --profile <id> [--redirect-url url]

Options
  --api-key <key>   Defaults to $MCP_ADS_API_KEY (from https://mcp-ads.com/console)
  --base-url <url>  Defaults to https://mcp-ads.com
  --dry-run         Test mode: check the call without running it
  --async           Start the call as a job (202), then wait for it; --no-wait prints the job at once

Docs: https://mcp-ads.com/developers  API: https://mcp-ads.com/v1/openapi.json`

const BOOLEAN_FLAGS = new Set(['dry-run', 'help', 'async', 'no-wait', 'wait', 'all'])

function parse(argv: string[]): { positional: string[]; flags: Record<string, string | true> } {
  const positional: string[] = []
  const flags: Record<string, string | true> = {}
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg.startsWith('--')) {
      const name = arg.slice(2)
      const next = argv[i + 1]
      if (next !== undefined && !next.startsWith('--') && !BOOLEAN_FLAGS.has(name)) {
        flags[name] = next
        i++
      } else {
        flags[name] = true
      }
    } else {
      positional.push(arg)
    }
  }
  return { positional, flags }
}

function str(value: string | true | undefined): string | undefined {
  return typeof value === 'string' ? value : undefined
}

function need(value: string | undefined, what: string): string {
  if (!value) throw new Error(`Missing ${what}. Run mcp-ads --help.`)
  return value
}

async function main(): Promise<void> {
  const { positional, flags } = parse(process.argv.slice(2))
  const [command, ...rest] = positional
  if (!command || flags.help || command === 'help') {
    console.log(HELP)
    return
  }
  if (command === 'sandbox') {
    const args = rest[2] ? JSON.parse(rest[2]) : {}
    const check = await sandboxCheck(need(rest[0], 'category'), need(rest[1], 'action'), args, { baseUrl: str(flags['base-url']) })
    console.log(JSON.stringify(check, null, 2))
    return
  }
  const ads = new McpAds({ apiKey: str(flags['api-key']), baseUrl: str(flags['base-url']) })
  const profileId = str(flags.profile)
  let result: unknown
  switch (command) {
    case 'tools':
      result = await ads.tools.list({ category: rest[0], search: str(flags.search) })
      break
    case 'run': {
      const args = rest[2] ? JSON.parse(rest[2]) : {}
      const options = { profileId, dryRun: flags['dry-run'] === true }
      const category = need(rest[0], 'category')
      const action = need(rest[1], 'action')
      if (flags.async === true && !options.dryRun) {
        result = flags['no-wait'] === true
          ? await ads.tools.start(category, action, args, options)
          : await ads.tools.runAsync(category, action, args, options)
      } else {
        result = await ads.tools.run(category, action, args, options)
      }
      break
    }
    case 'job':
      result = flags.wait === true ? await ads.jobs.wait(need(rest[0], 'job id')) : await ads.jobs.get(need(rest[0], 'job id'))
      break
    case 'profiles':
      if (flags.all === true) {
        const items = []
        for await (const profile of ads.profiles.iterate({ external_id: str(flags['external-id']) })) items.push(profile)
        result = { items, has_more: false, next_cursor: null }
      } else {
        result = await ads.profiles.list({ external_id: str(flags['external-id']), cursor: str(flags.cursor) })
      }
      break
    case 'profile-create':
      result = await ads.profiles.create({ name: need(rest[0], 'name'), external_id: str(flags['external-id']) })
      break
    case 'accounts':
      result = await ads.profiles.accounts(need(profileId, '--profile'))
      break
    case 'platforms':
      result = await ads.connect.platforms()
      break
    case 'connect':
      result = await ads.connect.createLink(need(rest[0], 'platform'), {
        profile_id: need(profileId, '--profile'),
        redirect_url: str(flags['redirect-url']),
      })
      break
    default:
      throw new Error(`Unknown command "${command}". Run mcp-ads --help.`)
  }
  console.log(JSON.stringify(result, null, 2))
}

main().catch((error: unknown) => {
  if (error instanceof McpAdsError) console.error(`Error ${error.status}: ${error.detail}`)
  else console.error(error instanceof Error ? error.message : String(error))
  process.exit(1)
})
