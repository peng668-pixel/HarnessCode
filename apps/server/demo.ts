/* eslint-disable no-unused-vars */

import type { ServerPacket } from "../shared/protocol";

const demoUserText = "请你概览这个项目，并解释一次 ReAct 循环会怎样执行。";

export async function runDemoStream(send: (packet: ServerPacket) => void): Promise<void> {
  send({
    type: "message.append",
    message: {
      role: "user",
      content: [{ type: "text", text: demoUserText }],
    },
  });
  await pause(220);

  send({
    type: "react.phase",
    phase: {
      phase: "thought",
      step: 1,
      label: "先理解用户目标，再检查项目入口和已有 Agent 分层。",
    },
  });
  await pause(420);

  send({
    type: "react.phase",
    phase: {
      phase: "action",
      step: 1,
      label: "List source folders",
      toolName: "list_files",
      input: {
        description: "Inspect project structure",
        path: "D:/pycharm/perovskite/code_AI/helixent/src",
        recursive: false,
      },
    },
  });
  send({
    type: "message.append",
    message: {
      role: "assistant",
      content: [
        {
          type: "tool_use",
          id: "demo-tool-1",
          name: "list_files",
          input: {
            description: "Inspect project structure",
            path: "D:/pycharm/perovskite/code_AI/helixent/src",
            recursive: false,
          },
        },
      ],
    },
  });
  await pause(520);

  send({
    type: "react.phase",
    phase: {
      phase: "observe",
      step: 1,
      label: "Tool result",
      result: JSON.stringify({
        ok: true,
        summary: "Found foundation, agent, coding, community, and cli layers.",
      }),
    },
  });
  send({
    type: "message.append",
    message: {
      role: "tool",
      content: [
        {
          type: "tool_result",
          tool_use_id: "demo-tool-1",
          content: JSON.stringify({
            ok: true,
            summary: "Found foundation, agent, coding, community, and cli layers.",
          }),
        },
      ],
    },
  });
  await pause(520);

  send({
    type: "react.phase",
    phase: {
      phase: "thought",
      step: 2,
      label: "观察结果足够，组织最终回答并解释 Thought, Action, Observe 的流转。",
    },
  });
  await pause(420);

  send({
    type: "react.phase",
    phase: {
      phase: "final",
      step: 2,
      label: "Harnesscode 会把模型思考、工具调用和工具结果同步展示在工作台中。",
    },
  });
  send({
    type: "message.append",
    message: {
      role: "assistant",
      content: [
        {
          type: "text",
          text: "这次演示展示了一次典型 ReAct 循环：先 Thought 明确目标，再 Action 调用工具，随后 Observe 读取结果，最后生成回答。真实模式会使用同一套事件协议连接你的 Qwen 模型。",
        },
      ],
      usage: { promptTokens: 128, completionTokens: 72, totalTokens: 200 },
    },
  });
  send({ type: "session.done", usage: { promptTokens: 128, completionTokens: 72, totalTokens: 200 } });
}

function pause(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
