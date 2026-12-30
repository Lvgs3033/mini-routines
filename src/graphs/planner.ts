import {
  Annotation, Command, END, interrupt, START, StateGraph, type BaseCheckpointSaver,
} from "@langchain/langgraph";
import type { BaseChatModel } from "@langchain/core/language_models/chat_models";
import { HumanMessage, SystemMessage } from "@langchain/core/messages";
import { z } from "zod";
import { nextRun } from "../schedule/nextRun.js";
import { catalogue, checkStep } from "../tools/catalogue.js";
import { findTool } from "../tools/registry.js";
import { repair } from "./repair.js";
import { applyAnswer, applyPolicy, type Question } from "./policy.js";

export const MAX_ATTEMPTS = 3;
export const MAX_QUESTION_ROUNDS = 3;

const ScheduleSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("daily"), time: z.string(), timeZone: z.string() }),
  z.object({ kind: z.literal("weekly"), days: z.array(z.number().int().min(0).max(6)).min(1), time: z.string(), timeZone: z.string() }),
  z.object({ kind: z.literal("interval"), everyMinutes: z.number().int().positive(), timeZone: z.string() }),
]);

export const PlanSchema = z.object({
  name: z.string().min(1),
  trigger: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("schedule"), schedule: ScheduleSchema }),
    z.object({ kind: z.literal("event"), source: z.string() }),
  ]),
  steps: z
    .array(
      z.object({
        tool: z.string(),
        description: z.string(),
        args: z.record(z.string(), z.unknown()),
        needsApproval: z.boolean().default(false),
      }),
    )
    .min(1),
  /** Values the planner filled in itself; shown to the user before saving. */
  assumptions: z.array(z.string()).optional(),
});

export type Plan = z.infer<typeof PlanSchema>;

/** The two non-plan replies the model may give. */
const AskSchema = z.object({ status: z.literal("ask"), questions: z.array(z.string().min(1)).min(1).max(3) });
const UnsupportedSchema = z.object({ status: z.literal("unsupported"), reason: z.string().min(1) });

export type FailureCode = "timeout" | "model_unavailable" | "invalid_output" | "unsupported" | "too_many_questions";
export interface Failure {
  code: FailureCode;
  /** Safe to show the user: what failed and what they can do (SPEC §7). */
  message: string;
}

const MESSAGES: Record<Exclude<FailureCode, "unsupported">, string> = {
  timeout: "The planner took too long to respond. Please try again in a minute.",
  model_unavailable: "The planning service is unavailable. Check that it is set up and running, then try again.",
  invalid_output: "I couldn't turn that into a valid routine. Try rephrasing it, naming the apps and when it should run.",
  too_many_questions: "I still don't have enough detail. Please describe the whole routine again in one message.",
};
const fail = (code: Exclude<FailureCode, "unsupported">): Failure => ({ code, message: MESSAGES[code] });

const replace = <T>(initial: () => T) => Annotation<T>({ reducer: (_, b) => b, default: initial });

export const PlannerState = Annotation.Root({
  request: Annotation<string>,
  userTimeZone: Annotation<string>,
  /** Questions answered so far, newest last. */
  answers: Annotation<{ question: string; answer: string }[]>({ reducer: (a, b) => a.concat(b), default: () => [] }),
  rounds: replace<number>(() => 0),
  /** Model calls since the start or the last answer; bounds the retry edge. */
  attempts: replace<number>(() => 0),
  raw: replace<string>(() => ""),
  /** Why the last attempt was rejected; fed back to the model on retry. */
  feedback: replace<string[]>(() => []),
  plan: replace<Plan | null>(() => null),
  questions: replace<Question[]>(() => []),
  failure: replace<Failure | null>(() => null),
  /** Internal log of every rejected attempt. Never shown to users. */
  errors: Annotation<string[]>({ reducer: (a, b) => a.concat(b), default: () => [] }),
  usage: Annotation<{ input: number; output: number; cacheRead: number; cacheWrite: number; calls: number }>({
    reducer: (a, b) => ({
      input: a.input + b.input,
      output: a.output + b.output,
      cacheRead: a.cacheRead + b.cacheRead,
      cacheWrite: a.cacheWrite + b.cacheWrite,
      calls: a.calls + b.calls,
    }),
    default: () => ({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0, calls: 0 }),
  }),
});

type State = typeof PlannerState.State;

