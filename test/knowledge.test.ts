import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { compactIfNeeded } from "../src/context/compact.js";
import { buildSystemPrompt, loadMemory, MEMORY_FILE } from "../src/context/instructions.js";
import { FakeModelClient, reply, text, toolUse } from "../src/model/fake.js";
import type { ToolUseBlock } from "../src/model/types.js";
import { addUserMessage, createSession } from "../src/session/session.js";
import { defaultTools } from "../src/tools/index.js";
import { ToolRegistry } from "../src/tools/registry.js";
import { toolContext } from "./helpers.js";

const root = realpathSync(mkdtempSync(join(tmpdir(), "garuda-knowledge-")));
afterAll(() => rmSync(root, { recursive: true, force: true }));
writeFileSync(join(root, "a.js"), "one\ntwo\nthree\n");

const registry = new ToolRegistry(defaultTools());
let id = 0;
const call = (context: ReturnType<typeof toolContext>, name: string, input: unknown) => {
  const block: ToolUseBlock = { type: "tool_use", id: `k${id++}`, name, input };
  return registry.execute(block, context);
};

describe("read deduplication", () => {
  it("does not send the same lines of an unchanged file twice", async () => {
    const context = toolContext(root);
    expect((await call(context, "read_file", { path: "a.js" })).content).toContain("     2\ttwo");
    const again = await call(context, "read_file", { path: "a.js" });
    expect(again.content).toMatch(/unchanged since your last read_file/);
    // Other lines are a new read.
    expect((await call(context, "read_file", { path: "a.js", offset: 2 })).content).toContain(
      "     2\ttwo",
    );
  });

  it("sends the file again after it changes", async () => {
    const context = toolContext(root);
    await call(context, "read_file", { path: "a.js" });
    writeFileSync(join(root, "a.js"), "one\nTWO\nthree\n");
    expect((await call(context, "read_file", { path: "a.js" })).content).toContain("     2\tTWO");
  });

  it("sends the file again after compaction, because old outputs may be gone", async () => {
    const session = createSession(root, "s");
    const context = toolContext(root, { files: session.files });
    await call(context, "read_file", { path: "a.js" });
    addUserMessage(session, "task");
    for (let i = 0; i < 5; i++) {
      session.messages.push({
        role: "assistant",
        content: [toolUse("glob", { pattern: "*" }, `g${i}`)],
      });
      session.messages.push({
        role: "user",
        content: [
          { type: "tool_result", toolUseId: `g${i}`, content: "x".repeat(3_000), isError: false },
        ],
      });
    }
    session.contextTokens = 9_000;
    await compactIfNeeded(
      session,
      new FakeModelClient([reply([text("s")])]),
      { contextWindow: 10_000 },
      new AbortController().signal,
    );
    expect((await call(context, "read_file", { path: "a.js" })).content).toContain("     1\tone");
  });
});

