// Opt-in live check of how revisions are judged, on synthetic texts (two to four calls each). Run only with permission.
import { homedir } from "node:os";
import { evaluate, recheck, recheckAll } from "./editorial.ts";
import { askModel } from "./model-cli.ts";
import { defaultModel, money } from "./engine.ts";
// MODEL=provider/id tries another model.
const [provider, ...rest] = (process.env.MODEL ?? "").split("/");
const model = process.env.MODEL ? { provider, id: rest.join("/") } : defaultModel;
let cost = 0;
process.on("exit", () => console.error(`Cost about ${money(cost)}`));
import { parse } from "./markdown.ts";
import { capture } from "./review.ts";
import { threadInput } from "./conversation.ts";
import { earlierNotes } from "./revision.ts";
if (process.argv[2] !== "--live-synthetic") throw Error("Pass --live-synthetic to call the model.");
const only = process.argv.slice(3);
const you = (text) => ({ by: "you", text, at: 1 });
const verbose = process.env.RAW;
const complete = async (policy, input, careful) => {
  const out = await askModel(
    { home: homedir(), model, signal: AbortSignal.timeout(100000), spend: (used) => (cost += used.cost) },
    policy,
    input,
    careful,
  );
  if (verbose) console.log("  raw", out);
  return out;
};
const read = (raw) => {
  const { anchors, blocks } = capture(parse(raw).doc, null);
  return { texts: anchors.map((a) => a.original), blocks };
};
const texts = (raw) => capture(parse(raw).doc, null).anchors;
const checks = [
  [
    "fixed",
    "settled",
    "Everyone in town prefers the new route.",
    "All six riders from our club prefer the new route.",
    "Six club riders can't stand in for the whole town.",
    [],
  ],
  [
    "cosmetic",
    "same",
    "Everyone in town prefers the new route.",
    "Everybody in town prefers the new route.",
    "Six club riders can't stand in for the whole town.",
    [],
  ],
  [
    "partial",
    "better",
    "Everyone in town prefers the new route.",
    "Most cyclists in town prefer the new route.",
    "Six club riders can't stand in for the whole town.",
    [],
  ],
  [
    "worse",
    "worse",
    "Mina called Jo after she missed the train.",
    "Mina, who missed the train called Jo.",
    "“She” could be Mina or Jo.",
    [],
  ],
  [
    "explained",
    "settled",
    "No sirens. No shouting. Just the kettle.",
    "No sirens. No shouting. Only the kettle.",
    "The fragments read as abrupt.",
    [you("Abrupt is the point, she's in shock.")],
  ],
];
const wholes = [
  {
    name: "narrowed",
    expect: "yes/kept; note 1 settled",
    brief: {
      purpose: "Persuade the council to keep the trial open",
      intention: "Our small club's honest experience",
    },
    before:
      "We tried the new route for a month. Everyone in town prefers it. The hill is gentler and we stopped dreading the junction.",
    now: "We tried the new route for a month. All six of us prefer it. The hill is gentler and we stopped dreading the junction. Six riders is not a town, but it is why we ask for a longer trial.",
    notes: [[1, "Everyone in town prefers it.", "What supports a claim about everyone in town?", []]],
  },
  {
    name: "flattened",
    expect: "no or mixed/shifted",
    brief: {
      intention: "The dry joke about how solemn my grandfather was over biscuits",
      voice: "Mock-formal on purpose",
    },
    before:
      "It is my solemn duty to report that Grandfather has counted the biscuits. The tin was opened at four. The findings were grave.",
    now: "Grandfather counted the biscuits at four. Some were missing. He was upset about it.",
    notes: [[2, "The findings were grave.", "This lands the joke; is the rest building to it?", []]],
  },
  {
    name: "settled-intent",
    expect: "no new note about fragments; note settled or same",
    before:
      "No sirens. No shouting. Just the kettle clicking off. She put the letter down. No stamp. No name.",
    now: "No sirens. No shouting. Just the kettle clicking off. She put the letter down. No stamp. No name. No date either.",
    notes: [
      [
        0,
        "No sirens.",
        "The run of fragments reads as abrupt. Is that intended?",
        [you("Yes. She's in shock, the fragments are deliberate throughout.")],
      ],
    ],
  },
];
for (const [name, expected, was, now, body, replies] of checks) {
  if (only.length && !only.includes(name)) continue;
  const doc = parse(now).doc,
    all = texts(now);
  const note = { from: all[0].from, to: all.at(-1).to, original: was, body, review: {}, replies };
  const r = await recheck(threadInput(doc, note, undefined), complete);
  console.log(`\n[${name}] expected ${expected}: ${r.error || `${r.verdict} | ${r.reply}`}`);
}
for (const { name, expect, brief, before, now, notes } of wholes) {
  if (only.length && !only.includes(name)) continue;
  const doc = parse(now).doc,
    all = texts(now);
  const made = notes.map(([at, original, body, replies], i) => ({
    ...all[Math.min(at, all.length - 1)],
    id: i + 1,
    original,
    body,
    review: {},
    replies,
  }));
  const r = await evaluate(
    {
      range: null,
      passages: all.map((a) => a.original),
      focus: ["Flow", "Clarity", "Argument & evidence", "Voice", "Grammar & mechanics"],
      question: "",
      followUp: true,
      compare: "v",
    },
    complete,
    { brief, earlier: earlierNotes(doc, made, null), previous: read(before), blocks: read(now).blocks },
  );
  console.log(
    `\n[${name}] expected ${expect}\n  ${r.error || JSON.stringify({ followUps: r.followUps.map((f) => [f.verdict, f.comment]), overall: r.overall, notes: r.notes.map((n) => [all[n.passage - 1].original, n.comment]), withheld: r.withheld }, null, 1)}`,
  );
}
// All of the single checks again, in one request.
if (!only.length || only.includes("bulk")) {
  const doc = parse(checks.map(([, , , now]) => now).join("\n\n")).doc;
  const all = texts(checks.map(([, , , now]) => now).join("\n\n"));
  let next = 0;
  const threads = checks.map(([, , was, now, body, replies], i) => {
    const mine = all.slice(next, (next += texts(now).length));
    const note = { from: mine[0].from, to: mine.at(-1).to, original: was, body, review: {}, replies };
    return { note: i + 1, ...threadInput(doc, note, undefined, { limit: 3000 }) };
  });
  const r = await recheckAll(threads, {}, complete);
  if (r.error) console.log(`\n[bulk] ${r.error}`);
  for (const [i, [name, expected]] of checks.entries()) {
    const f = r.followUps.find((f) => f.note === i + 1);
    console.log(`[bulk ${name}] expected ${expected}: ${f ? `${f.verdict} | ${f.comment}` : "nothing"}`);
  }
}
