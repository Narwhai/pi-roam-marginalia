import type { Model } from "./engine.ts";
import type { Rich } from "./markdown.ts";
import type { FollowUp, Overall } from "./revision.ts";

export const focusAreas = [
  "Grammar & mechanics",
  "Flow",
  "Clarity",
  "Argument & evidence",
  "Technical accuracy",
  "Voice",
] as const;
export type Range = { from: number; to: number };
export type Anchor = Range & { original: string };
export type Finding = { passage: number; comment: string };
export type ReviewRequest = {
  range: Range | null;
  passages: string[];
  /** Areas to look for new issues in; none to only follow up. */
  focus: string[];
  question: string;
  /** Judge the open notes again. */
  followUp: boolean;
  /** An earlier version to compare the whole with. */
  compare: string | null;
};
export type ReviewResult = {
  error: string;
  notes: Finding[];
  followUps: FollowUp[];
  overall: Overall | null;
  withheld: number;
  /** The stored copy of the text this review read. */
  version: string;
  /** The estimated price of its calls. */
  cost: number;
};
export type Reviewer = (
  request: ReviewRequest & { model: Model },
  signal: AbortSignal,
) => Promise<ReviewResult>;
export const staleReview = "This manuscript changed. Start a new review of the current version.";
export const failure = (error: string): ReviewResult => ({
  error,
  notes: [],
  followUps: [],
  overall: null,
  withheld: 0,
  version: "",
  cost: 0,
});

/** A block of the manuscript: which passages it holds, or what was left out in its place. */
export type Block =
  | { kind: "heading" | "paragraph" | "list item" | "quote"; level?: number; from: number; to: number }
  | { omitted: string };
export type Read = { texts: string[]; blocks: Block[] };
/** The manuscript as a request shows it: blocks in order, their passages numbered on request, gaps named. */
export const outlineOf = ({ texts, blocks }: Read, numbered = false) =>
  blocks.map((b) =>
    "omitted" in b
      ? { omitted: b.omitted }
      : {
          block: b.kind,
          ...(b.level ? { level: b.level } : {}),
          passages: texts
            .slice(b.from, b.to)
            .map((text, i) => (numbered ? { id: b.from + i + 1, text } : text)),
        },
  );
