import { describe, expect, test } from "bun:test";

import { ApprovalManager } from "@/coding";
import type { ToolUseContent } from "@/foundation";

describe("web approval flow", () => {
  test("blocks a dangerous tool until the browser decision resolves it", async () => {
    const manager = new ApprovalManager();
    const toolUse: ToolUseContent = {
      type: "tool_use",
      id: "approval-1",
      name: "bash",
      input: { description: "Run tests", command: "bun test" },
    };
    let activeToolName: string | undefined;

    manager.subscribe((request) => {
      activeToolName = request?.toolUse.name;
    });

    const pending = manager.askUser(toolUse);
    expect(activeToolName).toBe("bash");

    manager.respond("allow_once");

    await expect(pending).resolves.toBe("allow_once");
  });
});
