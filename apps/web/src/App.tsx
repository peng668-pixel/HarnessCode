/* eslint-disable no-unused-vars */

import {
  Activity,
  Bot,
  Check,
  ChevronDown,
  CircleStop,
  Code2,
  Eye,
  ListTree,
  Play,
  Radio,
  RefreshCw,
  Send,
  ShieldCheck,
  Sparkles,
  TerminalSquare,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";

import type { AskUserQuestionParameters, AskUserQuestionResult } from "@/coding";
import type {
  AssistantMessage,
  NonSystemMessage,
  TokenUsage,
  ToolMessage,
  ToolUseContent,
  UserMessage,
} from "@/foundation";

import {
  HARNESSCODE_BRAND,
  type McpServerError,
  type McpToolInfo,
  type ReActPhase,
  type ServerPacket,
  type SkillInfo,
} from "../../shared/protocol";

type Mode = "live" | "demo";
type ConnectionState = "connecting" | "connected" | "closed";

type PhaseRecord = ReActPhase & {
  id: string;
  at: string;
};

type ReadyState = {
  model: string;
  cwd: string;
  brand: string;
};

type ApprovalState = Extract<ServerPacket, { type: "approval.request" }>;
type QuestionState = Extract<ServerPacket, { type: "question.request" }>;

const phaseIcons = {
  thought: Sparkles,
  action: TerminalSquare,
  observe: Eye,
  final: Bot,
};

const phaseLabels = {
  thought: "Thought",
  action: "Action",
  observe: "Observe",
  final: "Final",
};

export function App() {
  const wsRef = useRef<WebSocket | null>(null);
  const [connection, setConnection] = useState<ConnectionState>("connecting");
  const [ready, setReady] = useState<ReadyState>({ model: "loading", cwd: "", brand: HARNESSCODE_BRAND });
  const [mode, setMode] = useState<Mode>("live");
  const [messages, setMessages] = useState<NonSystemMessage[]>([]);
  const [phases, setPhases] = useState<PhaseRecord[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [approval, setApproval] = useState<ApprovalState | null>(null);
  const [question, setQuestion] = useState<QuestionState | null>(null);
  const [streaming, setStreaming] = useState(false);
  const [input, setInput] = useState(
    "Please summarize this project and explain how Harnesscode displays the ReAct loop.",
  );
  const [error, setError] = useState<string | null>(null);
  const [usage, setUsage] = useState<TokenUsage | undefined>();
  const [mobileTab, setMobileTab] = useState<"chat" | "react" | "inspect">("chat");
  const [skills, setSkills] = useState<SkillInfo[]>([]);
  const [selectedSkillName, setSelectedSkillName] = useState("");
  const [mcpTools, setMcpTools] = useState<McpToolInfo[]>([]);
  const [mcpErrors, setMcpErrors] = useState<McpServerError[]>([]);

  const sendPacket = useCallback((packet: unknown) => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      setError("Harnesscode server is not connected.");
      return;
    }
    ws.send(JSON.stringify(packet));
  }, []);

  const handlePacket = useCallback((packet: ServerPacket) => {
    switch (packet.type) {
      case "session.ready":
        setReady({ model: packet.model, cwd: packet.cwd, brand: packet.brand });
        setError(null);
        return;
      case "skills.list":
        setSkills(packet.skills);
        setSelectedSkillName((current) =>
          current && !packet.skills.some((skill) => skill.name === current) ? "" : current,
        );
        return;
      case "mcp.tools":
        setMcpTools(packet.tools);
        setMcpErrors(packet.errors ?? []);
        return;
      case "message.append":
        setMessages((current) => [...current, packet.message]);
        return;
      case "react.phase": {
        const record = {
          ...packet.phase,
          id: crypto.randomUUID(),
          at: new Date().toLocaleTimeString(),
        };
        setPhases((current) => mergePhaseRecords(current, record).slice(-80));
        setSelectedId(record.id);
        return;
      }
      case "approval.request":
        setApproval(packet);
        return;
      case "question.request":
        setQuestion(packet);
        return;
      case "session.error":
        setError(packet.message);
        setStreaming(false);
        return;
      case "session.done":
        setUsage((current) => packet.usage ?? current);
        setStreaming(false);
        return;
      default:
        return;
    }
  }, []);

  useEffect(() => {
    const protocol = location.protocol === "https:" ? "wss" : "ws";
    const host = location.hostname || "localhost";
    const ws = new WebSocket(`${protocol}://${host}:8787/ws`);
    wsRef.current = ws;

    ws.addEventListener("open", () => {
      setConnection("connected");
      ws.send(JSON.stringify({ type: "session.start" }));
    });
    ws.addEventListener("message", (event) => {
      try {
        handlePacket(JSON.parse(event.data) as ServerPacket);
      } catch {
        setError("Received an unreadable server packet.");
      }
    });
    ws.addEventListener("close", () => {
      setConnection("closed");
      setStreaming(false);
    });
    ws.addEventListener("error", () => {
      setConnection("closed");
      setError("Could not connect to the Harnesscode server on port 8787.");
    });

    return () => {
      ws.close();
    };
  }, [handlePacket]);

  const selectedPhase = useMemo(
    () => phases.find((phase) => phase.id === selectedId) ?? phases.at(-1),
    [phases, selectedId],
  );

  const toolsUsed = useMemo(() => collectToolUses(messages), [messages]);
  const latestOutput = useMemo(() => findLatestOutput(messages), [messages]);

  const submit = useCallback(() => {
    setError(null);
    setStreaming(true);
    setApproval(null);
    setQuestion(null);
    if (mode === "demo") {
      setMessages([]);
      setPhases([]);
      sendPacket({ type: "demo.start" });
      return;
    }
    sendPacket({ type: "user.message", text: input, requestedSkillName: selectedSkillName || null });
    setInput("");
  }, [input, mode, selectedSkillName, sendPacket]);

  const abort = useCallback(() => {
    sendPacket({ type: "session.abort" });
    setStreaming(false);
  }, [sendPacket]);

  const clear = useCallback(() => {
    setMessages([]);
    setPhases([]);
    setSelectedId(null);
    setUsage(undefined);
    sendPacket({ type: "session.clear" });
  }, [sendPacket]);

  const refreshSkills = useCallback(() => {
    sendPacket({ type: "skills.refresh" });
  }, [sendPacket]);

  const refreshMcp = useCallback(() => {
    sendPacket({ type: "mcp.refresh" });
  }, [sendPacket]);

  return (
    <main className="app-shell">
      <TopBar
        ready={ready}
        connection={connection}
        mode={mode}
        streaming={streaming}
        skillCount={skills.length}
        mcpToolCount={mcpTools.length}
        onModeChange={setMode}
        onAbort={abort}
        onClear={clear}
      />

      <div className={error ? "error-strip" : "error-strip empty"}>{error}</div>

      <section className="workspace">
        <div className={`pane chat-pane ${mobileTab === "chat" ? "mobile-active" : ""}`}>
          <PaneHeader icon={<ListTree size={16} />} title="Conversation" meta={`${messages.length} messages`} />
          <MessageList messages={messages} streaming={streaming} />
        </div>

        <div className={`pane react-pane ${mobileTab === "react" ? "mobile-active" : ""}`}>
          <PaneHeader icon={<Activity size={16} />} title="ReAct Loop" meta={`${phases.length} events`} />
          <ReActLoop phases={phases} selectedId={selectedPhase?.id} onSelect={setSelectedId} />
        </div>

        <div className={`pane inspector-pane ${mobileTab === "inspect" ? "mobile-active" : ""}`}>
          <PaneHeader icon={<Code2 size={16} />} title="Inspector" meta={ready.model} />
          <Inspector
            ready={ready}
            selectedPhase={selectedPhase}
            messages={messages}
            toolsUsed={toolsUsed}
            latestOutput={latestOutput}
            usage={usage}
            skills={skills}
            selectedSkillName={selectedSkillName}
            mcpTools={mcpTools}
            mcpErrors={mcpErrors}
            onRefreshSkills={refreshSkills}
            onRefreshMcp={refreshMcp}
          />
        </div>
      </section>

      <MobileTabs active={mobileTab} onChange={setMobileTab} />

      {approval ? <ApprovalBar approval={approval} sendPacket={sendPacket} onClose={() => setApproval(null)} /> : null}
      {question ? <QuestionBar question={question} sendPacket={sendPacket} onClose={() => setQuestion(null)} /> : null}

      <Composer
        mode={mode}
        input={input}
        streaming={streaming}
        connected={connection === "connected"}
        skills={skills}
        selectedSkillName={selectedSkillName}
        onInput={setInput}
        onSkillChange={setSelectedSkillName}
        onSubmit={submit}
      />
    </main>
  );
}

