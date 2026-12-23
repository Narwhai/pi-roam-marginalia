// Opt-in live check of what the whole piece as background changes, on a synthetic text. Run only with permission.
import { homedir } from "node:os";
import { evaluate, recheck, respond } from "./editorial.ts";
import { defaultModel, money } from "./engine.ts";
import { parse } from "./markdown.ts";
import { askModel } from "./model-cli.ts";
import { backgroundOf, capture, focusAreas } from "./review.ts";
import { threadInput } from "./conversation.ts";
if (process.argv[2] !== "--live-synthetic") throw Error("Pass --live-synthetic to call the model.");
let cost = 0;
const complete = (policy, input, careful) =>
  askModel(
    {
      home: homedir(),
      model: defaultModel,
      signal: AbortSignal.timeout(100000),
      spend: (u) => (cost += u.cost),
    },
    policy,
    input,
    careful,
  );
const filler = (topic) =>
  `The ${topic} took most of a week to sort out. We had help from two neighbours, and we argued about it more than it deserved. In the end the answer was simple and we felt a little foolish.`;
const text = (evidence) => `# Moving the market

Most stallholders prefer the new square. That is why we should stay.

## The first week

${filler("lighting")}

${filler("parking")}

## The survey

${evidence ? "In May we asked all 48 stallholders. Forty-one said they would rather stay in the new square, five wanted to go back, and two had no view." : "In May we talked about doing a survey. Nobody had time to write the questions."}

## Water

${filler("drainage")} The taps was cold in winter.
`;
const quote = "Most stallholders prefer the new square.";
const setup = (raw, words) => {
  const doc = parse(raw).doc;
  return { doc, at: capture(doc, null).anchors.find((a) => a.original === words) };
};
const count = (results) =>
  Object.entries(results.reduce((n, r) => ({ ...n, [r]: (n[r] ?? 0) + 1 }), {}))
    .map(([k, n]) => `${k} ${n}`)
    .join(", ");
const times = (n, work) => Promise.all(Array.from({ length: n }, work));

for (const [name, evidence, whole] of [
  ["evidence elsewhere, whole piece", true, true],
  ["evidence elsewhere, nearby only", true, false],
  ["no evidence anywhere, whole piece", false, true],
]) {
  const { doc, at } = setup(text(evidence), quote);
  const note = { ...at, body: "What supports a claim about most stallholders?", review: {}, replies: [] };
  const all = await times(5, () =>
    recheck(threadInput(doc, note, undefined, { whole, checking: true }), complete),
  );
  console.log(`[check again: ${name}] ${count(all.map((r) => r.verdict || r.error))}\n  ${all[0].reply}`);
}
{
  const { doc, at } = setup(text(true), quote);
  const replies = [{ by: "you", text: "Haven't I backed this up already?", at: 1 }];
  const note = { ...at, body: "What supports a claim about most stallholders?", review: {}, replies };
  for (const whole of [true, false]) {
    const r = await respond(threadInput(doc, note, undefined, { whole }), complete);
    console.log(`[question, ${whole ? "whole piece" : "nearby only"}] ${r.reply || r.error}`);
  }
}
{
  // The only slip, "The taps was", is outside the selection.
  const { doc, at } = setup(text(true), quote);
  const range = { from: at.from, to: at.to + " That is why we should stay.".length };
  const { anchors, blocks } = capture(doc, range);
  for (const whole of [true, false]) {
    const all = await times(5, () =>
      evaluate(
        {
          range,
          passages: anchors.map((a) => a.original),
          focus: [...focusAreas],
          question: "",
          followUp: false,
          compare: null,
        },
        complete,
        {
          title: "Moving the market",
          blocks,
          earlier: { kept: [], omitted: 0 },
          background: whole ? backgroundOf(doc, [range]) : undefined,
        },
      ),
    );
    const notes = all.flatMap((r) => r.notes.map((n) => n.comment));
    const asks = notes.filter((n) => /support|evidence|basis|survey|how do/i.test(n)).length;
    console.log(
      `[selection, ${whole ? "whole piece" : "nearby only"}] ${notes.length} notes in 5 reviews, ${asks} about evidence, ${notes.filter((n) => /taps/i.test(n)).length} about the taps, ${all.filter((r) => r.error).length} errors`,
    );
    for (const n of notes.slice(0, 3)) console.log(`  ${n}`);
  }
}
console.log(`Cost about ${money(cost)}`);
