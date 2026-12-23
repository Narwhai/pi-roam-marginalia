import assert from "node:assert/strict";
import { parse } from "./markdown.ts";
import { evaluate, parseFindings } from "./editorial.ts";
import { capture, focusAreas } from "./review.ts";
import { readOutput } from "./model-cli.ts";
import { addSpent, modelName, money, nothingSpent } from "./engine.ts";
import { GardState } from "wordgard/state";
import * as schema from "wordgard/schema";
const raw = `---
secret: PRIVATE
---
# Title

- A **bold** [link](https://example.org/PRIVATE) 🪶. This repeats.
- This repeats.

> Another sentence
across lines.

Inline \`PRIVATE\`.

\`\`\`
PRIVATE
\`\`\`

[[PRIVATE]]`;
const config = [
  schema.blockDoc(),
  schema.paragraph(),
  schema.heading(),
  schema.strong(),
  schema.emphasis(),
  schema.strikethrough(),
  schema.code(),
  schema.codeBlock(),
  schema.codeBlockLanguage(),
  schema.lineBreak(),
  schema.blockquote(),
  schema.bulletList(),
  schema.orderedList(),
  schema.link(),
];
const doc = GardState.create({ config, doc: parse(raw).doc }).doc;
const { anchors, skipped, blocks } = capture(doc.toJSON(), null);
assert.equal(skipped, 3);
const passages = anchors.map((a) => a.original);
assert.deepEqual(passages, [
  "Title",
  "A bold link 🪶.",
  "This repeats.",
  "This repeats.",
  "Another sentence\nacross lines.",
]);
for (const anchor of anchors) assert.equal(doc.textContent(anchor), anchor.original);
assert.notEqual(anchors[2].from, anchors[3].from);
assert.deepEqual(capture(parse(raw).doc, null).anchors, anchors);
const { from, to } = anchors[3];
assert.deepEqual(capture(doc.toJSON(), { from, to: to - 1 }).anchors, [
  { from, to: to - 1, original: "This repeats" },
]);
assert.throws(() => capture(parse("a".repeat(24001)).doc, null));
// What the reviewer is told of the structure: every block in order, and only the kind of what is left out.
{
  const { outlineOf } = await import("./review.ts");
  const { titleOf } = await import("./revision.ts");
  assert.deepEqual(outlineOf({ texts: passages, blocks }, true), [
    { block: "heading", level: 1, passages: [{ id: 1, text: "Title" }] },
    {
      block: "list item",
      passages: [
        { id: 2, text: "A bold link 🪶." },
        { id: 3, text: "This repeats." },
      ],
    },
    { block: "list item", passages: [{ id: 4, text: "This repeats." }] },
    { block: "quote", passages: [{ id: 5, text: "Another sentence\nacross lines." }] },
    { omitted: "paragraph with inline code" },
    { omitted: "code block" },
    { omitted: "text with wiki links" },
  ]);
  const kinds = (raw) =>
    capture(parse("Prose.\n\n" + raw).doc, null)
      .blocks.slice(1)
      .map((b) => b.omitted ?? b.kind);
  for (const [raw, kind] of [
    ["![[PRIVATE.png]]", "image or embed"],
    ["![PRIVATE](a.png)", "image or embed"],
    ["> [!note] PRIVATE", "callout"],
    ["| PRIVATE | b |\n| - | - |\n| c | d |", "table"],
    ["- [ ] PRIVATE", "task list"],
    ["$$\nPRIVATE\n$$", "formula"],
    ["---", "divider"],
    ["```js\nPRIVATE\n```", "code block"],
    ["Two. Sentences.", "paragraph"],
  ])
    assert.deepEqual(kinds(raw), [kind], raw);
  // Of the frontmatter only the title is ever used.
  for (const [raw, title] of [
    ['---\nsecret: PRIVATE\ntitle: "A: post"\n---\nText', "A: post"],
    ["+++\ntitle = 'Toml'\n+++\nText", "Toml"],
    ["---\r\ntitle: Windows \r\n---\r\nText", "Windows"],
    ["---\ntitle: >\n  folded\n---\nText", "file"],
    ["---\nsubtitle: No\n---\nText", "file"],
    ["title: Not front\n\nText", "file"],
    ["Text\n\n---\ntitle: No\n---\n", "file"],
  ])
    assert.equal(titleOf(raw, "file"), title, raw);
}
console.log("Wordgard offsets, nested blocks, scope, limits, omission of private metadata and code OK");
const request = { range: null, passages, focus: [...focusAreas], question: "" };
const notes = [
  { passage: 1, comment: "First note" },
  { passage: 2, comment: "Second note" },
];
for (const output of [
  "null",
  "{}",
  "not json",
  '[{"passage":1,"comment":"A","replace":"B"}]',
  JSON.stringify([...notes, ...notes]),
  '[{"passage":1,"comment":" "}]',
  '[{"passage":3,"comment":"test"}]',
])
  assert.equal(parseFindings(output, 2), null);
