import type { BaseChatModel } from "@langchain/core/language_models/chat_models";
import type { BaseMessage } from "@langchain/core/messages";
import { AIMessage } from "@langchain/core/messages";

/** A scripted planner model: each call takes the next reply. An Error is thrown, "hang" never returns. */
export function scripted(...replies: (string | object | Error)[]) {
  const prompts: string[] = [];
  const model = {
    async invoke(messages: BaseMessage[]) {
      prompts.push(String(messages.at(-1)!.content));
      const next = replies[Math.min(prompts.length, replies.length) - 1];
      if (next === "hang") await new Promise(() => {});
      if (next instanceof Error) throw next;
      return new AIMessage(typeof next === "string" ? next : JSON.stringify(next));
    },
  } as unknown as BaseChatModel;
  return { model, prompts };
}

export const daily = (steps: object[], time = "09:00") => ({
  status: "plan",
  name: "Routine",
  trigger: { kind: "schedule", schedule: { kind: "daily", time, timeZone: "Europe/London" } },
  steps,
});
export const search = { tool: "gmail_search_messages", description: "find mail", args: { query: "is:unread" } };
export const createTask = (args: object) => ({ tool: "clickup_create_task", description: "create tasks", args: { query: "urgent", ...args } });
