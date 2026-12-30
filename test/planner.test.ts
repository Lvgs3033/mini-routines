import { expect, it } from "vitest";
import { FakeListChatModel } from "@langchain/core/utils/testing";
import { buildPlannerGraph } from "../src/graphs/planner.js";

it("parses a valid plan from the model", async () => {
  const reply = JSON.stringify({
    name: "Digest",
    trigger: { kind: "schedule", schedule: { kind: "daily", time: "09:00", timeZone: "Europe/London" } },
    steps: [{ tool: "gmail_search_messages", description: "find unread mail", args: { query: "is:unread" }, needsApproval: false }],
    question: null,
  });
  const graph = buildPlannerGraph({ model: new FakeListChatModel({ responses: [reply] }) });
  const out = await graph.invoke({ request: "daily 9am digest of unread mail", userTimeZone: "Europe/London" });
  expect(out.plan?.steps[0].tool).toBe("gmail_search_messages");
  expect(out.errors).toEqual([]);
});