function TopBar({
  ready,
  connection,
  mode,
  streaming,
  skillCount,
  mcpToolCount,
  onModeChange,
  onAbort,
  onClear,
}: {
  ready: ReadyState;
  connection: ConnectionState;
  mode: Mode;
  streaming: boolean;
  skillCount: number;
  mcpToolCount: number;
  onModeChange: (mode: Mode) => void;
  onAbort: () => void;
  onClear: () => void;
}) {
  return (
    <header className="topbar">
      <div className="brand-lockup">
        <div className="brand-mark">H</div>
        <div>
          <div className="eyebrow">REACT WORKBENCH</div>
          <h1>{ready.brand}</h1>
        </div>
      </div>
      <div className="top-meta">
        <StatusPill state={connection} />
        <span className="model-pill">{ready.model}</span>
        <span className="model-pill">{skillCount} skills</span>
        <span className="model-pill">{mcpToolCount} MCP tools</span>
        <span className="cwd-pill" title={ready.cwd}>
          {shortenPath(ready.cwd)}
        </span>
      </div>
      <div className="top-actions">
        <button
          className={mode === "live" ? "segmented active" : "segmented"}
          type="button"
          onClick={() => onModeChange("live")}
        >
          <Radio size={15} /> Live
        </button>
        <button
          className={mode === "demo" ? "segmented active" : "segmented"}
          type="button"
          onClick={() => onModeChange("demo")}
        >
          <Play size={15} /> Demo
        </button>
        <button className="icon-button" type="button" onClick={onClear} title="Clear session">
          <ListTree size={16} />
        </button>
        <button className="icon-button danger" type="button" onClick={onAbort} disabled={!streaming} title="Abort run">
          <CircleStop size={16} />
        </button>
      </div>
    </header>
  );
}

