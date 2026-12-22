import { execFile } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Never interpolate page data into arguments, environment, filenames or logs.
const provider = "openai-codex",
  model = "gpt-6-luna";
export function extractAnswer(output: string): string {
  let answer: string | undefined;
  for (const line of output.split("\n")) {
    if (!line.trim()) continue;
    const event = JSON.parse(line);
    if (event.type === "tool_execution_start") throw Error("Unexpected tool");
    if (event.type !== "message_end" || event.message?.role !== "assistant") continue;
    const msg = event.message;
    // The CLI tries again by itself after a dropped connection: only the attempt that finished is an answer.
    if (msg.stopReason === "error") continue;
    if (
      answer !== undefined ||
      msg.model !== model ||
      msg.provider !== provider ||
      msg.stopReason !== "stop" ||
      !Array.isArray(msg.content) ||
      msg.content.some((c: { type: string }) => !["thinking", "text"].includes(c.type))
    )
      throw Error("Unexpected response");
    answer = msg.content
      .filter((c: { type: string }) => c.type === "text")
      .map((c: { text: string }) => c.text)
      .join("");
  }
  if (!answer) throw Error("No answer");
  return answer;
}
export async function luna(
  home: string,
  signal: AbortSignal,
  policy: string,
  input: string,
  careful = false,
) {
  signal.throwIfAborted();
  const exe = join(home, ".local", "bin", "pi");
  const cwd = await mkdtemp(join(tmpdir(), "marginalia-review-"));
  try {
    const args = [
      "--offline",
      "--no-tools",
      "--no-extensions",
      "--no-skills",
      "--no-prompt-templates",
      "--no-themes",
      "--no-context-files",
      "--no-mcp",
      "--no-approve",
      "--no-session",
      "--provider",
      provider,
      "--model",
      model,
      "--thinking",
      careful ? "medium" : "low",
      "--mode",
      "json",
      "--print",
      "--system-prompt",
      policy,
    ];
    const output = await new Promise<string>((resolve, reject) => {
      signal.throwIfAborted();
      const proc = execFile(
        exe,
        args,
        { cwd, signal, maxBuffer: 8 * 1024 * 1024, encoding: "utf8", timeout: 70000, killSignal: "SIGKILL" },
        (error, stdout) => (error ? reject(Error("Model unavailable")) : resolve(stdout)),
      );
      proc.stdin?.on("error", () => {
        /* process exit is handled above */
      });
      proc.stdin?.end(input);
    });
    signal.throwIfAborted();
    return extractAnswer(output);
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
}
