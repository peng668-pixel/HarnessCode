import { exists } from "node:fs/promises";
import os from "node:os";
import { dirname, join, resolve } from "node:path";

export interface McpServerConfig {
  command: string;
  args?: string[];
  env?: Record<string, string>;
  cwd?: string;
  disabled?: boolean;
}

export interface McpConfigLoadResult {
  servers: Record<string, McpServerConfig>;
  files: string[];
  errors: McpConfigError[];
}

export interface McpConfigError {
  file: string;
  message: string;
}

interface McpConfigFile {
  mcpServers?: Record<string, McpServerConfig>;
}

export async function loadMcpServerConfigs({
  cwd,
  helixentHome = process.env.HELIXENT_HOME ?? join(os.homedir(), ".helixent"),
}: {
  cwd: string;
  helixentHome?: string;
}): Promise<McpConfigLoadResult> {
  const result: McpConfigLoadResult = { servers: {}, files: [], errors: [] };
  const files = [join(helixentHome, "mcp.json"), join(cwd, ".helixent", "mcp.json")];

  for (const file of files) {
    const resolvedFile = resolvePath(file);
    if (!(await exists(resolvedFile))) continue;
    result.files.push(resolvedFile);

    try {
      const parsed = (await Bun.file(resolvedFile).json()) as McpConfigFile;
      const configs = parsed.mcpServers ?? {};
      for (const [name, config] of Object.entries(configs)) {
        if (!isMcpServerConfig(config)) {
          result.errors.push({ file: resolvedFile, message: `Invalid MCP server config for "${name}".` });
          continue;
        }
        result.servers[name] = normalizeMcpServerConfig(config, dirname(resolvedFile));
      }
    } catch (error) {
      result.errors.push({
        file: resolvedFile,
        message: error instanceof Error ? error.message : String(error),
      });
    }
  }

  return result;
}

function isMcpServerConfig(value: unknown): value is McpServerConfig {
  if (!value || typeof value !== "object") return false;
  const config = value as McpServerConfig;
  if (typeof config.command !== "string" || config.command.trim().length === 0) return false;
  if (config.args !== undefined && !Array.isArray(config.args)) return false;
  if (config.env !== undefined && !isStringRecord(config.env)) return false;
  if (config.cwd !== undefined && typeof config.cwd !== "string") return false;
  if (config.disabled !== undefined && typeof config.disabled !== "boolean") return false;
  return true;
}

function normalizeMcpServerConfig(config: McpServerConfig, configDir: string): McpServerConfig {
  return {
    ...config,
    command: config.command.trim(),
    args: config.args?.map(String),
    cwd: config.cwd ? resolvePath(config.cwd, configDir) : undefined,
    env: config.env ? { ...config.env } : undefined,
  };
}

function isStringRecord(value: unknown): value is Record<string, string> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  return Object.values(value).every((item) => typeof item === "string");
}

function resolvePath(path: string, baseDir = process.cwd()): string {
  if (path === "~") return os.homedir();
  if (path.startsWith("~/") || path.startsWith("~\\")) return join(os.homedir(), path.slice(2));
  return resolve(baseDir, path);
}