function StatusPill({ state }: { state: ConnectionState }) {
  return (
    <span className={`status-pill ${state}`}>
      <span />
      {state}
    </span>
  );
}

function PaneHeader({ icon, title, meta }: { icon: ReactNode; title: string; meta: string }) {
  return (
    <div className="pane-header">
      <div>
        {icon}
        <span>{title}</span>
      </div>
      <small>{meta}</small>
    </div>
  );
}

function MessageList({ messages, streaming }: { messages: NonSystemMessage[]; streaming: boolean }) {
  if (messages.length === 0) {
    return (
      <div className="empty-state">
        <Sparkles size={22} />
        <p>Harnesscode is ready. Start a live run or play the demo stream.</p>
      </div>
    );
  }

  return (
    <div className="message-list">
      {messages.map((message, index) => (
        <MessageItem key={`${message.role}-${index}`} message={message} />
      ))}
      {streaming ? <div className="streaming-line">Streaming ReAct events...</div> : null}
    </div>
  );
}

function MessageItem({ message }: { message: NonSystemMessage }) {
  if (message.role === "user") return <UserMessageView message={message} />;
  if (message.role === "assistant") return <AssistantMessageView message={message} />;
  return <ToolMessageView message={message} />;
}

function UserMessageView({ message }: { message: UserMessage }) {
  return (
    <article className="message-item user-message">
      <div className="message-role">USER</div>
      <p>{message.content.map((content) => (content.type === "text" ? content.text : "[image]")).join("\n")}</p>
    </article>
  );
}