/** What kind of thing a block is that isn't sent. Only this name goes out, never its text. */
function nameOfOmitted(node: Rich) {
  if (node.type !== "CodeBlock") return "paragraph with inline code";
  if (node.marks?.CodeBlockLanguage !== "marginalia-literal") return "code block";
  const text = (node.content ?? []).map((n) => (n.type === "Text" ? n.param : "\n")).join("");
  if (/^(```|~~~)/.test(text)) return "code block";
  if (/^>\s*\[!/.test(text)) return "callout";
  if (/^\s*!\[/.test(text)) return "image or embed";
  if (/^\s*\|.*\|/m.test(text)) return "table";
  if (/^\s*[-*+]\s+\[.\]/m.test(text)) return "task list";
  if (/^\s*\$\$/.test(text)) return "formula";
  if (/^\s*([-*_]\s*){3,}$/.test(text)) return "divider";
  if (/\[\[/.test(text)) return "text with wiki links";
  return "block with special formatting";
}

// Wordgard counts UTF-16 text units, one unit per break and two delimiters per non-root plot.
// Preserve the original offsets even in repeated sentences, nested lists and marked text.
export function capture(doc: Rich, range: Range | null, limited = true) {
  const anchors: Anchor[] = [];
  const blocks: Block[] = [];
  const around: string[] = [];
  let skipped = 0,
    offset = 0,
    total = 0;
  const sentences = new Intl.Segmenter("en", { granularity: "sentence" });
  const visit = (node: Rich) => {
    const type = node.type;
    if (type === "Text") {
      offset += String(node.param).length;
      return;
    }
    if (type === "LineBreak") {
      offset++;
      return;
    }
    if (type !== "Doc") offset++;
    const start = offset;
    const children = node.content ?? [];
    around.push(type);
    for (const child of children) visit(child);
    around.pop();
    if (["Paragraph", "Heading", "CodeBlock"].includes(type)) {
      const a = Math.max(start, range?.from ?? start),
        b = Math.min(offset, range?.to ?? offset);
      if (a < b) {
        if (
          type === "CodeBlock" ||
          children.some(
            (n) => !["Text", "LineBreak"].includes(n.type) || Object.hasOwn(n.marks ?? {}, "Code"),
          )
        ) {
          skipped++;
          blocks.push({ omitted: nameOfOmitted(node) });
        } else {
          const first = anchors.length;
          const text = children
            .map((n) => (n.type === "Text" ? n.param : "\n"))
            .join("")
            .slice(a - start, b - start);
          total += text.length;
          if (limited && total > 24000)
            throw Error("Review up to 24,000 characters at a time. Select a shorter passage.");
          for (const { index, segment } of sentences.segment(text.replaceAll("\n", " "))) {
            const originalSlice = text.slice(index, index + segment.length),
              original = originalSlice.trim();
            if (!original) continue;
            const from = a + index + originalSlice.indexOf(original);
            anchors.push({ original, from, to: from + original.length });
            if (limited && anchors.length > 400)
              throw Error("Review up to 400 passages at a time. Select a shorter section.");
          }
          if (anchors.length > first)
            blocks.push({
              kind:
                type === "Heading"
                  ? "heading"
                  : around.includes("ListItem")
                    ? "list item"
                    : around.includes("Blockquote")
                      ? "quote"
                      : "paragraph",
              ...(type === "Heading" ? { level: Number(node.param ?? 1) } : {}),
              from: first,
              to: anchors.length,
            });
        }
      }
    }
    if (type !== "Doc") offset++;
  };
  if (
    doc.type !== "Doc" ||
    (range &&
      (!Number.isSafeInteger(range.from) ||
        !Number.isSafeInteger(range.to) ||
        range.from < 0 ||
        range.to <= range.from))
  )
    throw Error("Invalid selection.");
  visit(doc);
  if (range && range.to > offset) throw Error("The selection changed. Select the passage again.");
  if (!anchors.length)
    throw Error("Choose some prose to review. Code and unsupported Markdown blocks are excluded.");
  return { anchors, skipped, blocks };
}

/** The most of a manuscript sent as background; a longer one sends what surrounds the passages, and its headings. */
export const backgroundLimit = 24000;
export type Background = {
  wire: { partial?: true; blocks: object[] };
  /** Everything in it, as the writer's own words. */
  texts: string[];
};
/**
 * The rest of the manuscript, for a request about only part of it. Blocks holding a mark are flagged `here`, or with
 * the notes they belong to.
 */
export function backgroundOf(
  doc: Rich,
  marks: readonly (Range & { note?: number })[],
): Background | undefined {
  let read;
  try {
    read = capture(doc, null, false);
  } catch {
    return undefined;
  }
  const { anchors, blocks } = read;
  const texts = anchors.map((a) => a.original);
  const sizes = blocks.map((b) =>
    "omitted" in b ? 0 : texts.slice(b.from, b.to).reduce((n, t) => n + t.length, 0),
  );
  const markedBy = (i: number) => {
    const b = blocks[i];
    if ("omitted" in b) return [];
    return marks.filter((m) => m.from < anchors[b.to - 1].to && m.to > anchors[b.from].from);
  };
  const isHeading = (i: number) => {
    const b = blocks[i];
    return !("omitted" in b) && b.kind === "heading";
  };
  const levelAt = (i: number) => (isHeading(i) ? ((blocks[i] as { level?: number }).level ?? 1) : 0);
  const whole = sizes.reduce((a, b) => a + b, 0) <= backgroundLimit;
  const shown = new Set<number>();
  if (!whole) {
    // Each marked block with as much around it as fits, nearest first and within its own section.
    for (const mark of marks) {
      let room = backgroundLimit / marks.length;
      const own = blocks.map((_, i) => i).filter((i) => markedBy(i).includes(mark));
      if (!own.length) continue;
      let start = own[0];
      while (start > 0 && !isHeading(start)) start--;
      let end = own.at(-1)! + 1;
      while (end < blocks.length && !(isHeading(end) && levelAt(end) <= (levelAt(start) || 6))) end++;
      for (const i of own) {
        shown.add(i);
        room -= sizes[i];
      }
      for (let up = own[0] - 1, down = own.at(-1)! + 1; up >= start || down < end; up--, down++) {
        for (const i of [up, down]) {
          if (i < start || i >= end || sizes[i] > room) continue;
          shown.add(i);
          room -= sizes[i];
        }
      }
    }
    blocks.forEach((_, i) => isHeading(i) && shown.add(i));
  }
  const outline = outlineOf({ texts, blocks });
  const wire: object[] = [];
  let skipping = false;
  blocks.forEach((b, i) => {
    if (!whole && !shown.has(i)) {
      if (!skipping) wire.push({ omitted: "part of the manuscript not shown here" });
      skipping = true;
      return;
    }
    skipping = false;
    const here = markedBy(i);
    const notes = here.flatMap((m) => (m.note === undefined ? [] : [m.note]));
    wire.push({ ...outline[i], ...(notes.length ? { notes } : here.length ? { here: true } : {}) });
  });
  return { wire: { ...(whole ? {} : { partial: true as const }), blocks: wire }, texts };
}
