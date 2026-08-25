import type { AgentEvent } from "@/agent";
import type { ApprovalDecision } from "@/coding";
import type { AskUserQuestionParameters, AskUserQuestionResult } from "@/coding/tools/ask-user-question";
import type { AssistantMessage, NonSystemMessage, TokenUsage, ToolMessage, ToolUseContent } from "@/foundation";

export const HARNESSCODE_BRAND = "Harnesscode";

export type ReActPhaseName = "thought" | "action" | "observe" | "final";

export interface ReActPhase {
  phase: ReActPhaseName;
  step: number;
  label?: string;
  toolName?: string;
  input?: unknown;
  result?: unknown;
}

export interface SkillInfo {
  name: string;
  description: string;
  path: string;
}

export interface McpToolInfo {
  serverName: string;
  name: string;
  toolName: string;
  description?: string;
  requiresApproval: boolean;
}

export interface McpServerError {
  serverName?: string;
  file?: string;
  message: string;
}

export type ClientPacket =
  | { type: "session.start" }
  | { type: "user.message"; text: string; requestedSkillName?: string | null }
  | { type: "approval.respond"; requestId: string; decision: ApprovalDecision }
  | { type: "question.respond"; requestId: string; result: AskUserQuestionResult }
  | { type: "session.abort" }
  | { type: "session.clear" }
  | { type: "skills.refresh" }
  | { type: "mcp.refresh" }
  | { type: "demo.start" };

export type ServerPacket =
  | { type: "session.ready"; model: string; cwd: string; brand: typeof HARNESSCODE_BRAND; demoAvailable: boolean }
  | { type: "skills.list"; skills: SkillInfo[] }
  | { type: "mcp.tools"; tools: McpToolInfo[]; errors?: McpServerError[] }
  | { type: "message.append"; message: NonSystemMessage }
  | { type: "react.phase"; phase: ReActPhase }
  | { type: "approval.request"; requestId: string; toolUse: ToolUseContent }
  | { type: "question.request"; requestId: string; params: AskUserQuestionParameters }
  | { type: "session.error"; message: string }
  | { type: "session.done"; usage?: TokenUsage };

export function isClientPacket(value: unknown): value is ClientPacket {
  if (!value || typeof value !== "object" || !("type" in value)) return false;
  const packet = value as { type?: unknown };
  return typeof packet.type === "string";
}

export function extractTokenUsage(message: NonSystemMessage): TokenUsage | undefined {
  return message.role === "assistant" ? message.usage : undefined;
}

export class ReActEventMapper {
  private step = 1;
  private pendingToolResults = 0;

  map(event: AgentEvent): ReActPhase[] {
    if (event.type === "progress") {
      if (event.subtype === "tool") {
        return [
          {
            phase: "action",
            step: this.step,
            label: describeToolInput(event.name, event.input),
            toolName: event.name,
            input: event.input,
          },
        ];
      }
      return [
        {
          phase: "thought",
          step: this.step,
          label: summarizeAssistantSnapshot(event.message) ?? "Thinking",
        },
      ];
    }

    if (event.message.role === "assistant") {
      return this.mapAssistantMessage(event.message);
    }
    return this.mapToolMessage(event.message);
  }

  reset() {
    this.step = 1;
    this.pendingToolResults = 0;
  }

  private mapAssistantMessage(message: AssistantMessage): ReActPhase[] {
    const phases: ReActPhase[] = [];
    let toolCount = 0;

    for (const content of message.content) {
      if (content.type === "thinking" && content.thinking) {
        phases.push({
          phase: "thought",
          step: this.step,
          label: clampText(content.thinking, 140),
        });
      } else if (content.type === "tool_use") {
        toolCount += 1;
        phases.push({
          phase: "action",
          step: this.step,
          label: describeToolInput(content.name, content.input),
          toolName: content.name,
          input: content.input,
        });
      } else if (content.type === "text" && content.text && toolCount === 0) {
        phases.push({
          phase: "final",
          step: this.step,
          label: clampText(content.text, 180),
        });
      }
    }

    if (toolCount > 0) {
      this.pendingToolResults = toolCount;
    } else {
      this.step += 1;
    }

    return phases.length > 0 ? phases : [{ phase: "thought", step: this.step, label: "Assistant response" }];
  }

  private mapToolMessage(message: ToolMessage): ReActPhase[] {
    const phases = message.content.map((content) => ({
      phase: "observe" as const,
      step: this.step,
      label: "Tool result",
      result: content.content,
    }));

    this.pendingToolResults = Math.max(0, this.pendingToolResults - message.content.length);
    if (this.pendingToolResults === 0) {
      this.step += 1;
    }
    return phases;
  }
}

function summarizeAssistantSnapshot(message?: AssistantMessage): string | undefined {
  if (!message) return undefined;
  const thinking = message.content.find((content) => content.type === "thinking");
  if (thinking?.type === "thinking" && thinking.thinking) return clampText(thinking.thinking, 120);
  const text = message.content.find((content) => content.type === "text");
  if (text?.type === "text" && text.text) return clampText(text.text, 120);
  return undefined;
}

function clampText(text: string, max: number): string {
  const trimmed = text.replace(/\s+/g, " ").trim();
  if (trimmed.length <= max) return trimmed;
  return `${trimmed.slice(0, Math.max(0, max - 3))}...`;
}

function describeToolInput(toolName: string, input: unknown): string {
  if (input && typeof input === "object" && "description" in input) {
    const description = (input as { description?: unknown }).description;
    if (typeof description === "string" && description.trim()) {
      return clampText(description, 140);
    }
  }
  return `Running ${toolName}`;
}
