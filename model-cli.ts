import { execFile } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { addSpent, type Model, nothingSpent, type Spent } from "./engine.ts";

/** The provider's own words on why it gave no answer. */
export class ModelError extends Error {}

// Nothing but the request: no tools, sessions, extensions or files of the person's own Pi setup.
const bare = [
  "--offline",
  "--no-tools",
  "--no-extensions",
  "--no-skills",
  "--no-prompt-templates",
  "--no-themes",
  "--no-context-files",
  "--no-mcp",
  "--no-approve",
];
function run(home: string, args: string[], cwd: string, signal: AbortSignal, timeout: number, input = "") {
  const exe = join(home, ".local", "bin", "pi");
  return new Promise<{ output: string; failed: boolean }>((resolve) => {
    const proc = execFile(
      exe,
      args,
      { cwd, signal, maxBuffer: 8 * 1024 * 1024, encoding: "utf8", timeout, killSignal: "SIGKILL" },
      (error, stdout) => resolve({ output: stdout ?? "", failed: !!error }),
    );
    proc.stdin?.on("error", () => {
      /* process exit is handled above */
    });
    proc.stdin?.end(input);
  });
}

/** The models this machine's Pi CLI is signed in for. */
export async function listModels(home: string, signal: AbortSignal): Promise<Model[]> {
  const { output, failed } = await run(home, [...bare, "--list-models"], tmpdir(), signal, 10000);
  if (failed) throw Error("The Pi CLI could not list its models");
  return output
    .split("\n")
    .slice(1)
    .map((line) => line.trim().split(/\s+/))
    .filter((columns) => columns.length > 2)
    .map(([provider, id]) => ({ provider, id }));
}

type Message = {
  role?: string;
  provider?: string;
  model?: string;
  stopReason?: string;
  errorMessage?: string;
  content?: { type: string; text?: string }[];
  usage?: Partial<Record<"input" | "output" | "cacheRead" | "cacheWrite", number>> & {
    cost?: { total?: number };
  };
};
/** What the CLI printed: its one answer or why there is none, and what every attempt used. */
export function readOutput(output: string, { provider, id }: Model) {
  const spent = nothingSpent();
  const answers: Message[] = [];
  let problem = "",
    tool = false;
  for (const line of output.split("\n")) {
    if (!line.trim()) continue;
    let event: { type?: string; message?: Message };
    try {
      event = JSON.parse(line);
    } catch {
      continue; // cut off when the process was stopped
    }
    if (event.type === "tool_execution_start") tool = true;
    if (event.type !== "message_end" || event.message?.role !== "assistant") continue;
    const msg = event.message;
    const { input = 0, output = 0, cacheRead = 0, cacheWrite = 0, cost } = msg.usage ?? {};
    addSpent(spent, {
      calls: 1,
      unfinished: 0,
      input: input + cacheRead + cacheWrite,
      output,
      cost: cost?.total ?? 0,
    });
    // The CLI tries again by itself after a dropped connection: only the attempt that finished is an answer.
    if (msg.stopReason === "error") problem = msg.errorMessage ?? "";
    else answers.push(msg);
  }
  const [msg] = answers;
  const fine =
    !tool &&
    answers.length === 1 &&
    msg.model === id &&
    msg.provider === provider &&
    msg.stopReason === "stop" &&
    !!msg.content?.every((c) => c.type === "thinking" || c.type === "text");
  const answer = fine
    ? msg.content!.flatMap((c) => (c.type === "text" ? [c.text ?? ""] : [])).join("")
    : undefined;
  return { answer: answer || undefined, problem: answers.length ? "" : problem, spent };
}

/** One request to `model`. `spend` hears what it used, also when it gives no answer. */
export async function askModel(
  {
    home,
    model,
    signal,
    spend,
  }: { home: string; model: Model; signal: AbortSignal; spend?: (used: Spent) => void },
  policy: string,
  input: string,
  careful = false,
) {
  signal.throwIfAborted();
  const cwd = await mkdtemp(join(tmpdir(), "marginalia-review-"));
  try {
    // Never interpolate page data into arguments, environment, filenames or logs.
    const args = [
      ...bare,
      "--no-session",
      "--provider",
      model.provider,
      "--model",
      model.id,
      "--thinking",
      careful ? "medium" : "low",
      "--mode",
      "json",
      "--print",
      "--system-prompt",
      policy,
    ];
    const { output } = await run(home, args, cwd, signal, 120000, input);
    const { answer, problem, spent } = readOutput(output, model);
    spend?.(spent.calls ? spent : { ...spent, calls: 1, unfinished: 1 });
    signal.throwIfAborted();
    if (answer === undefined) throw problem ? new ModelError(problem.slice(0, 240)) : Error("No answer");
    return answer;
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
}
