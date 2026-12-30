import { describe, it, expect, vi } from "vitest";
import { ChatOllama } from "@langchain/ollama";
import { ChatGoogleGenerativeAI } from "@langchain/google-genai";
import { getModel } from "../src/llm/model.js";

describe("getModel", () => {
  it("routes ollama: ids to a local model and gemini ids to Google", () => {
    vi.stubEnv("GOOGLE_API_KEY", "test-key"); // the client needs a key to construct; nothing is sent
    const local = getModel("ollama:qwen3");
    expect(local).toBeInstanceOf(ChatOllama);
    expect((local as ChatOllama).model).toBe("qwen3");
    expect(getModel("gemini-3.8-flash")).toBeInstanceOf(ChatGoogleGenerativeAI);
    expect(() => getModel("something-else")).toThrow(/unsupported model/);
  });
});
