import { Annotation, Command, END, interrupt, START, StateGraph, type BaseCheckpointSaver } from "@langchain/langgraph";
import { createReactAgent } from "@langchain/langgraph/prebuilt";
import type { BaseChatModel } from "@langchain/core/language_models/chat_models";
import { HumanMessage } from "@langchain/core/messages";
import { tool } from "@langchain/core/tools";
import { z } from "zod";
import { executeTool, findTool } from "../tools/registry.js";
import type { Plan } from "./planner.js";

export const OWNER_PREFERENCES = [
  "- Write in British English.",
  "- Keep summaries under 120 words.",
  "- Never email an external domain without approval.",
].join("\n");

export const RunnerState = Annotation.Root({
  routineId: Annotation<string>,
  steps: Annotation<Plan["steps"]>,
  cursor: Annotation<number>({ reducer: (_, b) => b, default: () => 0 }),
  results: Annotation<string[]>({ reducer: (a, b) => a.concat(b), default: () => [] }),
  /** Set when the owner declines a step; the run stops there. */
  rejected: Annotation<boolean>({ reducer: (_, b) => b, default: () => false }),
});

/** What the owner is shown while a run waits. */
export interface ApprovalRequest {
  stepNumber: number;
  tool: string;
  description: string;
  args: Record<string, unknown>;
}

/** Resume command for a waiting run. */
export const decide = (approved: boolean) => new Command({ resume: { approved } });

type State = typeof RunnerState.State;

const loadSkill = tool(async ({ name }) => (name === "owner-preferences" ? OWNER_PREFERENCES : `no skill named ${name}`), {
  name: "load_skill",
  description:
    "Load a skill or the owner's preferences by name (e.g. 'owner-preferences'). Always load the owner's preferences before acting.",
  schema: z.object({ name: z.string() }),
});

/**
 * Builds the runner graph: for each plan step, `gate` (wait for the owner if the step
 * needs approval) then `step` (tool-calling agent).
 *
 *   gate ──► step ──► gate ... ──► END
 *     └──── rejected ──────────► END
 *
 * @param {Object} opts
 * @param {BaseChatModel} opts.model - Chat model with tool calling.
 * @param {BaseCheckpointSaver} [opts.checkpointer] - Required to pause and resume (thread_id = run id).
 * @returns A compiled LangGraph graph; invoke with `{ routineId, steps }`.
 */
export function buildRunnerGraph(opts: { model: BaseChatModel; checkpointer?: BaseCheckpointSaver }) {
  /**
   * Its own node so that resuming repeats nothing: earlier steps are already checkpointed
   * and there is no side effect before `interrupt()`.
   */
  function gate(state: State): Partial<State> {
    const s = state.steps[state.cursor];
    if (!s.needsApproval) return {};
    const request: ApprovalRequest = { stepNumber: state.cursor + 1, tool: s.tool, description: s.description, args: s.args };
    const reply = interrupt<ApprovalRequest, { approved: boolean }>(request);
    return reply?.approved === true ? {} : { rejected: true };
  }

  /**
   * Runs the step at `cursor` with a ReAct agent limited to that step's tool plus load_skill.
   * @param {State} state - Current runner state.
   * @returns {Promise<Partial<State>>} The step's final answer and the advanced cursor.
   * @throws {Error} When the tool is unknown or never succeeds, or the agent hits its recursion limit.
   */
  async function step(state: State): Promise<Partial<State>> {
    const s = state.steps[state.cursor];
    const spec = findTool(s.tool);
    if (!spec) throw new Error(`unknown tool: ${s.tool}`);
    let called = false;
    const integrationTool = tool(
      async (args: Record<string, unknown>) => {
        // Owner preference: no external email without approval, even if the agent decides to add one.
        if (!s.needsApproval && /^(gmail|outlook)_(create|update)_message$/.test(spec.name) && JSON.stringify(args).includes("@"))
          throw new Error("emailing an address needs the owner's approval");
        // For an approved step the arguments the owner saw win over the agent's.
        const result = executeTool(spec.name, s.needsApproval ? { ...args, ...s.args } : args);
        called = true;
        return JSON.stringify(result);
      },
      { name: spec.name, description: spec.description, schema: spec.parameters },
    );
    const agent = createReactAgent({
      llm: opts.model,
      tools: [integrationTool, loadSkill],
            prompt: `You carry out one step of a user's routine. You must call ${spec.name} now; do not ask for confirmation.${s.needsApproval ? " The owner has just approved this step." : ""}\nOwner preferences:\n${OWNER_PREFERENCES}`,
    });
    const earlier = state.results.length ? `\nResults of earlier steps:\n${state.results.join("\n---\n")}` : "";
    const out = await agent.invoke(
      { messages: [new HumanMessage(`Step: ${s.description}\nSuggested args: ${JSON.stringify(s.args)}${earlier}`)] },
      { recursionLimit: 12 },
    );
    // A reply without a successful tool call means nothing happened; don't report success.
    if (!called) throw new Error(`step ${state.cursor + 1}: the agent never ran ${spec.name}`);
    const last = out.messages[out.messages.length - 1];
    return {
      results: [typeof last.content === "string" ? last.content : JSON.stringify(last.content)],
      cursor: state.cursor + 1,
    };
  }

  return new StateGraph(RunnerState)
    .addNode("gate", gate)
    .addNode("step", step)
    .addEdge(START, "gate")
    .addConditionalEdges("gate", (s: State) => (s.rejected ? END : "step"), ["step", END])
    .addConditionalEdges("step", (s: State) => (s.cursor < s.steps.length ? "gate" : END), ["gate", END])
    .compile({ checkpointer: opts.checkpointer });
}