const simulate = (...scripts) =>
  evaluate(
    request,
    async (_policy, text) => {
      assert(!text.includes("PRIVATE"));
      assert(scripts.length);
      return scripts.shift();
    },
    { title: "Title here", blocks, earlier: { kept: [], omitted: 0 } },
  );
const nothing = { notes: [], followUps: [], overall: null, withheld: 0, error: "", version: "", cost: 0 };
assert.deepEqual(await simulate("[]"), nothing);
assert.deepEqual(await simulate(JSON.stringify(notes), '["Second"]'), {
  ...nothing,
  notes: [notes[0]],
  withheld: 1,
});
assert.equal((await simulate(JSON.stringify(notes), "[]")).notes.length, 2);
for (const invalid of ["[true]", "[1]", "foo", '["not there"]', '[""]', "{}"])
  assert((await simulate(JSON.stringify(notes), invalid)).error);
const extractAnswer = (output) => {
  const { answer } = readOutput(output, { provider: "openai-codex", id: "gpt-6-luna" });
  if (answer === undefined) throw Error("No answer");
  return answer;
};
const event = {
  type: "message_end",
  message: {
    role: "assistant",
    provider: "openai-codex",
    model: "gpt-6-luna",
    stopReason: "stop",
    content: [
      { type: "thinking", thinking: "not for display" },
      { type: "text", text: "[]" },
    ],
  },
};
assert.equal(extractAnswer(JSON.stringify(event)), "[]");
for (const e of [
  { model: "wrong" },
  { provider: "unexpected" },
  { stopReason: "length" },
  { content: [{ type: "toolCall" }] },
])
  assert.throws(() => extractAnswer(JSON.stringify({ ...event, message: { ...event.message, ...e } })));
const failed = { type: "message_end", message: { ...event.message, stopReason: "error", content: [] } };
assert.equal(extractAnswer([failed, event].map((e) => JSON.stringify(e)).join("\n")), "[]");
assert.throws(() => extractAnswer(JSON.stringify(failed)));
assert.throws(() => extractAnswer([event, event].map((e) => JSON.stringify(e)).join("\n")));
// A checker that lists a whole comment is asked once more, then believed.
const whole = JSON.stringify([notes[0].comment]);
assert.equal((await simulate(JSON.stringify(notes), whole, "[]")).notes.length, 2);
assert.deepEqual((await simulate(JSON.stringify(notes), whole, whole)).notes, [notes[1]]);
console.log(
  "Schema, independent approval, malformed checker, no issues, provider pinning and tool refusal OK",
);

