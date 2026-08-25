import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, test } from "bun:test";

import { createCodingAgent } from "@/coding";
import { Model, type AssistantMessage, type ModelProvider } from "@/foundation";

let tempDir: string | undefined;

afterEach(async () => {
  if (tempDir) {
    await rm(tempDir, { recursive: true, force: true });
    tempDir = undefined;
  }
});

describe("Harnesscode brand", () => {
  test("uses Harnesscode in the coding agent prompt", async () => {
    tempDir = await mkdtemp(join(tmpdir(), "harnesscode-brand-"));
    const model = new Model("test-model", new StaticProvider());
    const agent = await createCodingAgent({ model, cwd: tempDir });

    expect(agent.prompt).toContain('<agent name="Harnesscode"');
    expect(agent.prompt).not.toContain('<agent name="Helixent"');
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