function AssistantMessageView({ message }: { message: AssistantMessage }) {
  return (
    <article className="message-item assistant-message">
      <div className="message-role">ASSISTANT</div>
      {message.content.map((content, index) => {
        if (content.type === "text") return <p key={index}>{content.text}</p>;
        if (content.type === "thinking") return <pre key={index}>{content.thinking}</pre>;
        return <ToolUseView key={content.id || index} content={content} />;
      })}
    </article>
  );
}

function ToolUseView({ content }: { content: ToolUseContent }) {
  return (
    <div className="tool-use">
      <span>{content.name}</span>
      <code>{safeJson(content.input)}</code>
    </div>
  );
}

function ToolMessageView({ message }: { message: ToolMessage }) {
  return (
    <article className="message-item tool-message">
      <div className="message-role">TOOL RESULT</div>
      {message.content.map((content) => (
        <pre key={content.tool_use_id}>{content.content}</pre>
      ))}
    </article>
  );
}

function ReActLoop({
  phases,
  selectedId,
  onSelect,
}: {
  phases: PhaseRecord[];
  selectedId?: string;
  onSelect: (id: string) => void;
}) {
  const latest = phases.at(-1);
  const activePhase = latest?.phase ?? "thought";
  const counts = countPhases(phases);
  const latestLabel = latest?.label ?? "Awaiting a prompt";

  return (
    <div className="react-stage">
      <div className="loop-visual">
        {(["thought", "action", "observe", "final"] as const).map((phase) => {
          const Icon = phaseIcons[phase];
          return (
            <button
              key={phase}
              className={`phase-node ${phase} ${activePhase === phase ? "active" : ""}`}
              type="button"
              onClick={() => {
                const match = [...phases].reverse().find((item) => item.phase === phase);
                if (match) onSelect(match.id);
              }}
            >
              <Icon size={18} />
              <span>{phaseLabels[phase]}</span>
              <strong>{counts[phase]}</strong>
            </button>
          );
        })}
        <div className="loop-core">
          <span>REACT LOOP</span>
          <strong>{latest ? phaseLabels[latest.phase] : "Idle"}</strong>
          <small title={latestLabel}>{latestLabel}</small>
        </div>
      </div>

      <div className="phase-timeline">
        {phases.length === 0 ? (
          <div className="empty-state compact">No ReAct events yet.</div>
        ) : (
          phases.map((phase) => (
            <button
              key={phase.id}
              className={phase.id === selectedId ? "timeline-item active" : "timeline-item"}
              type="button"
              onClick={() => onSelect(phase.id)}
            >
              <span>{phase.at}</span>
              <strong>{phaseLabels[phase.phase]}</strong>
              <small>{phase.toolName ?? phase.label ?? "event"}</small>
            </button>
          ))
        )}
      </div>
    </div>
  );
}

