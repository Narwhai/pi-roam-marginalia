import assert from "node:assert/strict";
import { parse } from "./markdown.ts";
import { evaluate, parseFindings } from "./editorial.ts";
import { capture, focusAreas } from "./review.ts";
import { extractAnswer } from "./luna.ts";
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
const { anchors, skipped } = capture(doc.toJSON(), null);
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
  evaluate(request, async (_policy, text) => {
    assert(!text.includes("PRIVATE"));
    assert(scripts.length);
    return scripts.shift();
  });
assert.deepEqual(await simulate("[]"), { notes: [], withheld: 0, error: "" });
assert.deepEqual(await simulate(JSON.stringify(notes), "[true,false]"), {
  notes: [notes[0]],
  withheld: 1,
  error: "",
});
for (const invalid of ["[]", "[true]", "[1,false]", "foo", "[true,true,true]"])
  assert((await simulate(JSON.stringify(notes), invalid)).error);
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
  const talk = (...scripts) => respond(thread, async () => scripts.shift());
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