// Conversations: private notes and code never leave; the thread, brief and nearby prose do.
{
  const { textAt, threadInput, cleanBrief, unanswered } = await import("./conversation.ts");
  const { respond, parseReply } = await import("./editorial.ts");
  const json = doc.toJSON();
  for (const a of anchors) assert.equal(textAt(json, a), a.original);
  const across = { from: anchors[1].from, to: anchors[3].to };
  assert.equal(textAt(json, across), doc.textContent(across));
  const at = anchors[3];
  const note = {
    ...at,
    body: "Why twice?",
    review: {},
    replies: ["PRIVATE aside", { by: "you", text: "On purpose.", at: 1 }, "PRIVATE again"],
  };
  const brief = cleanBrief({ audience: " Sailors ", voice: " ", other: "PRIVATE" });
  assert.deepEqual(brief, { audience: "Sailors" });
  assert.equal(cleanBrief({ voice: "" }), undefined);
  const thread = threadInput(json, note, brief);
  assert(!JSON.stringify(thread).includes("PRIVATE"));
  assert.deepEqual(thread.input.conversation, [{ from: "writer", text: "On purpose." }]);
  assert.deepEqual(thread.input.before, ["Title", "A bold link 🪶.", "This repeats."]);
  assert.deepEqual(thread.input.after, ["Another sentence\nacross lines."]);
  const placed = threadInput(json, note, brief, { title: "My piece" }).input;
  assert.deepEqual([placed.title, placed.section, placed.passageIsHeading], ["My piece", "Title", undefined]);
  const heading = threadInput(json, { ...note, ...anchors[0] }, brief).input;
  assert.deepEqual([heading.section, heading.passageIsHeading], [undefined, true]);
  assert.equal(unanswered(note.replies), "On purpose.");
  assert.equal(unanswered([...note.replies, { by: "editor", text: "Fine.", at: 2 }]), undefined);
  assert.equal(threadInput(json, { ...note, original: "Old" }, undefined).input.passageWhenNoted, "Old");
  assert.equal(threadInput(json, { ...note, detached: true }, undefined).input.passageWasDeleted, true);
  assert.equal(
    threadInput(parse("Long prose. ".repeat(3000)).doc, { ...note, from: 1, to: 5 }, undefined).about,
    "Long",
  );
  const long = Array.from({ length: 12 }, (_, i) => ({
    by: "you",
    text: String(i % 10).repeat(1500),
    at: i,
  }));
  const cut = threadInput(json, { ...note, replies: long }, undefined).input;
  assert(cut.earlierMessagesOmitted && cut.conversation.length === 8);
  assert.equal(cut.conversation.at(-1).text[0], "1");
  const talk = (...scripts) =>
    respond(thread, async () => (scripts.length > 1 ? scripts.shift() : scripts[0]));
  assert.equal((await talk('{"reply":"Then it works."}', "[]")).reply, "Then it works.");
  for (const checks of ['["SECRET"]', '["not in it"]', '[""]', "true", "nope", "[true]", '{"a":1}']) {
    const result = await talk('{"reply":"SECRET"}', checks);
    assert(result.error && !JSON.stringify(result).includes("SECRET"));
  }
  // The writer's own words may be repeated; one new word in them may not.
  assert.equal((await talk("“On purpose” reads well.", '["On purpose"]')).error, "");
  assert((await talk("Try “On good purpose”.", '["On good purpose"]')).error);
  assert((await talk("Try “purposes”.", '["purposes"]')).error);
  for (const bad of [
    "{}",
    "[]",
    '{"reply":" "}',
    '{"reply":"a","edit":"b"}',
    JSON.stringify({ reply: "x".repeat(1201) }),
  ])
    assert.equal(parseReply(bad), null);
  assert.equal((await talk("Plain answer.", "[]")).reply, "Plain answer.");
  assert.equal((await talk("Plain answer.", '["Plain answer"]')).reply, "");
  for (const bad of ["", " ", '{"reply":', "```json\n{}\n```", "x".repeat(1201)])
    assert.equal(parseReply(bad), null);
  console.log("Conversation context, private notes, limits, veto and malformed answers OK");
}

