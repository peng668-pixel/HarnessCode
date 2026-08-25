import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { getDefaultEnvironment, StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import type { CallToolResult, Tool as McpSdkTool } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";

import { defineTool, type Tool } from "@/foundation";

import { loadMcpServerConfigs, type McpConfigError, type McpServerConfig } from "./config";

export interface McpToolInfo {
  serverName: string;
  name: string;
  toolName: string;
  description?: string;
  requiresApproval: boolean;
}

export interface McpServerError {
  serverName?: string;
  message: string;
  file?: string;
}

export interface McpToolset {
  tools: Tool[];
  toolInfos: McpToolInfo[];
  approvalToolNames: string[];
  errors: McpServerError[];
  close: () => Promise<void>;
}

interface ConnectedMcpServer {
  name: string;
  client: Client;
}

type JsonSchema = {
  type?: string | string[];
  properties?: Record<string, JsonSchema>;
  required?: string[];
  items?: JsonSchema;
  enum?: unknown[];
};

export async function createMcpToolset({ cwd }: { cwd: string }): Promise<McpToolset> {
  const config = await loadMcpServerConfigs({ cwd });
  const connectedServers: ConnectedMcpServer[] = [];
  const tools: Tool[] = [];
  const toolInfos: McpToolInfo[] = [];
  const approvalToolNames: string[] = [];
  const errors: McpServerError[] = config.errors.map(toServerError);

  for (const [serverName, serverConfig] of Object.entries(config.servers)) {
    if (serverConfig.disabled) continue;

    try {
      const connected = await connectMcpServer(serverName, serverConfig, cwd);
      connectedServers.push(connected);
      const listed = await connected.client.listTools();

      for (const mcpTool of listed.tools) {
        const toolName = makeMcpToolName(serverName, mcpTool.name);
        const requiresApproval = requiresMcpApproval(mcpTool);
        if (requiresApproval) approvalToolNames.push(toolName);

        toolInfos.push({
          serverName,
          name: mcpTool.name,
          toolName,
          description: mcpTool.description,
          requiresApproval,
        });

        tools.push(
          defineTool({
            name: toolName,
            description: `[MCP:${serverName}] ${mcpTool.description ?? mcpTool.name}`,
            parameters: jsonSchemaToZodObject(mcpTool.inputSchema),
            invoke: async (input, signal) => {
              const result = await connected.client.callTool(
                { name: mcpTool.name, arguments: input },
                undefined,
                { signal },
              );
              return serializeMcpToolResult(result);
            },
          }),
        );
      }
    } catch (error) {
      errors.push({
        serverName,
        message: error instanceof Error ? error.message : String(error),
      });
    }
  }

  return {
    tools,
    toolInfos,
    approvalToolNames,
    errors,
    close: async () => {
      await Promise.allSettled(connectedServers.map((server) => server.client.close()));
    },
  };
}

export function makeMcpToolName(serverName: string, toolName: string): string {
  return `mcp__${sanitizeMcpIdentifier(serverName)}__${sanitizeMcpIdentifier(toolName)}`;
}

export function sanitizeMcpIdentifier(value: string): string {
  const sanitized = value
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return sanitized || "tool";
}

export function jsonSchemaToZodObject(schema: unknown): z.ZodObject<Record<string, z.ZodTypeAny>> {
  if (!isJsonSchema(schema) || schema.type !== "object") {
    return z.object({}).passthrough();
  }

  const shape: Record<string, z.ZodTypeAny> = {};
  const required = new Set(schema.required ?? []);
  for (const [key, property] of Object.entries(schema.properties ?? {})) {
    const valueSchema = jsonSchemaToZodValue(property);
    shape[key] = required.has(key) ? valueSchema : valueSchema.optional();
  }
  return z.object(shape).passthrough();
}

function jsonSchemaToZodValue(schema: JsonSchema): z.ZodTypeAny {
  if (Array.isArray(schema.enum) && schema.enum.length > 0) {
    const allowedValues = schema.enum.filter(isJsonLiteralValue);
    if (allowedValues.length > 0) {
      const allStrings = allowedValues.every((v) => typeof v === "string");
      if (allStrings) {
        return z.enum(allowedValues as [string, ...string[]]);
      }
      const literals = allowedValues.map((v) => z.literal(v as string | number | boolean));
      return z.union(literals as [z.ZodTypeAny, z.ZodTypeAny, ...z.ZodTypeAny[]]);
    }
  }

  const types = Array.isArray(schema.type) ? schema.type : schema.type ? [schema.type] : [];
  const nullable = types.includes("null");
  const concreteType = types.find((type) => type !== "null");

  let zodValue: z.ZodTypeAny;
  switch (concreteType) {
    case "string":
      zodValue = z.string();
      break;
    case "number":
    case "integer":
      zodValue = z.number();
      break;
    case "boolean":
      zodValue = z.boolean();
      break;
    case "array":
      zodValue = z.array(schema.items ? jsonSchemaToZodValue(schema.items) : z.object({}).passthrough());
      break;
    case "object":
      zodValue = jsonSchemaToZodObject(schema);
      break;
    default:
      zodValue = z.object({}).passthrough();
      break;
  }

  return nullable ? zodValue.nullable() : zodValue;
}

function isJsonSchema(value: unknown): value is JsonSchema {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function isJsonLiteralValue(value: unknown): value is string | number | boolean | null {
  return value === null || ["string", "number", "boolean"].includes(typeof value);
}

function requiresMcpApproval(tool: McpSdkTool): boolean {
  const annotations = tool.annotations;
  if (!annotations) return true;
  if (annotations.destructiveHint || annotations.openWorldHint) return true;
  return annotations.readOnlyHint !== true;
}

async function connectMcpServer(
  serverName: string,
  config: McpServerConfig,
  cwd: string,
): Promise<ConnectedMcpServer> {
  const client = new Client({
    name: "harnesscode-web",
    version: "1.0.0",
  });
  const transport = new StdioClientTransport({
    command: config.command,
    args: config.args ?? [],
    env: { ...getDefaultEnvironment(), ...config.env },
    cwd: config.cwd ?? cwd,
    stderr: "pipe",
  });

  await client.connect(transport);
  return { name: serverName, client };
}

function serializeMcpToolResult(result: Awaited<ReturnType<Client["callTool"]>>): string {
  if ("toolResult" in result) {
    return stringifyMcpValue(result.toolResult);
  }

  const typedResult = result as CallToolResult;
  const parts = typedResult.content.map((content) => {
    if (content.type === "text") return content.text;
    if (content.type === "resource" && "text" in content.resource) return content.resource.text;
    return stringifyMcpValue(content);
  });

  if (typedResult.structuredContent) {
    parts.push(stringifyMcpValue(typedResult.structuredContent));
  }

  const text = parts.filter(Boolean).join("\n\n") || stringifyMcpValue(result);
  return typedResult.isError ? `MCP tool error:\n${text}` : text;
}

function stringifyMcpValue(value: unknown): string {
  if (typeof value === "string") return value;
  return JSON.stringify(value, null, 2);
}

function toServerError(error: McpConfigError): McpServerError {
  return {
    file: error.file,
    message: error.message,
  };
}
