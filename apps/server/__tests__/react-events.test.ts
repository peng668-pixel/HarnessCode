import { describe, expect, test } from "bun:test";

import type { AgentEvent } from "@/agent";

import { ReActEventMapper, type ServerPacket } from "../../shared/protocol";
import { runDemoStream } from "../demo";

describe("ReActEventMapper", () => {
  test("maps progress, tool calls, and tool results to ReAct phases", () => {
    const mapper = new ReActEventMapper();
    const events: AgentEvent[] = [
      {
        type: "progress",
        subtype: "thinking",
        message: {
          role: "assistant",
          streaming: true,
          content: [{ type: "text", text: "Inspecting project structure" }],
        },
      },
      {
        type: "message",
        message: {
          role: "assistant",
          content: [
            {
              type: "tool_use",
              id: "tool-1",
              name: "list_files",
              input: { description: "List source files", path: "/tmp/project" },
            },
          ],
        },
      },
      {
        type: "message",
        message: {
          role: "tool",
          content: [{ type: "tool_result", tool_use_id: "tool-1", content: "{\"ok\":true}" }],
        },
      },
      {
        type: "message",
        message: {
          role: "assistant",
          content: [{ type: "text", text: "Done" }],
        },
      },
    ];

    const phases = events.flatMap((event) => mapper.map(event));

    expect(phases.map((phase) => phase.phase)).toEqual(["thought", "action", "observe", "final"]);
    expect(phases[1]).toMatchObject({ phase: "action", step: 1, toolName: "list_files" });
    expect(phases[2]).toMatchObject({ phase: "observe", step: 1 });
    expect(phases[3]).toMatchObject({ phase: "final", step: 2 });
  });
});

describe("runDemoStream", () => {
  test("emits a complete demo walkthrough without model configuration", async () => {
    const packets: ServerPacket[] = [];

    await runDemoStream((packet) => packets.push(packet));

    expect(packets.some((packet) => packet.type === "message.append")).toBe(true);
    expect(
      packets
        .filter((packet): packet is Extract<ServerPacket, { type: "react.phase" }> => packet.type === "react.phase")
        .map((packet) => packet.phase.phase),
    ).toEqual(["thought", "action", "observe", "thought", "final"]);
    expect(packets.at(-1)).toMatchObject({ type: "session.done" });
  });
});
