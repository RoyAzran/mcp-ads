# AGENTS.md

Guidance for AI coding agents (Claude Code, Codex, Cursor, Copilot and others) working in this repository or
integrating with MCP Ads.

## What this repo is

The open-source MCP Ads server. It's a Model Context Protocol server that exposes Google Ads, Meta Ads, GA4,
Search Console, Tag Manager, TikTok, LinkedIn, Microsoft Advertising, Snapchat and WordPress as tools.
The hosted version runs at https://mcp-ads.com.

| Path | What it is |
|---|---|
| `server.py`, `mcp_server.py`, `slim_mcp.py` | Server entry points (full and slim tool surfaces) |
| `tools/` | One module per platform. Each tool calls the platform's real API and returns its JSON |
| `tool_registry.py`, `permissions.py` | The action catalogue, and which actions count as writes |
| `credentials*.py` | Where tokens come from. Never read tokens from env inside a tool |
| `cli/` | `@marketingmcp/cli`, a local stdio MCP server that forwards to any MCP Ads server |
| `sdk/js/` | `mcp-ads` on npm, the TypeScript client and CLI for the hosted Developer API (`/v1`) |
| `plugin/` | Agent plugin: `plugin.json`, `mcp.json` and the `ads-manager` skill |
| `scripts/check_*.py` | Regression checks. Each one pins a real production failure |

## Before you change code

Run these checks. CI runs them plus the rest of `scripts/check_*.py`:

```bash
python -m py_compile $(git ls-files '*.py')
python tests/test_no_private_imports.py
python scripts/check_tools_execute.py
python scripts/check_tool_collisions.py
```

If a check fails, read its docstring before working around it.

## Rules

- **Write tools create entities paused.** Name them so `permissions.py` recognises them as writes
  (`*_create_*`, `*_update_*`, ...).
- **Never store or log credential values.** Resolve them through `credentials.provider()`.
- **Error messages say what to do next.** "Not connected, add X to your .env" is better than a stack trace.
- **Leave the boundary gate alone.** Don't weaken `tests/test_no_private_imports.py`.

## Using MCP Ads from an agent

- **MCP server (Streamable HTTP):** https://mcp-ads.com/mcp-slim. Authenticate with OAuth (dynamic client
  registration plus PKCE) or with `Authorization: Bearer mcp_live_...`. Details: https://mcp-ads.com/auth.md
- **Developer REST API:** https://mcp-ads.com/v1/openapi.json. It supports `Idempotency-Key`, `RateLimit-*`
  headers, and test mode with `X-Dry-Run: true`.
- **Site index for agents:** https://mcp-ads.com/llms.txt
- **Pricing:** https://mcp-ads.com/pricing.md