function Inspector({
  ready,
  selectedPhase,
  messages,
  toolsUsed,
  latestOutput,
  usage,
  skills,
  selectedSkillName,
  mcpTools,
  mcpErrors,
  onRefreshSkills,
  onRefreshMcp,
}: {
  ready: ReadyState;
  selectedPhase?: PhaseRecord;
  messages: NonSystemMessage[];
  toolsUsed: ToolUseContent[];
  latestOutput?: string;
  usage?: TokenUsage;
  skills: SkillInfo[];
  selectedSkillName: string;
  mcpTools: McpToolInfo[];
  mcpErrors: McpServerError[];
  onRefreshSkills: () => void;
  onRefreshMcp: () => void;
}) {
  return (
    <div className="inspector">
      <section>
        <div className="layer-title">
          <span>Layer 1</span>
          <strong>Runtime params</strong>
        </div>
        <div className="chips">
          <code>model = {ready.model}</code>
          <code>temperature = 0</code>
          <code>max_tokens = 16384</code>
        </div>
      </section>

      <section>
        <div className="layer-title">
          <span>Layer 2</span>
          <strong>Messages</strong>
          <em>{messages.length} items</em>
        </div>
        <pre>{safeJson(messages.at(-1) ?? { status: "empty" })}</pre>
      </section>

      <section>
        <div className="layer-title">
          <span>Layer 3</span>
          <strong>Tool calls</strong>
          <em>{toolsUsed.length} calls</em>
        </div>
        <pre>{safeJson(toolsUsed.at(-1) ?? { status: "no tool call yet" })}</pre>
      </section>

      <section>
        <div className="layer-title">
          <span>Layer 4</span>
          <strong>Current event</strong>
        </div>
        <pre>{safeJson(selectedPhase ?? { phase: "idle" })}</pre>
      </section>

      <section>
        <div className="layer-title">
          <span>Skills</span>
          <strong>Prompt packs</strong>
          <em>{skills.length} loaded</em>
          <button className="tiny-icon-button" type="button" onClick={onRefreshSkills} title="Refresh skills">
            <RefreshCw size={13} />
          </button>
        </div>
        <CatalogList
          empty="No skills found in this workspace."
          items={skills.map((skill) => ({
            key: skill.path,
            title: skill.name,
            meta: selectedSkillName === skill.name ? "selected" : "available",
            body: skill.description,
          }))}
        />
      </section>

      <section>
        <div className="layer-title">
          <span>MCP</span>
          <strong>External tools</strong>
          <em>{mcpTools.length} tools</em>
          <button className="tiny-icon-button" type="button" onClick={onRefreshMcp} title="Refresh MCP tools">
            <RefreshCw size={13} />
          </button>
        </div>
        <CatalogList
          empty="No MCP tools configured."
          items={mcpTools.map((tool) => ({
            key: tool.toolName,
            title: tool.toolName,
            meta: `${tool.serverName} / ${tool.requiresApproval ? "approval" : "read-only"}`,
            body: tool.description ?? tool.name,
          }))}
        />
        {mcpErrors.length > 0 ? (
          <pre className="warning-pre">{safeJson(mcpErrors.map((error) => redactPathError(error)))}</pre>
        ) : null}
      </section>

      <section className="output-panel">
        <div className="layer-title">
          <span>Output</span>
          <strong>Latest assistant or tool result</strong>
        </div>
        <p>{latestOutput ?? "Awaiting output."}</p>
        <div className="usage-row">
          <span>input {usage?.promptTokens ?? 0}</span>
          <span>completion {usage?.completionTokens ?? 0}</span>
          <span>total {usage?.totalTokens ?? 0}</span>
        </div>
      </section>
    </div>
  );
}

function CatalogList({
  items,
  empty,
}: {
  items: { key: string; title: string; meta: string; body: string }[];
  empty: string;
}) {
  if (items.length === 0) return <div className="catalog-empty">{empty}</div>;
  return (
    <div className="catalog-list">
      {items.map((item) => (
        <div className="catalog-item" key={item.key}>
          <div>
            <strong>{item.title}</strong>
            <small>{item.meta}</small>
          </div>
          <p>{item.body}</p>
        </div>
      ))}
    </div>
  );
}

