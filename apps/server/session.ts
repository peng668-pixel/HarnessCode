/* eslint-disable no-unused-vars */

import { join, resolve } from "node:path";

import type { ServerWebSocket } from "bun";

import type { Agent } from "@/agent";
import { listSkills } from "@/agent/skills/list-skills";
import { loadConfig, ensureHelixentHomeEnv } from "@/cli/config";
import { SettingsLoader, SettingsWriter } from "@/cli/settings";
import {
  ApprovalManager,
  AskUserQuestionManager,
  createCodingAgent,
  type ApprovalDecision,
  type ApprovalRequest,
  type AskUserQuestionResult,
  type AskUserQuestionRequest,
} from "@/coding";
import { AnthropicModelProvider } from "@/community/anthropic";
import { createMcpToolset, type McpToolset } from "@/community/mcp";
import { OpenAIModelProvider } from "@/community/openai";
import type { ModelProvider, TokenUsage, UserMessage } from "@/foundation";
import { Model } from "@/foundation";

import {
  HARNESSCODE_BRAND,
  isClientPacket,
  ReActEventMapper,
  type ClientPacket,
  type SkillInfo,
  type ServerPacket,
} from "../shared/protocol";

import { runDemoStream } from "./demo";

type HarnessSocket = ServerWebSocket<{ session: WebAgentSession }>;

export class WebAgentSession {
  private agent: Agent | null = null;
  private approvalManager = new ApprovalManager();
  private askUserQuestionManager = new AskUserQuestionManager();
  private currentApprovalId: string | null = null;
  private currentQuestionId: string | null = null;
  private mapper = new ReActEventMapper();
  private mcpToolset: McpToolset | null = null;
  private modelName = "unconfigured";
  private running = false;
  private skillsDirs: string[] = [];
  private ws: HarnessSocket | null = null;

  constructor(private readonly cwd: string) {
    this.approvalManager.subscribe((request) => this.handleApprovalRequest(request));
    this.askUserQuestionManager.subscribe((request) => this.handleQuestionRequest(request));
  }

  attach(ws: HarnessSocket) {
    this.ws = ws;
  }

  close() {
    this.agent?.abort();
    void this.mcpToolset?.close();
    this.ws = null;
  }

