# Installing MCP Ads in Cline

MCP Ads is a hosted remote MCP server. There is nothing to clone, build or run
locally: Cline connects to the server URL, and the user signs in with OAuth.

## Steps

1. Open Cline's MCP settings (MCP Servers → Remote Servers, or edit
   `cline_mcp_settings.json`) and add:

   ```json
   {
     "mcpServers": {
       "mcp-ads": {
         "type": "streamableHttp",
         "url": "https://mcp-ads.com/mcp-slim"
       }
     }
   }
   ```

2. Save. The server answers the first request with `401` and an OAuth
   protected-resource header; Cline opens the MCP Ads sign-in in the browser.
   Sign in or create an account at mcp-ads.com and approve access.

3. In the MCP Ads dashboard (https://mcp-ads.com), connect the accounts the user
   wants to work with: Google Ads, Meta Ads, GA4, Search Console and so on.
   Each one is a browser sign-in on the platform's own page; no API keys.

4. Check the connection by asking Cline: "List my connected ad accounts."

## Notes

- No environment variables, API keys or local dependencies are needed.
- Write actions (creating campaigns, changing budgets, publishing posts) are
  proposed for the user's approval before they run.
- New accounts get a 7-day free trial; see https://mcp-ads.com/pricing.
- Self-hosting is possible from this repository (see README → Self-hosted quick
  start), but the hosted URL above is the recommended setup.