describe("project memory", () => {
  it("remember adds one line per fact, with no duplicates and no secrets", async () => {
    const context = toolContext(root);
    const first = await call(context, "remember", { fact: "Tests run with: node --test" });
    expect(first.content).toMatch(/Saved to \.garuda\/memory\.md/);
    const dup = await call(context, "remember", { fact: "tests run with:   node --test" });
    expect(dup.content).toMatch(/already has this fact/);
    await call(context, "remember", {
      fact: "Deploy key is sk-ant-api03-AAAAAAAAAAAAAAAAAAAAAAAA",
    });

    const file = readFileSync(join(root, MEMORY_FILE), "utf8");
    expect(file).toContain("# Garuda project memory");
    expect(file.match(/^- /gm)).toHaveLength(2);
    expect(file).not.toContain("sk-ant");
  });

  it("a fact that changes replaces the old line; the question shows both (the 'I moved' case)", async () => {
    const dir = join(root, "moved");
    mkdirSync(dir, { recursive: true });
    const context = toolContext(dir);
    await call(context, "remember", { fact: "Tests run with: npm test" });
    await call(context, "remember", { fact: "Layout: code in src/" });
    await call(context, "remember", { fact: "Layout: tests in test/" });
    // The same subject of two words or more: the old line goes.
    const r = await call(context, "remember", { fact: "Tests run with: pnpm test" });
    expect(r.content).toContain("It replaces 1 older line(s): - Tests run with: npm test");
    let file = readFileSync(join(dir, MEMORY_FILE), "utf8");
    expect(file).toContain("- Tests run with: pnpm test");
    expect(file).not.toContain("npm test\n- ");
    expect(file).not.toMatch(/^- Tests run with: npm test$/m);
    // A one-word subject ("Layout:") can head several true facts: both stay.
    expect(file.match(/^- Layout:/gm)).toHaveLength(2);
    // The model names a line that the new fact makes wrong.
    await call(context, "remember", {
      fact: "Layout: code in lib/",
      replaces: ["- Layout: code in src/"],
    });
    file = readFileSync(join(dir, MEMORY_FILE), "utf8");
    expect(file).not.toContain("code in src/");
    expect(file).toContain("- Layout: tests in test/");
    expect(file).toContain("- Layout: code in lib/");

    // The approval question shows the line that goes, then the new one.
    const previews: string[] = [];
    const { AutoApprover } = await import("../src/permissions/autoApprover.js");
    const { PermissionEngine } = await import("../src/permissions/engine.js");
    const approver = new AutoApprover((req) => {
      previews.push(req.preview);
      return "deny";
    });
    const asking = toolContext(dir, { permissions: new PermissionEngine({ root: dir, approver }) });
    await call(asking, "remember", { fact: "Tests run with: bun test" });
    expect(previews).toEqual(["- - Tests run with: pnpm test\n+ - Tests run with: bun test"]);
    // Denied: nothing changed.
    expect(readFileSync(join(dir, MEMORY_FILE), "utf8")).toContain("- Tests run with: pnpm test");
  });

  it("asks for approval, and shows the fact", async () => {
    const approvals: string[] = [];
    const { AutoApprover } = await import("../src/permissions/autoApprover.js");
    const { PermissionEngine } = await import("../src/permissions/engine.js");
    const approver = new AutoApprover((r) => {
      approvals.push(r.preview);
      return "deny";
    });
    const context = toolContext(root, { permissions: new PermissionEngine({ root, approver }) });
    const r = await call(context, "remember", { fact: "Layout: code in src/" });
    expect(r.isError).toBe(true);
    expect(approvals).toEqual(["+ - Layout: code in src/"]);
  });

  it("loads into the system prompt of the next session, after GARUDA.md", async () => {
    const memory = await loadMemory(root);
    expect(memory).toContain("- Tests run with: node --test");
    const prompt = buildSystemPrompt(root, "Use pnpm.", memory);
    expect(prompt.indexOf("# Project instructions")).toBeLessThan(
      prompt.indexOf("# Project memory"),
    );
    expect(prompt).toContain("They can be out of date");
    expect(await loadMemory(join(root, "missing"))).toBeUndefined();
  });

  it("refuses to write through a symbolic link that leaves the root (review)", async () => {
    const { symlinkSync, existsSync } = await import("node:fs");
    // .garuda/memory.md -> a file outside the project.
    const dir = join(root, "linked");
    mkdirSync(join(dir, ".garuda"), { recursive: true });
    const outside = join(root, "outside-rc");
    writeFileSync(outside, "# existing\n");
    symlinkSync(outside, join(dir, MEMORY_FILE));
    const r = await call(toolContext(dir), "remember", { fact: "Tests run with: node --test" });
    expect(r.isError).toBe(true);
    expect(readFileSync(outside, "utf8")).toBe("# existing\n");

    // .garuda itself a link to a directory outside the project.
    const dir2 = join(root, "linked2");
    mkdirSync(dir2, { recursive: true });
    const outDir = join(root, "outside-dir");
    mkdirSync(outDir, { recursive: true });
    symlinkSync(outDir, join(dir2, ".garuda"));
    const r2 = await call(toolContext(dir2), "remember", { fact: "Layout: code in src/" });
    expect(r2.isError).toBe(true);
    expect(existsSync(join(outDir, "memory.md"))).toBe(false);
  });

  it("refuses to grow past the size limit", async () => {
    const dir = join(root, "full");
    mkdirSync(join(dir, ".garuda"), { recursive: true });
    writeFileSync(join(dir, MEMORY_FILE), `${"- x\n".repeat(2_000)}`);
    const r = await call(toolContext(dir), "remember", { fact: "One more fact" });
    expect(r.content).toMatch(/memory is full/);
  });
});
