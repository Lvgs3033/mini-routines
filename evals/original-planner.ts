// The planner exactly as shipped in the starter (only the import path changed). "Before" in the evals.
import { Annotation, END, START, StateGraph, type BaseCheckpointSaver } from "@langchain/langgraph";
import type { BaseChatModel } from "@langchain/core/language_models/chat_models";
import { HumanMessage, SystemMessage } from "@langchain/core/messages";
import { z } from "zod";
import { allTools } from "../src/tools/registry.js";

const ScheduleSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("daily"), time: z.string(), timeZone: z.string() }),
  z.object({ kind: z.literal("weekly"), days: z.array(z.number()), time: z.string(), timeZone: z.string() }),
  z.object({ kind: z.literal("interval"), everyMinutes: z.number(), timeZone: z.string() }),
]);

export const PlanSchema = z.object({
  name: z.string(),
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
  question: z.string().nullish(),
});

export type Plan = z.infer<typeof PlanSchema>;

export const PlannerState = Annotation.Root({
  request: Annotation<string>,
  userTimeZone: Annotation<string>,
  raw: Annotation<string>({ reducer: (_, b) => b, default: () => "" }),
  plan: Annotation<Plan | null>({ reducer: (_, b) => b, default: () => null }),
  errors: Annotation<string[]>({ reducer: (a, b) => a.concat(b), default: () => [] }),
  usage: Annotation<{ input: number; output: number }>({
    reducer: (a, b) => ({ input: a.input + b.input, output: a.output + b.output }),
    default: () => ({ input: 0, output: 0 }),
  }),
});

type State = typeof PlannerState.State;

/**
 * Builds the planner graph: draft -> validate -> (done | draft again).
 * @param {Object} opts
 * @param {BaseChatModel} opts.model - Chat model (real, or a fake in tests).
 * @param {BaseCheckpointSaver} [opts.checkpointer] - Persists graph state per thread when given.
 * @returns A compiled LangGraph graph; invoke with `{ request, userTimeZone }`.
 */
export function buildPlannerGraph(opts: { model: BaseChatModel; checkpointer?: BaseCheckpointSaver }) {
  /**
   * Asks the model for a plan. Records failures as errors so validate can route a retry.
   * @param {State} state - Current planner state.
   * @returns {Promise<Partial<State>>} Raw model text, token usage, or an error.
   */
  async function draft(state: State): Promise<Partial<State>> {
    const system = [
      "You are the planner for a routines product. Turn the user's request into a routine plan.",
      `The user's timezone is ${state.userTimeZone}.`,
      "Available tools (JSON):",
      JSON.stringify(allTools()),
      "Reply with JSON only, shaped like:",
      '{"name": string, "trigger": {"kind": "schedule", "schedule": {"kind": "daily", "time": "HH:MM", "timeZone": string}} | {"kind": "event", "source": string},',
      ' "steps": [{"tool": string, "description": string, "args": object, "needsApproval": boolean}], "question": string | null}',
      'Weekly schedules use "days" (0=Sunday..6=Saturday); interval schedules use "everyMinutes".',
      'If anything is unclear, put your question in "question".',
    ].join("\n");
    try {
      const res = await opts.model.invoke([new SystemMessage(system), new HumanMessage(state.request)]);
      return {
        raw: typeof res.content === "string" ? res.content : JSON.stringify(res.content),
        usage: {
          input: res.usage_metadata?.input_tokens ?? 0,
          output: res.usage_metadata?.output_tokens ?? 0,
        },
      };
    } catch (err) {
      return { raw: "", errors: [`plan failed: ${(err as Error).message}`] };
    }
  }

  /**
   * Parses and schema-checks the raw model output.
   * @param {State} state - Current planner state.
   * @returns {Partial<State>} The parsed plan, or an error.
   */
  function validate(state: State): Partial<State> {
    try {
      return { plan: PlanSchema.parse(JSON.parse(state.raw)) };
    } catch (err) {
            console.log("REASON:", state.errors.at(-1) ?? (err as Error).message.slice(0, 150), "| REPLY:", state.raw.slice(0, 80));
      return { plan: null, errors: [`invalid plan: ${(err as Error).message.slice(0, 300)}`] };
    }
  }

  return new StateGraph(PlannerState)
    .addNode("draft", draft)
    .addNode("validate", validate)
    .addEdge(START, "draft")
    .addEdge("draft", "validate")
    .addConditionalEdges("validate", (s: State) => (s.plan ? END : "draft"))
    .compile({ checkpointer: opts.checkpointer });
}
