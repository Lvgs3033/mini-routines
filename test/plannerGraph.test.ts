import { describe, expect, it } from "vitest";
import { MemorySaver } from "@langchain/langgraph";
import { buildPlannerGraph, resumeWith } from "../src/graphs/planner.js";
import { daily, createTask, scripted, search } from "./fakeModel.js";

const config = () => ({ configurable: { thread_id: Math.random().toString() } });
const input = (request: string) => ({ request, userTimeZone: "Europe/London" });
const run = async (request: string, ...replies: Parameters<typeof scripted>) => {
  const fake = scripted(...replies);
  const out = await buildPlannerGraph({ model: fake.model, timeoutMs: 50 }).invoke(input(request));
  return { ...out, prompts: fake.prompts };
};

describe("failure paths", () => {
  it("retries invalid JSON, then succeeds", async () => {
    const out = await run("daily 9am unread mail", "not json", daily([search]));
    expect(out.plan).not.toBeNull();
    expect(out.prompts[1]).toContain("not a JSON object");
  });

  it.each([
    ["invalid JSON", "nope", "invalid_output"],
    ["a tool that does not exist", daily([{ tool: "sms_send", description: "x", args: {} }]), "invalid_output"],
    ["a timeout", "hang", "timeout"],
    ["a server error", Object.assign(new Error("boom\n    at secret.ts:1"), { status: 500 }), "model_unavailable"],
  ])("stops after 3 attempts on %s, with a safe message", async (_, reply, code) => {
    const out = await run("daily 9am unread mail", reply as string);
    expect(out.prompts).toHaveLength(3);
    expect(out.plan).toBeNull();
    expect(out.failure?.code).toBe(code);
    expect(out.failure?.message).not.toMatch(/boom|secret|sms_send|Error/);
  });

  it("does not retry a bad API key", async () => {
    const out = await run("daily 9am unread mail", Object.assign(new Error("401"), { status: 401 }));
    expect(out.prompts).toHaveLength(1);
  });

  it("rejects invented ids and unknown arguments", async () => {
    const bad = daily([{ tool: "gmail_delete_message", description: "d", args: { query: "x", labels_id: "900123" } }]);
    const out = await run("daily 9am delete spam", bad);
    expect(out.errors.join()).toMatch(/not a real id/);
  });

  it("repairs small-model slips, and asks instead of guessing a destination", async () => {
    const step = { tool: "clickup_create_task", description: "make tasks", args: { lists_id: "my-list", title: "t" } };
    const fake = scripted(daily([step]));
    const graph = buildPlannerGraph({ model: fake.model, checkpointer: new MemorySaver() });
    const out = (await graph.invoke(input("daily 9am create tasks from urgent mail"), config())) as any;
    expect(out.__interrupt__[0].value.questions[0].question).toContain("ClickUp list");
    expect(fake.prompts).toHaveLength(1);
  });

  it("reports an unsupported request without retrying", async () => {
    const out = await run("text me daily", { status: "unsupported", reason: "There is no SMS app." });
    expect(out.failure?.code).toBe("unsupported");
    expect(out.prompts).toHaveLength(1);
  });
});

describe("ask or assume", () => {
  it("assumes 09:00 when no time is given, even if the model picked another", async () => {
    const out = await run("send me a daily summary of unread mail", daily([search], "18:00"));
    expect(out.plan?.trigger).toMatchObject({ schedule: { time: "09:00" } });
    expect(out.plan?.assumptions?.[0]).toContain("09:00");
  });

  it("asks for a list the model guessed, and resumes from the checkpoint", async () => {
    const fake = scripted(daily([createTask({ lists_id: "clickup-1" })]), daily([createTask({ lists_id: "clickup-2" })]));
    const graph = buildPlannerGraph({ model: fake.model, checkpointer: new MemorySaver() });
    const cfg = config();
    const paused = (await graph.invoke(input("every day at 9am create ClickUp tasks from urgent emails"), cfg)) as any;
    expect(paused.__interrupt__[0].value.questions[0].question).toBe("Which ClickUp list should I use?");
    expect(fake.prompts).toHaveLength(1);

    const done = await graph.invoke(resumeWith(["2"]) as never, cfg);
    expect(done.plan?.steps[0].args.lists_id).toBe("clickup-2");
    expect(fake.prompts).toHaveLength(2); // the first draft was not repeated
    expect(fake.prompts[1]).toContain('Operations (use lists_id="clickup-2")');
  });

  it("does not ask when the user named the list", async () => {
    const out = await run("daily at 9am create tasks in the Operations list", daily([createTask({ lists_id: "Operations" })]));
    expect(out.plan?.steps[0].args.lists_id).toBe("clickup-2");
  });

  it("gives up after 3 rounds of questions", async () => {
    const graph = buildPlannerGraph({ model: scripted({ status: "ask", questions: ["Which app?"] }).model, checkpointer: new MemorySaver() });
    const cfg = config();
    let out = (await graph.invoke(input("do the thing"), cfg)) as any;
    for (let i = 0; i < 3; i++) out = await graph.invoke(resumeWith(["dunno"]) as never, cfg);
    expect(out.failure.code).toBe("too_many_questions");
  });

  it("forces approval on deletes", async () => {
    const out = await run("daily 9am delete spam", daily([{ tool: "gmail_delete_message", description: "d", args: { query: "spam" } }]));
    expect(out.plan?.steps[0].needsApproval).toBe(true);
  });
});

describe("stated times and frequencies are not overwritten or re-asked", () => {
  it.each(["at six pm", "at nine", "at 17h00", "at half past eight", "at 6pm", "at 8 o'clock"])("keeps %s", async (when) => {
    const out = await run(`every day ${when} find unread mail`, daily([search], "18:00"));
    expect(out.plan?.trigger).toMatchObject({ schedule: { time: "18:00" } });
  });

  it("accepts a spelled-out interval", async () => {
    const plan = { ...daily([search]), trigger: { kind: "schedule", schedule: { kind: "interval", everyMinutes: 360, timeZone: "Europe/London" } } };
    expect((await run("check unread mail every six hours", plan)).plan).not.toBeNull();
  });
});

it("does not treat a passing word as a chosen destination", async () => {
  const plan = daily([{ tool: "jira_create_issue", description: "d", args: { query: "x", projects_id: "jira-2" } }]);
  const fake = scripted(plan);
  const graph = buildPlannerGraph({ model: fake.model, checkpointer: new MemorySaver() });
  const out = (await graph.invoke(input("daily at 9am raise Jira issues for support tickets"), config())) as any;
  expect(out.__interrupt__[0].value.questions[0].question).toContain("Jira project");
});
