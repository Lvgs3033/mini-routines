import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import { daily, createTask, search } from "./fakeModel.js";
import { fakeOllama } from "./fakeOllama.js";

const dir = mkdtempSync(join(tmpdir(), "routines-"));
let fake: Awaited<ReturnType<typeof fakeOllama>>;

beforeAll(async () => {
  fake = await fakeOllama(() => daily([search, { ...createTask({ lists_id: "clickup-2" }), needsApproval: true }]));
});
afterAll(() => {
  fake.server.close();
  rmSync(dir, { recursive: true, force: true });
});

/** Runs the real CLI. With `killOn`, SIGKILLs the process as soon as that text is printed. */
function cli(args: string[], killOn?: string): Promise<{ out: string; signal: NodeJS.Signals | null }> {
  const child = spawn(process.execPath, ["--import", "tsx", "src/cli.ts", ...args], {
    env: { ...process.env, MODEL: "ollama:fake", OLLAMA_BASE_URL: fake.url, DATA_DIR: dir },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let out = "";
  const read = (c: Buffer) => {
    out += c;
    if (killOn && out.includes(killOn)) child.kill("SIGKILL");
  };
  child.stdout.on("data", read);
  child.stderr.on("data", read);
  return new Promise((ok) => child.on("close", (_, signal) => ok({ out, signal })));
}
const match = (out: string, re: RegExp) => {
  const m = re.exec(out);
  if (!m) throw new Error(`no ${re} in:\n${out}`);
  return m[1];
};

it("asks, resumes in a new process, survives a kill while waiting, and completes", { timeout: 60_000 }, async () => {
  const asked = await cli(["plan", "daily at 9am create ClickUp tasks from unread mail"]);
  expect(asked.out).toContain("Which ClickUp list");
  const thread = match(asked.out, /npm run answer -- (plan-[\w-]+)/);

  const answered = await cli(["answer", thread, "Operations"]);
  expect(answered.out).toContain("Not saved");
  const routine = match((await cli(["save", thread])).out, /routine id: ([\w-]+)/);

  const started = await cli(["run", routine, "--wait"], "Process is staying alive");
  expect(started.signal).toBe("SIGKILL");
  const runId = match(started.out, /run id: ([\w-]+)/);
  expect((await cli(["runs", routine])).out).toContain("waiting_approval");

  const approved = await cli(["approve", runId]);
  expect(approved.out).toContain("status: completed");
  expect(approved.out).toContain("done: clickup_create_task");
  expect((await cli(["approve", runId])).out).toContain("not waiting for approval");

  const second = match((await cli(["run", routine])).out, /run id: ([\w-]+)/);
  expect((await cli(["reject", second])).out).toContain("status: rejected");
});