// Revisions: what a re-review reads, how verdicts are taken, and what is never sent.
{
  const { earlierNotes, followable, lastSeen, docOf, textOf } = await import("./revision.ts");
  const { parseReassessment, recheck } = await import("./editorial.ts");
  const { threadInput } = await import("./conversation.ts");
  const doc = parse("The new claim is narrow.\n\nSecond line.\n\nThird line.").doc;
  const [first, second, third] = capture(doc, null).anchors;
  const ed = (text, about) => ({ by: "editor", text, at: 1, about });
  const you = (text) => ({ by: "you", text, at: 1 });
  const notes = [
    {
      ...first,
      id: 1,
      original: "The old claim is wide.",
      body: "Too wide?",
      review: {},
      replies: ["PRIVATE", you("Local only.")],
    },
    { ...second, id: 2, body: "PRIVATE own note", replies: ["PRIVATE"] },
    { ...second, id: 3, body: "Mine, asked", replies: [you("Is it flat?"), ed("Yes.", second.original)] },
    { ...third, id: 4, body: "Settled long ago", review: {}, replies: [], closed: true },
    {
      from: 1,
      to: 1,
      id: 5,
      original: "Gone text.",
      body: "Unclear",
      review: {},
      replies: [],
      detached: true,
    },
  ];
  const earlier = earlierNotes(doc, notes, null);
  assert.deepEqual(earlier.kept.map((n) => n.id).sort(), [1, 3, 4, 5]);
  assert(!JSON.stringify(earlier).includes("PRIVATE"));
  assert.deepEqual(
    followable(earlier)
      .map((n) => n.id)
      .sort(),
    [1, 3, 5],
  );
  const wire = (id) => earlier.kept.find((n) => n.id === id).wire;
  assert.deepEqual(wire(1), {
    id: 1,
    status: "open",
    passageWhenNoted: "The old claim is wide.",
    passageNow: "The new claim is narrow.",
    note: { from: "editor", text: "Too wide?" },
    conversation: [{ from: "writer", text: "Local only." }],
  });
  assert(wire(3).passageUnchanged && wire(5).passageWasDeleted);
  assert.deepEqual(
    earlierNotes(doc, notes, second).kept.map((n) => n.id),
    [3],
  );
  const many = Array.from({ length: 60 }, (_, i) => ({
    ...third,
    id: i + 1,
    body: "x".repeat(300),
    review: {},
    replies: [],
    closed: i > 4,
  }));
  const cut = earlierNotes(doc, many, null);
  assert(cut.omitted > 0 && followable(cut).length === 5, "Open notes are kept before resolved ones");
  const { standing } = await import("./revision.ts");
  const settled = {
    replies: [{ ...ed("Good.", "Now."), verdict: "settled" }, you("Sure?"), ed("Yes.", "Now.")],
  };
  assert.equal(standing(settled, "Now."), "settled");
  assert.equal(standing(settled, "Later."), undefined);
  assert.equal(standing({ ...settled, detached: true }, ""), undefined);
  assert.equal(lastSeen(notes[0]), "The old claim is wide.");
  assert.equal(lastSeen({ original: "a", replies: [ed("x", "b"), you("y")] }), "b");
  assert.equal(textOf(docOf(JSON.stringify({ raw: "One.\n\nTwo." }))), "One.\nTwo.");

  const answer = (notes, overall = null) => JSON.stringify({ notes, overall });
  const whole = { improved: "mixed", intention: "kept", text: "Clearer." };
  assert(parseReassessment(answer([{ id: 1, verdict: "settled", comment: "Fine." }], whole), [1], true));
  for (const [bad, compared] of [
    [answer([{ id: 9, verdict: "settled", comment: "x" }]), false],
    [answer([{ id: 1, verdict: "great", comment: "x" }]), false],
    [answer([{ id: 1, verdict: "same", comment: " " }]), false],
    [
      answer([
        { id: 1, verdict: "same", comment: "x" },
        { id: 1, verdict: "same", comment: "x" },
      ]),
      false,
    ],
    [answer([]), true],
    [answer([], { ...whole, improved: "toString" }), true],
    ["[]", false],
  ])
    assert.equal(parseReassessment(bad, [1], compared), null);

  const request = {
    range: null,
    passages: [first, second, third].map((a) => a.original),
    focus: ["Flow"],
    question: "",
    followUp: true,
    compare: "v",
  };
  const context = {
    title: "On claims",
    blocks: capture(doc, null).blocks,
    earlier,
    previous: { texts: ["The old claim is wide."], blocks: [{ kind: "paragraph", from: 0, to: 1 }] },
  };
  const sent = [];
  const run = (reply) =>
    evaluate(
      request,
      async (_policy, text) => {
        const input = JSON.parse(text);
        sent.push(input);
        return reply(input);
      },
      context,
    );
  const result = await run((input) =>
    input.comments
      ? "[true]"
      : input.proposed
        ? JSON.stringify(input.manuscript ? [] : ["SUPPLIED LINE"])
        : input.openNotes
          ? answer(
              [
                { id: 1, verdict: "settled", comment: "The old claim is wide no longer." },
                { id: 3, verdict: "better", comment: "Try SUPPLIED LINE." },
              ],
              whole,
            )
          : JSON.stringify([{ passage: 2, comment: "Abrupt." }]),
  );
  assert.deepEqual(result.followUps, [
    { note: 1, verdict: "settled", comment: "The old claim is wide no longer.", about: first.original },
  ]);
  assert.deepEqual([result.notes.length, result.withheld, result.overall], [1, 1, whole]);
  assert.equal(sent.length, 4);
  assert(
    sent.some((i) => i.manuscript && i.earlierNotes.length === 4),
    "New issues know the earlier notes",
  );
  assert(!JSON.stringify(sent).includes("PRIVATE"));
  // One unreadable reading shows nothing at all.
  assert((await run((input) => (input.openNotes ? "nope" : "[]"))).error);
  // No focus: only the follow-up runs. Nothing chosen: refused.
  const calls = [];
  await evaluate(
    { ...request, focus: [] },
    async (_p, t) => {
      calls.push(t);
      return calls.length === 1 ? answer([], whole) : "[]";
    },
    context,
  );
  assert.equal(calls.length, 2);
  assert(
    (await evaluate({ ...request, focus: [], followUp: false }, async () => "[]", { blocks: [], earlier }))
      .error,
  );

  const thread = threadInput(doc, notes[0], undefined);
  const judge = (...scripts) =>
    recheck(thread, async () => (scripts.length > 1 ? scripts.shift() : scripts[0]));
  assert.deepEqual(await judge('{"verdict":"settled","reply":"Narrow now."}', "[]"), {
    error: "",
    reply: "Narrow now.",
    about: first.original,
    verdict: "settled",
  });
  for (const bad of ['{"verdict":"ok","reply":"x"}', '{"reply":"x"}', "Narrow now.", '{"verdict":"settled"}'])
    assert.equal((await judge(bad, "[]")).verdict, "");
  assert.equal((await judge('{"verdict":"better","reply":"Try local claim."}', '["local claim"]')).reply, "");
  // All revisions at once: shared, open and changed notes only.
  const { revisedNotes, tallyOf } = await import("./revision.ts");
  const { recheckAll } = await import("./editorial.ts");
  const { textAt } = await import("./conversation.ts");
  const own = { ...second, id: 6, original: "Before.", body: "PRIVATE", replies: ["PRIVATE"] };
  const closed = { ...notes[0], id: 7, closed: true };
  const gone = { ...notes[4], id: 8, replies: [{ ...ed("Fine.", "Gone text."), removed: true }] };
  const due = revisedNotes([...notes, own, closed, gone], (n) => textAt(doc, n));
  assert.deepEqual(
    due.map((n) => n.id),
    [1, 5],
  );
  const threads = due.map((n) => ({ note: n.id, ...threadInput(doc, n, undefined, { limit: 3000 }) }));
  const bulk = async (...scripts) =>
    recheckAll(threads, { title: "On claims", brief: { purpose: "x" } }, async (_p, text) => {
      assert(!text.includes("PRIVATE"));
      return scripts.shift();
    });
  assert.deepEqual(
    await bulk(
      answer([
        { id: 5, verdict: "settled", comment: "Gone." },
        { id: 1, verdict: "better", comment: "Try SUPPLIED." },
      ]),
      '["SUPPLIED"]',
    ),
    { error: "", followUps: [{ note: 5, verdict: "settled", comment: "Gone.", about: "Gone text." }] },
  );
  assert((await bulk("nope")).error);
  assert.equal(
    tallyOf([{ verdict: "better" }, { verdict: "settled" }, { verdict: "settled" }]),
    "2 settled, 1 better.",
  );
  console.log("Re-review input, verdicts, withheld parts, limits and private notes OK");
}

