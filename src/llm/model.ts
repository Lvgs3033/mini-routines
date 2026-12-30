import "dotenv/config";
import { ChatGoogleGenerativeAI } from "@langchain/google-genai";
import { ChatOllama } from "@langchain/ollama";
import type { BaseChatModel } from "@langchain/core/language_models/chat_models";

export const DEFAULT_MODEL = "ollama:qwen2.5:7b";

/**
 * Builds the chat model used by the planner and runner.
 * An `ollama:<name>` id runs a local Ollama model, free and with no key. A `gemini-...` id
 * calls Google Gemini and needs GOOGLE_API_KEY.
 * OLLAMA_BASE_URL and OLLAMA_NUM_CTX override the local server and context size.
 * No automatic retries (retry policy is the caller's job).
 * @param {string} [model] - Model id; defaults to $MODEL, then ollama:qwen3.
 * @returns {BaseChatModel} A LangChain chat model with tool calling.
 * @throws {Error} When the id is neither kind, or a Gemini id is used without a key.
 */
export function getModel(model = process.env.MODEL ?? DEFAULT_MODEL, opts: { json?: boolean } = {}): BaseChatModel {
  if (model.startsWith("ollama:")) {
    // Ollama's default context window is small and truncates silently, so set it explicitly.
    // The planner applies its own time limit (longer for local models).
    return new ChatOllama({
      model: model.slice("ollama:".length),
      baseUrl: process.env.OLLAMA_BASE_URL,
      numCtx: Number(process.env.OLLAMA_NUM_CTX ?? 16384),
      temperature: 0,
      // "thinking" models are very slow on ordinary PCs; the planner also forces JSON output.
      think: false,
      format: opts.json ? "json" : undefined,
      maxRetries: 0,
    });
  }
  if (model.startsWith("gemini-")) return new ChatGoogleGenerativeAI({ model, maxRetries: 0 });
  throw new Error(`unsupported model "${model}": use ollama:<name> or gemini-<name>`);
}