export const SYSTEM_RULES = `You are the planner for a routines product. Turn the user's request into a routine plan.

Reply with ONE JSON object and nothing else, in exactly one of these three shapes.

1. A plan:
{"status":"plan","name":string,"trigger":TRIGGER,"steps":[{"tool":string,"description":string,"args":object,"needsApproval":boolean}],"assumptions":[string]}
TRIGGER is {"kind":"schedule","schedule":SCHEDULE} or {"kind":"event","source":"<integration>_search_<things>"}.
SCHEDULE is {"kind":"daily","time":"HH:MM","timeZone":IANA}
  or {"kind":"weekly","days":[0=Sunday..6=Saturday],"time":"HH:MM","timeZone":IANA}
  or {"kind":"interval","everyMinutes":integer,"timeZone":IANA}
2. Questions, only when a wrong guess would matter:
{"status":"ask","questions":[string]}
3. Impossible with the tools listed (for example SMS, WhatsApp, LinkedIn):
{"status":"unsupported","reason":"one plain sentence naming what is missing"}

Ask or assume:
- No time of day for a daily or weekly routine: assume "09:00" and say so in assumptions. Never ask.
- "Weekly" with no day: assume Monday and say so. "Every weekday" is weekly with days [1,2,3,4,5].
- "Email me" or "send me": use gmail_create_message with fields {"to":"me"} and say so.
- Reading or searching with no folder or label: search everything.
- Ask when you would create something and the user did not say which list, project, channel or database.
- Ask how often when a routine should repeat but no frequency is given.
- Ask which app when two connected apps could both be meant (e.g. "candidates": bullhorn or greenhouse).
- Never invent an id. Never substitute a different app for one the user asked for.

Rules:
- Use only tools from the catalogue. Write one step per action. There is no tool for summarising or filtering:
  the agent running a step can read earlier results, so put that instruction in the step's description.
- needsApproval is true for deleting, archiving, importing, messaging anyone other than the owner,
  and whenever the user asks to check first.
- Timezone: a zone or city named in the request wins; otherwise use the user's timezone.`;

/**
 * Builds the planner graph:
 *
 *   draft ──► validate ──► END
 *    ▲  │        │ ├─────► ask (interrupt) ──► draft
 *    │  └────────┤ └─────► fail ──► END
 *    └── retry ──┘
 *
 * @param {Object} opts
 * @param {BaseChatModel} opts.model - Chat model (real, or a fake in tests).
 * @param {BaseCheckpointSaver} [opts.checkpointer] - Required to pause for questions and resume.
 * @param {number} [opts.timeoutMs=30000] - Limit for one model call.
 * @returns A compiled graph; invoke with `{ request, userTimeZone }`. The result has `plan`,
 *   or `failure`, or is interrupted with `{ questions }` (resume with `resumeWith`).
 */