function ApprovalBar({
  approval,
  sendPacket,
  onClose,
}: {
  approval: ApprovalState;
  sendPacket: (packet: unknown) => void;
  onClose: () => void;
}) {
  const respond = (decision: "deny" | "allow_once" | "allow_always_project") => {
    sendPacket({ type: "approval.respond", requestId: approval.requestId, decision });
    onClose();
  };

  return (
    <div className="approval-bar">
      <ShieldCheck size={20} />
      <div>
        <strong>{approval.toolUse.name}</strong>
        <span>{approval.toolUse.input.description as string | undefined}</span>
      </div>
      <button type="button" onClick={() => respond("allow_once")}>
        Allow once
      </button>
      <button type="button" onClick={() => respond("allow_always_project")}>
        Always
      </button>
      <button className="danger-text" type="button" onClick={() => respond("deny")}>
        Deny
      </button>
    </div>
  );
}

function QuestionBar({
  question,
  sendPacket,
  onClose,
}: {
  question: QuestionState;
  sendPacket: (packet: unknown) => void;
  onClose: () => void;
}) {
  const respond = () => {
    sendPacket({
      type: "question.respond",
      requestId: question.requestId,
      result: buildDefaultAnswer(question.params),
    });
    onClose();
  };

  return (
    <div className="approval-bar question-bar">
      <Sparkles size={20} />
      <div>
        <strong>{question.params.questions[0]?.header ?? "Question"}</strong>
        <span>{question.params.questions[0]?.question ?? "The model needs your choice."}</span>
      </div>
      <button type="button" onClick={respond}>
        Use first option
      </button>
    </div>
  );
}

function Composer({
  mode,
  input,
  streaming,
  connected,
  skills,
  selectedSkillName,
  onInput,
  onSkillChange,
  onSubmit,
}: {
  mode: Mode;
  input: string;
  streaming: boolean;
  connected: boolean;
  skills: SkillInfo[];
  selectedSkillName: string;
  onInput: (value: string) => void;
  onSkillChange: (value: string) => void;
  onSubmit: () => void;
}) {
  const [skillMenuOpen, setSkillMenuOpen] = useState(false);
  const pickerRef = useRef<HTMLDivElement | null>(null);
  const selectedSkillLabel = selectedSkillName || "Auto";

  useEffect(() => {
    if (!skillMenuOpen) return;
    const closeOnOutsidePointer = (event: PointerEvent) => {
      if (!pickerRef.current?.contains(event.target as Node)) {
        setSkillMenuOpen(false);
      }
    };
    document.addEventListener("pointerdown", closeOnOutsidePointer);
    return () => document.removeEventListener("pointerdown", closeOnOutsidePointer);
  }, [skillMenuOpen]);

  const pickSkill = (skillName: string) => {
    onSkillChange(skillName);
    setSkillMenuOpen(false);
  };

  return (
    <footer className="composer">
      <div className="composer-controls">
        <div className="skill-picker" ref={pickerRef}>
          <span className="field-label">Skill</span>
          <button
            className={skillMenuOpen ? "skill-select-button open" : "skill-select-button"}
            type="button"
            aria-haspopup="listbox"
            aria-expanded={skillMenuOpen}
            onClick={() => setSkillMenuOpen((open) => !open)}
            onKeyDown={(event) => {
              if (event.key === "Escape") setSkillMenuOpen(false);
            }}
          >
            <span>{selectedSkillLabel}</span>
            <ChevronDown size={18} />
          </button>
          {skillMenuOpen ? (
            <div className="skill-menu" role="listbox" aria-label="Skill">
              <button
                className={!selectedSkillName ? "skill-option selected" : "skill-option"}
                type="button"
                role="option"
                aria-selected={!selectedSkillName}
                onClick={() => pickSkill("")}
              >
                <span>Auto</span>
                {!selectedSkillName ? <Check size={15} /> : null}
              </button>
              {skills.map((skill) => (
                <button
                  className={selectedSkillName === skill.name ? "skill-option selected" : "skill-option"}
                  type="button"
                  role="option"
                  aria-selected={selectedSkillName === skill.name}
                  key={skill.path}
                  onClick={() => pickSkill(skill.name)}
                  title={skill.name}
                >
                  <span>{skill.name}</span>
                  {selectedSkillName === skill.name ? <Check size={15} /> : null}
                </button>
              ))}
            </div>
          ) : null}
        </div>
      </div>
      <textarea
        value={input}
        onChange={(event) => onInput(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !event.shiftKey) {
            event.preventDefault();
            onSubmit();
          }
        }}
        placeholder={
          mode === "demo" ? "Demo mode plays a prepared ReAct walkthrough." : "Ask Harnesscode to inspect or change code."
        }
      />
      <button type="button" onClick={onSubmit} disabled={!connected || streaming || (mode === "live" && !input.trim())}>
        {mode === "demo" ? <Play size={18} /> : <Send size={18} />}
        {mode === "demo" ? "Play demo" : "Send"}
      </button>
    </footer>
  );
}