// Models and usage: names, sums over attempts, and answers some models wrap.
{
  for (const [id, name] of [
    ["gpt-6-luna", "GPT-6 Luna"],
    ["gpt-6.1-sol", "GPT-6.1 Sol"],
    ["claude-opus-4-5", "Claude Opus 4.5"],
    ["claude-opus-5", "Claude Opus 5"],
    ["deepseek-v4.1-flash", "DeepSeek V4.1 Flash"],
    ["moonshot/kimi-k3", "Kimi K3"],
  ])
    assert.equal(modelName(id), name);
  assert.deepEqual([0, 0.00002, 0.0042, 0.25, 3].map(money), [
    "$0",
    "under $0.0001",
    "$0.0042",
    "$0.250",
    "$3.00",
  ]);
  const luna = { provider: "openai-codex", id: "gpt-6-luna" };
  const line = (message) =>
    JSON.stringify({
      type: "message_end",
      message: { role: "assistant", provider: luna.provider, model: luna.id, content: [], ...message },
    });
  const usage = { input: 10, output: 5, cacheRead: 90, cacheWrite: 1, cost: { total: 0.5 } };
  const output = [
    line({ stopReason: "error", errorMessage: "WebSocket error", usage }),
    line({ stopReason: "stop", content: [{ type: "text", text: "Yes" }], usage }),
  ].join("\n");
  assert.deepEqual(readOutput(output, luna), {
    answer: "Yes",
    problem: "",
    spent: { calls: 2, unfinished: 0, input: 202, output: 10, cost: 1 },
  });
  assert.equal(
    readOutput(line({ stopReason: "error", errorMessage: "No credits left" }), luna).problem,
    "No credits left",
  );
  assert.deepEqual(readOutput('{"type":"mess', luna), {
    answer: undefined,
    problem: "",
    spent: nothingSpent(),
  });
  assert.equal(
    readOutput(line({ stopReason: "stop", model: "other", content: [{ type: "text", text: "Yes" }] }), luna)
      .answer,
    undefined,
  );
  assert.equal(
    addSpent(nothingSpent(), { calls: 1, unfinished: 1, input: 0, output: 0, cost: 0 }).unfinished,
    1,
  );
  const { parseFindings } = await import("./editorial.ts");
  const note = [{ passage: 1, comment: "Fine." }];
  for (const wrapped of [
    "```json\n" + JSON.stringify(note) + "\n```",
    "Here you go:\n" + JSON.stringify(note),
  ])
    assert.deepEqual(parseFindings(wrapped, 1), note);
  console.log("Model names, usage sums, failed attempts and wrapped answers OK");
}