  async receive(raw: string | Buffer) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw.toString());
    } catch {
      this.sendError("Invalid JSON packet.");
      return;
    }

    if (!isClientPacket(parsed)) {
      this.sendError("Unsupported client packet.");
      return;
    }

    await this.handlePacket(parsed);
  }

  private async handlePacket(packet: ClientPacket) {
    switch (packet.type) {
      case "session.start":
        await this.ensureAgent();
        this.sendReady();
        await this.sendSkillsList();
        this.sendMcpTools();
        return;
      case "user.message":
        await this.runUserMessage(packet.text, packet.requestedSkillName ?? null);
        return;
      case "approval.respond":
        this.respondToApproval(packet.requestId, packet.decision);
        return;
      case "question.respond":
        this.respondToQuestion(packet.requestId, packet.result);
        return;
      case "session.abort":
        this.agent?.abort();
        this.running = false;
        this.send({ type: "session.done" });
        return;
      case "session.clear":
        this.agent?.clearMessages();
        this.mapper.reset();
        this.send({ type: "session.done" });
        return;
      case "skills.refresh":
        await this.ensureAgent();
        await this.sendSkillsList();
        return;
      case "mcp.refresh":
        if (!(await this.reloadAgentForMcp())) return;
        this.sendMcpTools();
        await this.sendSkillsList();
        return;
      case "demo.start":
        this.agent?.abort();
        this.mapper.reset();
        await runDemoStream((message) => this.send(message));
        return;
      default:
        return;
    }
  }

  private async ensureAgent() {
    if (this.agent) return;

    ensureHelixentHomeEnv();
    const config = loadConfig();
    const defaultModelName = config.defaultModel ?? config.models[0]?.name;
    const entry = defaultModelName ? config.models.find((item) => item.name === defaultModelName) : undefined;
    if (!entry) {
      throw new Error("No models configured. Run `helixent config model add` to add one.");
    }

    let provider: ModelProvider;
    if (entry.provider === "anthropic") {
      provider = new AnthropicModelProvider({ baseURL: entry.baseURL, apiKey: entry.APIKey });
    } else {
      provider = new OpenAIModelProvider({ baseURL: entry.baseURL, apiKey: entry.APIKey });
    }

    const model = new Model(entry.name, provider, {
      max_tokens: 16 * 1024,
      thinking: { type: "enabled" },
    });

    const settingsLoader = new SettingsLoader();
    const settingsWriter = new SettingsWriter(settingsLoader);
    this.skillsDirs = [
      join(this.cwd, "skills"),
      join(this.cwd, ".agents/skills"),
      join(Bun.env.HELIXENT_HOME!, "skills"),
      "~/.agents/skills",
      "~/.helixent/skills",
    ];
    this.mcpToolset = await createMcpToolset({ cwd: this.cwd });

    this.modelName = entry.name;
    this.agent = await createCodingAgent({
      model,
      cwd: this.cwd,
      skillsDirs: this.skillsDirs,
      askUser: this.approvalManager.askUser,
      askUserQuestion: this.askUserQuestionManager.askUserQuestion,
      approvalPersistence: {
        loadAllowList: (cwd) => settingsLoader.loadAllowList(cwd),
        persistAllowedTool: (cwd, toolName) => settingsWriter.appendAllowedTool(cwd, toolName),
      },
      extraTools: this.mcpToolset.tools,
      extraToolsRequiringApproval: this.mcpToolset.approvalToolNames,
    });
  }

  private async reloadAgentForMcp(): Promise<boolean> {
    if (this.running) {
      this.sendError("Cannot refresh MCP tools while a run is active.");
      return false;
    }
    this.agent?.abort();
    await this.mcpToolset?.close();
    this.agent = null;
    this.mcpToolset = null;
    await this.ensureAgent();
    return true;
  }

  private async runUserMessage(text: string, requestedSkillName: string | null) {
    if (this.running) {
      this.sendError("A run is already in progress.");
      return;
    }
    const trimmed = text.trim();
    if (!trimmed) return;

    try {
      await this.ensureAgent();
      if (!this.agent) throw new Error("Agent failed to initialize.");

      this.running = true;
      this.mapper.reset();
      this.agent.setRequestedSkillName(requestedSkillName);

      const userMessage: UserMessage = { role: "user", content: [{ type: "text", text: trimmed }] };
      this.send({ type: "message.append", message: userMessage });

      let usage: TokenUsage | undefined;
      for await (const event of this.agent.stream(userMessage)) {
        for (const phase of this.mapper.map(event)) {
          this.send({ type: "react.phase", phase });
        }
        if (event.type === "message") {
          if (event.message.role === "assistant") usage = event.message.usage ?? usage;
          this.send({ type: "message.append", message: event.message });
        }
      }
      this.send({ type: "session.done", usage });
    } catch (error) {
      if (!isAbortError(error)) {
        this.sendError(error instanceof Error ? error.message : String(error));
      }
    } finally {
      this.agent?.setRequestedSkillName(null);
      this.running = false;
    }
  }

  private sendReady() {
    this.send({
      type: "session.ready",
      model: this.modelName,
      cwd: this.cwd,
      brand: HARNESSCODE_BRAND,
      demoAvailable: true,
    });
  }

  private async sendSkillsList() {
    const skills = await listSkills(this.skillsDirs);
    this.send({
      type: "skills.list",
      skills: skills.filter(isSkillInfo).sort((a, b) => a.name.localeCompare(b.name)),
    });
  }

  private sendMcpTools() {
    this.send({
      type: "mcp.tools",
      tools: this.mcpToolset?.toolInfos ?? [],
      errors: this.mcpToolset?.errors,
    });
  }

  private handleApprovalRequest(request: ApprovalRequest | null) {
    if (!request) {
      this.currentApprovalId = null;
      return;
    }
    this.currentApprovalId = crypto.randomUUID();
    this.send({ type: "approval.request", requestId: this.currentApprovalId, toolUse: request.toolUse });
  }

  private respondToApproval(requestId: string, decision: ApprovalDecision) {
    if (requestId !== this.currentApprovalId) {
      this.sendError("Approval request is no longer active.");
      return;
    }
    this.approvalManager.respond(decision);
  }

  private handleQuestionRequest(request: AskUserQuestionRequest | null) {
    if (!request) {
      this.currentQuestionId = null;
      return;
    }
    this.currentQuestionId = crypto.randomUUID();
    this.send({ type: "question.request", requestId: this.currentQuestionId, params: request.params });
  }

  private respondToQuestion(requestId: string, result: AskUserQuestionResult) {
    if (requestId !== this.currentQuestionId) {
      this.sendError("Question request is no longer active.");
      return;
    }
    this.askUserQuestionManager.respondWithAnswers(result);
  }

  private send(packet: ServerPacket) {
    if (!this.ws) return;
    this.ws.send(JSON.stringify(packet));
  }

  private sendError(message: string) {
    this.send({ type: "session.error", message });
  }
}

export const repoRoot = resolve(import.meta.dir, "../..");

function isAbortError(error: unknown): boolean {
  if (error instanceof DOMException && error.name === "AbortError") return true;
  if (error instanceof Error && error.name === "AbortError") return true;
  if (error instanceof Error && error.constructor.name === "APIUserAbortError") return true;
  return false;
}

function isSkillInfo(skill: unknown): skill is SkillInfo {
  if (!skill || typeof skill !== "object") return false;
  const value = skill as SkillInfo;
  return typeof value.name === "string" && typeof value.description === "string" && typeof value.path === "string";
}
