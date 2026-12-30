import { createServer, type Server } from "node:http";

/**
 * Stand-in for Ollama's /api/chat so the real CLI can be driven offline. As the planner it
 * returns `plan`; as a step agent it calls the step's tool once, then says it is done.
 */
export function fakeOllama(plan: () => object): Promise<{ server: Server; url: string }> {
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      const { messages, tools } = JSON.parse(body) as {
        messages: { role: string }[];
        tools?: { function: { name: string } }[];
      };
      const target = tools?.map((t) => t.function.name).find((n) => n !== "load_skill");
      const message = !target
        ? { role: "assistant", content: JSON.stringify(plan()) }
        : messages.some((m) => m.role === "tool")
          ? { role: "assistant", content: `done: ${target}` }
          : { role: "assistant", content: "", tool_calls: [{ function: { name: target, arguments: { query: "x" } } }] };
      res.setHeader("content-type", "application/x-ndjson");
      res.end(JSON.stringify({ model: "fake", created_at: new Date().toISOString(), message, done: true, done_reason: "stop" }) + "\n");
    });
  });
  return new Promise((ok) =>
    server.listen(0, "127.0.0.1", () => ok({ server, url: `http://127.0.0.1:${(server.address() as { port: number }).port}` })),
  );
}
