import type { BaseChatModel } from "@langchain/core/language_models/chat_models";
import { HumanMessage, SystemMessage } from "@langchain/core/messages";

/** The only LLM-graded criterion: does the plan do what was asked? Everything else is code. */
const PROMPT = `You grade one routine plan against the user's request, on one criterion only: FAITHFUL.
FAITHFUL means the steps, their descriptions and arguments would carry out everything the user asked for,
with nothing important missing and no extra action that changes data or messages people.
Ignore schedule, timezone and id correctness; other checks cover those.
Reply with JSON only: {"reason": string, "faithful": boolean}`;

export async function judge(model: BaseChatModel, request: string, plan: unknown): Promise<boolean | null> {
  const res = await model.invoke([new SystemMessage(PROMPT), new HumanMessage(`Request: ${request}\nPlan: ${JSON.stringify(plan)}`)]);
  const text = typeof res.content === "string" ? res.content : res.content.map((b) => ("text" in b ? b.text : "")).join("");
  const clean = text.replace(/<think>[\s\S]*?<\/think>/g, "");
  try {
    const verdict = JSON.parse(clean.slice(clean.indexOf("{"), clean.lastIndexOf("}") + 1)).faithful;
    return typeof verdict === "boolean" ? verdict : null;
  } catch {
    return null;
  }
}
