# directory.here MCP server

[![mcptry](https://mcptry.com/badge/here.directory/directory)](https://mcptry.com/servers/here.directory/directory)

[directory.here](https://directory.here) is a directory of directories for humans and AI agents. It is a curated collection of lists, catalogs, marketplaces, and registries, so a person or an agent can find the right directory for a topic (startup lists, AI tools, job boards, APIs, and more).

This repository is the source of the public MCP server that is already live. It speaks stateless JSON-RPC 2.0 over [Streamable HTTP](https://modelcontextprotocol.io). It reads the public feed at [directories.json](https://directory.here/directories.json) and caches that feed for one hour. No key or sign-in is needed.

**Endpoint:** `https://mcp.directory.here/mcp`

More about the data:

- Agent guide: https://directory.here/agents/
- Short brief for models: https://directory.here/llms.txt
- Full directory feed: https://directory.here/directories.json

The same server is registered for MCP clients in [`server.json`](server.json).

It is listed in the official [MCP Registry](https://registry.modelcontextprotocol.io/v0.1/servers?search=here.directory) as `here.directory/directory`.

## Connect a client

### Generic MCP config

Clients that speak Streamable HTTP can use this `mcpServers` block:

```json
{
  "mcpServers": {
    "directory-here": {
      "type": "streamable-http",
      "url": "https://mcp.directory.here/mcp"
    }
  }
}
```

### Claude Desktop

Claude Desktop starts local stdio servers. Use [`mcp-remote`](https://www.npmjs.com/package/mcp-remote) to reach this HTTP endpoint. Add this to `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "directory-here": {
      "command": "npx",
      "args": [
        "-y",
        "mcp-remote",
        "https://mcp.directory.here/mcp"
      ]
    }
  }
}
```

### Cursor

In Cursor, open MCP settings, or add this to `.cursor/mcp.json` in a project (or `~/.cursor/mcp.json` for every project):

```json
{
  "mcpServers": {
    "directory-here": {
      "url": "https://mcp.directory.here/mcp"
    }
  }
}
```

## Tools

All five tools are read-only. `submit_directory_info` only explains how to submit a directory. This server does not send the submission.

### `search_directories`

Search by keyword. Returns a ranked list of matching directories (name, URL, short description, category, listing page, and flags).

| Parameter | Type | Notes |
| --- | --- | --- |
| `query` | string | Keywords matched against names, descriptions, and categories. May be empty when you pass a filter. |
| `category` | string | Category slug or name, for example `ai-agents`. Use `list_categories` to see them all. |
| `audience` | string | `humans`, `agents`, or `both`. `agents` includes directories for agents or both. `humans` includes directories for people or both. `both` returns only directories that serve both. |
| `has_api` | boolean | `true` keeps only directories known to offer an API. `false` or omitted does not filter, because most listings have no API flag recorded. |
| `tier` | string | `featured`, `premium`, or `free`. Featured and premium are paid placements. Free is the default tier. |
| `claimed` | boolean | `true` keeps only listings whose owner has claimed and verified them. |
| `limit` | integer | Maximum results. Default 10, maximum 50. |

### `get_directory`

Get the full record for one listing, by slug or by URL. Returns name, URL, description, category, audience, flags, last checked date, and listing page.

| Parameter | Type | Notes |
| --- | --- | --- |
| `slug` | string | Listing slug, for example `launchitx`. The part after `/d/` in a listing page URL. |
| `url` | string | The directory's own website URL, or its directory.here listing page URL. |

Provide `slug` or `url` (or both).

### `list_categories`

No parameters. Lists every category with how many directories it holds, plus the human page URL and the JSON feed URL for that category.

### `random_directories`

A few directories for discovery. Results change on each call. Paid featured and premium listings are included only if they are present, and they are ordered first.

| Parameter | Type | Notes |
| --- | --- | --- |
| `category` | string | Optional category slug or name. |
| `count` | integer | How many to return. Default 5, maximum 20. |

### `submit_directory_info`

No parameters. Returns the submission URL (`https://directory.here/submit/`) and the rules. Nothing is submitted by this server.

## Self-host

The Worker has no runtime dependencies. To run the same source on Cloudflare Workers with [Wrangler](https://developers.cloudflare.com/workers/wrangler/):

```bash
npm install
npx wrangler login
npm run dev
```

`npm run dev` serves it locally. When you are happy with it, publish with:

```bash
npm run deploy
```

Wrangler publishes a Worker named `directory-here-mcp` (see `wrangler.toml`). Point clients at the `/mcp` path on the URL Wrangler prints. Your Cloudflare login stays on your machine. `wrangler.toml` has no account id, routes, or secrets.

## Licence

Copyright 2026 directory.here. This project is released under the MIT License. See [LICENSE](LICENSE).
