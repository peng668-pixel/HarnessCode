# Harnesscode Web Integrations

Harnesscode Web can call two kinds of extensions without running the CLI in the background:

- Skills: prompt packs discovered from `SKILL.md` files.
- MCP tools: tools exposed by local stdio MCP servers.

## Skills

The server scans these directories when a Web session starts:

- `<repo>/skills`
- `<repo>/.agents/skills`
- `~/.helixent/skills`
- `~/.agents/skills`

Each skill lives in a folder with a `SKILL.md` file:

```md
---
name: code-review
description: Review code for correctness and test gaps
---

Use this skill when reviewing code changes.
```

In the Web app, choose a skill from the composer. The selected skill name is sent as `requestedSkillName` with the next user message, then the Agent's existing skills middleware loads the matching instructions.

Installed project skills:

- `coding-plan`
- `deep-research-plan`
- `frontend-design`
- `playwright-cli`

## MCP

Harnesscode reads MCP server config from:

- `~/.helixent/mcp.json`
- `<repo>/.helixent/mcp.json`

Project config overrides user config for servers with the same name.
The repository ignores `.helixent/`, so project-local credentials can stay out of git.

```json
{
  "mcpServers": {
    "filesystem": {
      "command": "npx",
      "args": ["-y", "@modelcontextprotocol/server-filesystem", "D:/work"],
      "env": {
        "EXAMPLE_TOKEN": "server-side-only"
      }
    }
  }
}
```

MCP tools appear in the Web Inspector as `mcp__<server>__<tool>`. Tools marked by the MCP server as read-only run directly; unknown, destructive, or open-world tools require browser approval before execution.

Environment variables in MCP config stay on the server and are never sent to the browser.

Current local integration:

- `lark-mcp` is configured through the project-local `.helixent/mcp.json`.
- `@larksuiteoapi/lark-mcp` is installed as a dev dependency.
- The MCP bridge can discover Feishu/Lark OpenAPI tools from this server.