function MobileTabs({
  active,
  onChange,
}: {
  active: "chat" | "react" | "inspect";
  onChange: (tab: "chat" | "react" | "inspect") => void;
}) {
  return (
    <nav className="mobile-tabs">
      <button className={active === "chat" ? "active" : ""} type="button" onClick={() => onChange("chat")}>
        Chat
      </button>
      <button className={active === "react" ? "active" : ""} type="button" onClick={() => onChange("react")}>
        ReAct
      </button>
      <button className={active === "inspect" ? "active" : ""} type="button" onClick={() => onChange("inspect")}>
        Inspector
      </button>
    </nav>
  );
}

function collectToolUses(messages: NonSystemMessage[]): ToolUseContent[] {
  return messages.flatMap((message) => {
    if (message.role !== "assistant") return [];
    return message.content.filter((content): content is ToolUseContent => content.type === "tool_use");
  });
}

function findLatestOutput(messages: NonSystemMessage[]): string | undefined {
  for (const message of [...messages].reverse()) {
    if (message.role === "assistant") {
      const text = [...message.content].reverse().find((content) => content.type === "text");
      if (text?.type === "text" && text.text) return text.text;
    }
    if (message.role === "tool") {
      const result = message.content.at(-1)?.content;
      if (result) return result;
    }
  }
  return undefined;
}

function countPhases(phases: PhaseRecord[]): Record<ReActPhase["phase"], number> {
  return phases.reduce(
    (acc, phase) => {
      acc[phase.phase] += 1;
      return acc;
    },
    { thought: 0, action: 0, observe: 0, final: 0 },
  );
}

function mergePhaseRecords(current: PhaseRecord[], next: PhaseRecord): PhaseRecord[] {
  const previous = current.at(-1);
  if (previous && shouldUpdatePhase(previous, next)) {
    return [...current.slice(0, -1), { ...previous, ...next }];
  }
  return [...current, next];
}

function shouldUpdatePhase(previous: PhaseRecord, next: PhaseRecord): boolean {
  if (previous.step !== next.step || previous.phase !== next.phase) return false;
  return next.phase === "thought" || next.phase === "action";
}

function buildDefaultAnswer(params: AskUserQuestionParameters): AskUserQuestionResult {
  return {
    answers: params.questions.map((question, index) => ({
      question_index: index,
      selected_labels: [question.options[0]?.label ?? ""].filter(Boolean),
    })),
  };
}

function safeJson(value: unknown): string {
  return JSON.stringify(value, null, 2);
}

function shortenPath(path: string): string {
  if (!path) return "cwd pending";
  const parts = path.split(/[\\/]/).filter(Boolean);
  if (parts.length <= 3) return path;
  return `${parts.at(-3)} / ${parts.at(-2)} / ${parts.at(-1)}`;
}

function redactPathError(error: McpServerError): McpServerError {
  return {
    serverName: error.serverName,
    file: error.file ? shortenPath(error.file) : undefined,
    message: error.message,
  };
}
