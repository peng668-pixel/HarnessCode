import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, test } from "bun:test";
import { z } from "zod";

import { createCodingAgent } from "@/coding";
import { Model, type AssistantMessage, type ModelProvider } from "@/foundation";

import { loadMcpServerConfigs } from "../config";
import { jsonSchemaToZodObject, makeMcpToolName, sanitizeMcpIdentifier } from "../tool-bridge";

let tempDir: string | undefined;

afterEach(async () => {
  if (tempDir) {
    await rm(tempDir, { recursive: true, force: true });
    tempDir = undefined;
  }
});

describe("MCP config loading", () => {
  test("loads user and project MCP configs with project overrides", async () => {
    tempDir = await mkdtemp(join(tmpdir(), "harnesscode-mcp-config-"));
    const home = join(tempDir, "home");
    const project = join(tempDir, "project");
    await mkdir(home, { recursive: true });
    await mkdir(join(project, ".helixent"), { recursive: true });

    await writeFile(
      join(home, "mcp.json"),
      JSON.stringify({
        mcpServers: {
          docs: { command: "node", args: ["user-server.js"] },
          disabled: { command: "node", disabled: true },
        },
      }),
    );
    await writeFile(
      join(project, ".helixent", "mcp.json"),
      JSON.stringify({
        mcpServers: {
          docs: { command: "bun", args: ["project-server.ts"], cwd: "." },
        },
      }),
    );

    const result = await loadMcpServerConfigs({ cwd: project, helixentHome: home });

    expect(result.errors).toHaveLength(0);
    expect(result.files).toHaveLength(2);
    expect(result.servers.docs?.command).toBe("bun");
    expect(result.servers.docs?.args).toEqual(["project-server.ts"]);
    expect(result.servers.docs?.cwd).toBe(join(project, ".helixent"));
    expect(result.servers.disabled?.disabled).toBe(true);
  });
});

describe("MCP tool bridge helpers", () => {
  test("creates model-safe MCP tool names", () => {
    expect(sanitizeMcpIdentifier("filesystem/read file")).toBe("filesystem_read_file");
    expect(makeMcpToolName("local fs", "read-file")).toBe("mcp__local_fs__read-file");
  });

  test("converts basic MCP JSON schema to a Zod object", () => {
    const schema = jsonSchemaToZodObject({
      type: "object",
      required: ["path"],
      properties: {
        path: { type: "string" },
        recursive: { type: "boolean" },
        depth: { type: "integer" },
      },
    });

    expect(schema.parse({ path: "src", recursive: true, depth: 2 })).toEqual({
      path: "src",
      recursive: true,
      depth: 2,
    });
    expect(() => schema.parse({ recursive: true })).toThrow(z.ZodError);
  });
});

describe("coding agent extension tools", () => {
  test("adds MCP-style extra tools to the agent tool list", async () => {
    tempDir = await mkdtemp(join(tmpdir(), "harnesscode-extra-tools-"));
    const agent = await createCodingAgent({
      model: new Model("test-model", new StaticProvider()),
      cwd: tempDir,
      extraTools: [
        {
          name: "mcp__docs__search",
          description: "Search docs",
          parameters: z.object({ query: z.string() }),
          invoke: async () => "ok",
        },
      ],
      extraToolsRequiringApproval: ["mcp__docs__search"],
    });

    expect(agent.tools?.some((tool) => tool.name === "mcp__docs__search")).toBe(true);
  });
});

class StaticProvider implements ModelProvider {
  async invoke(): Promise<AssistantMessage> {
    return { role: "assistant", content: [{ type: "text", text: "ok" }] };
  }

  async *stream(): AsyncGenerator<AssistantMessage> {
    yield { role: "assistant", content: [{ type: "text", text: "ok" }] };
  }
}