// Background: the whole piece where it fits, else what surrounds the passages and every heading.
{
  const { backgroundOf, backgroundLimit } = await import("./review.ts");
  const { threadInput } = await import("./conversation.ts");
  const { respond, recheck, recheckAll } = await import("./editorial.ts");
  const doc = parse("# One\n\nClaim here. More.\n\n`PRIVATE` code.\n\n## Two\n\nEvidence there.").doc;
  const read = capture(doc, null).anchors;
  const claim = read[1];
  assert.deepEqual(backgroundOf(doc, [claim]).wire, {
    blocks: [
      { block: "heading", level: 1, passages: ["One"] },
      { block: "paragraph", passages: ["Claim here.", "More."], here: true },
      { omitted: "paragraph with inline code" },
      { block: "heading", level: 2, passages: ["Two"] },
      { block: "paragraph", passages: ["Evidence there."] },
    ],
  });
  const marked = backgroundOf(doc, [
    { ...claim, note: 4 },
    { ...read.at(-1), note: 9 },
  ]).wire.blocks;
  assert.deepEqual(
    marked.map((b) => b.notes),
    [undefined, [4], undefined, undefined, [9]],
  );
  assert.equal(backgroundOf(parse("```\nx\n```").doc, []), undefined);

  const long = Array.from(
    { length: 40 },
    (_, i) =>
      `## Part ${i}\n\n${`Sentence ${i} goes on. `.repeat(60)}\n\n${`Second ${i} follows. `.repeat(60)}`,
  ).join("\n\n");
  const big = parse(long).doc;
  const target = capture(big, null, false).anchors.find((a) => a.original.startsWith("Second 20"));
  const { wire } = backgroundOf(big, [target]);
  const sent = JSON.stringify(wire);
  assert(wire.partial && sent.length < backgroundLimit + 8000, String(sent.length));
  assert.equal(wire.blocks.filter((b) => b.block === "heading").length, 40, "Every heading is shown");
  assert(
    sent.includes("Sentence 20 goes") &&
      !sent.includes("Sentence 19 goes") &&
      !sent.includes("Sentence 21 goes"),
  );
  assert.equal(wire.blocks.filter((b) => b.here).length, 1);
  assert(wire.blocks.some((b) => b.omitted === "part of the manuscript not shown here"));

  const note = { ...claim, id: 1, body: "What supports this?", review: {}, replies: ["PRIVATE"] };
  const near = threadInput(doc, note, undefined);
  assert.equal(near.background, undefined);
  assert.deepEqual([near.input.section, near.input.after], ["One", ["More.", "Two", "Evidence there."]]);
  const all = threadInput(doc, note, undefined, { whole: true, checking: true });
  assert(!("before" in all.input) && !("section" in all.input) && all.input.passageUnchanged);
  const gone = threadInput(doc, { ...note, detached: true }, undefined, { whole: true, checking: true });
  assert(
    gone.background &&
      !JSON.stringify(gone.background.wire).includes('"here":') &&
      !gone.input.passageUnchanged,
  );
  const seen = [];
  const say =
    (...scripts) =>
    async (_policy, text) => {
      assert(!text.includes("PRIVATE"));
      seen.push(JSON.parse(text));
      return scripts.length > 1 ? scripts.shift() : scripts[0];
    };
  // Quoting another part of the piece is no supplied wording.
  assert.equal((await respond(all, say("“Evidence there” covers it.", '["Evidence there"]'))).error, "");
  assert.equal(
    (await recheck(all, say('{"verdict":"settled","reply":"Part two answers it."}', "[]"))).verdict,
    "settled",
  );
  const answers = say('{"notes":[{"id":1,"verdict":"same","comment":"Still bare."}]}', "[]");
  await recheckAll(
    [{ ...near, note: 1 }],
    { background: backgroundOf(doc, [{ ...claim, note: 1 }]) },
    answers,
  );
  assert.deepEqual(
    seen.map((i) => !!i.background),
    [true, true, true, true, true, true],
  );
  console.log("Background: whole, partial, per note, off, and the same for the check OK");
}