export function buildPlannerGraph(opts: { model: BaseChatModel; checkpointer?: BaseCheckpointSaver; timeoutMs?: number }) {
  const timeoutMs = opts.timeoutMs ?? 30_000;

  /** One model call. Records why it failed; the edge decides whether to retry. */
  async function draft(state: State): Promise<Partial<State>> {
    const stable = `${SYSTEM_RULES}\n\nTool catalogue:\n${catalogue()}`;
    // The unchanging part goes first, so providers that cache prompt prefixes can reuse it.
    const system = new SystemMessage(stable);
    const user = [`User's timezone: ${state.userTimeZone}`, `Request: ${state.request}`];
    if (state.answers.length) {
      user.push("The user has answered these questions. Do not ask them again:");
      user.push(...state.answers.map((a) => `Q: ${a.question}\nA: ${a.answer}`));
    }
    if (state.feedback.length) {
      user.push("Your previous reply was rejected:", ...state.feedback, `Previous reply: ${state.raw.slice(0, 2000)}`);
      user.push("Send a corrected JSON object.");
    }

    const attempts = state.attempts + 1;
    const signal = AbortSignal.timeout(timeoutMs);
    try {
      // The race covers clients that are slow to honour the abort signal.
      const res = await Promise.race([
        opts.model.invoke([system, new HumanMessage(user.join("\n"))], { signal }),
        new Promise<never>((_, reject) => signal.addEventListener("abort", () => reject(signal.reason))),
      ]);
      const u = res.usage_metadata;
      return {
        attempts,
        raw: typeof res.content === "string" ? res.content : res.content.map((b) => ("text" in b ? b.text : "")).join(""),
        failure: null,
        usage: {
          input: u?.input_tokens ?? 0,
          output: u?.output_tokens ?? 0,
          cacheRead: u?.input_token_details?.cache_read ?? 0,
          cacheWrite: u?.input_token_details?.cache_creation ?? 0,
          calls: 1,
        },
      };
    } catch (err) {
      const e = err as Error & { status?: number; status_code?: number };
      const status = e.status ?? e.status_code;
      const timedOut = signal.aborted || /timed? ?out|abort/i.test(`${e.name} ${e.message}`);
      // Bad key, bad request or unknown model: retrying cannot help.
      const fatal = status !== undefined && status >= 400 && status < 500 && status !== 408 && status !== 429;
      const failure = fail(timedOut ? "timeout" : "model_unavailable");
      return {
        attempts: fatal ? MAX_ATTEMPTS : attempts,
        raw: "",
        feedback: [],
        failure,
        errors: [`${failure.code}: ${e.message.slice(0, 300)}`],
        usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, calls: 1 },
      };
    }
  }

  /** Parses the reply and checks it in code: schema, tools, ids, timezone, then ask/assume policy. */
  function validate(state: State): Partial<State> {
    const reject = (problems: string[]): Partial<State> => ({
      plan: null,
      questions: [],
      feedback: problems,
      failure: fail("invalid_output"),
      errors: problems.map((p) => `invalid plan: ${p}`),
    });

    let data: unknown;
    try {
      data = extractJson(state.raw);
    } catch {
      return reject(["the reply was not a JSON object"]);
    }
    const status = (data as { status?: string } | null)?.status;

    if (status === "unsupported") {
      const parsed = UnsupportedSchema.safeParse(data);
      if (!parsed.success) return reject(['"unsupported" needs a "reason"']);
      const message = `I can't build that yet: ${parsed.data.reason.slice(0, 250)} You could change the request to use a connected app.`;
      return { feedback: [], failure: { code: "unsupported", message } };
    }
    if (status === "ask") {
      const parsed = AskSchema.safeParse(data);
      if (!parsed.success) return reject(['"ask" needs 1-3 question strings in "questions"']);
      const questions = parsed.data.questions.filter((q) => !/\b(what|which) time\b/i.test(q));
      if (!questions.length) return reject(['do not ask for a time of day; assume "09:00" and note it in assumptions']);
      return { feedback: [], failure: null, questions: questions.map((question) => ({ question })) };
    }

    const parsed = PlanSchema.safeParse(repair(data, state.userTimeZone));
    if (!parsed.success) return reject(parsed.error.issues.slice(0, 5).map((i) => `${i.path.join(".")}: ${i.message}`));
    const plan = parsed.data;
    const problems = plan.steps.flatMap((s) => checkStep(s.tool, s.args));
    if (plan.trigger.kind === "event") {
      const source = findTool(plan.trigger.source);
      if (!source || !source.name.startsWith(`${source.integration}_search_`))
        problems.push(`trigger.source "${plan.trigger.source}" must be a real <integration>_search_<things> tool`);
    } else {
      try {
        nextRun(plan.trigger.schedule, new Date());
        new Intl.DateTimeFormat("en-GB", { timeZone: plan.trigger.schedule.timeZone });
      } catch (err) {
        problems.push(`trigger.schedule: ${(err as Error).message}`);
      }
    }
    if (problems.length) return reject(problems);

    const result = applyPolicy(plan, state.request, state.answers);
    return { feedback: [], failure: null, plan: result.questions.length ? null : result.plan, questions: result.questions };
  }

  /**
   * Pauses for the user. On resume only this node runs again, so it must stay free of
   * side effects and model calls before `interrupt()`.
   */
  function ask(state: State): Partial<State> {
    const reply = interrupt<{ questions: Question[] }, string[]>({ questions: state.questions });
    return {
      answers: state.questions.map((q, i) => applyAnswer(q, reply[i] ?? reply[reply.length - 1] ?? "")),
      rounds: state.rounds + 1,
      attempts: 0,
      questions: [],
    };
  }

  function giveUp(state: State): Partial<State> {
    return { plan: null, questions: [], failure: state.failure ?? fail("too_many_questions") };
  }

  const retryOr = (s: State) => (s.attempts < MAX_ATTEMPTS ? "draft" : "fail");

  return new StateGraph(PlannerState)
    .addNode("draft", draft)
    .addNode("validate", validate)
    .addNode("ask", ask)
    .addNode("fail", giveUp)
    .addEdge(START, "draft")
    .addConditionalEdges("draft", (s: State) => (s.failure ? retryOr(s) : "validate"), ["draft", "validate", "fail"])
    .addConditionalEdges(
      "validate",
      (s: State) => {
        if (s.feedback.length) return retryOr(s);
        if (s.questions.length) return s.rounds < MAX_QUESTION_ROUNDS ? "ask" : "fail";
        return END; // a plan, or "unsupported"
      },
      ["draft", "ask", "fail", END],
    )
    .addEdge("ask", "draft")
    .addEdge("fail", END)
    .compile({ checkpointer: opts.checkpointer });
}

/** Resume command for a paused planner: one answer per question, in order. */
export const resumeWith = (answers: string[]) => new Command({ resume: answers });

/** Takes the outermost JSON object; small models like to add code fences or <think> blocks. */
function extractJson(raw: string): unknown {
  const text = raw.replace(/<think>[\s\S]*?<\/think>/g, "");
  return JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1));
}
