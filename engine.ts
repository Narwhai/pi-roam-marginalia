/** A model as the Pi CLI names it. */
export type Model = { provider: string; id: string };
/** The one the editorial rules were tuned and tested on. */
export const defaultModel: Model = { provider: "openai-codex", id: "gpt-6-luna" };
export const keyOf = ({ provider, id }: Model) => `${provider}/${id}`;

const providers: Record<string, string> = {
  "openai-codex": "OpenAI (Codex)",
  openai: "OpenAI",
  anthropic: "Anthropic",
  google: "Google",
  "github-copilot": "GitHub Copilot",
  opencode: "OpenCode Zen",
  "opencode-go": "OpenCode Go",
  openrouter: "OpenRouter",
  radius: "Radius",
};
/** Where a request with this model goes. */
export const providerName = (provider: string) => providers[provider] ?? provider;
const words: Record<string, string> = { gpt: "GPT", glm: "GLM", deepseek: "DeepSeek" };
/** `gpt-6-luna` as GPT-6 Luna, `claude-opus-4-5` as Claude Opus 4.5. */
export function modelName(id: string) {
  const parts = id.split("/").at(-1)!.split("-").filter(Boolean);
  return parts
    .map((part) => words[part] ?? part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ")
    .replace(/^(GPT|GLM) (?=\d)/, "$1-")
    .replace(/ (\d{1,2}) (\d{1,2})(?= |$)/, " $1.$2");
}

/** What requests used. `unfinished` were stopped or failed before they reported it. */
export type Spent = { calls: number; unfinished: number; input: number; output: number; cost: number };
export const nothingSpent = (): Spent => ({ calls: 0, unfinished: 0, input: 0, output: 0, cost: 0 });
export function addSpent(to: Spent, more: Spent) {
  for (const key of ["calls", "unfinished", "input", "output", "cost"] as const) to[key] += more[key];
  return to;
}
export const activities = { review: "Reviews", reply: "Conversations", check: "Revision checks" } as const;
export type Activity = keyof typeof activities;
export type Use = Spent & Model & { kind: Activity; manuscript: string; at: number; actions: number };
/** Everything used since a moment, one row per model, manuscript and activity; and the latest actions. */
export type Usage = { totals: Use[]; recent: Use[] };

export const money = (cost: number) =>
  cost === 0
    ? "$0"
    : cost < 0.0001
      ? "under $0.0001"
      : `$${cost.toFixed(cost < 0.01 ? 4 : cost < 1 ? 3 : 2)}`;
export const amount = (n: number) =>
  n < 1000 ? String(n) : n < 1e6 ? `${(n / 1000).toFixed(n < 1e4 ? 1 : 0)}K` : `${(n / 1e6).toFixed(1)}M`;
