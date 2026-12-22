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

// Wordgard counts UTF-16 text units, one unit per break and two delimiters per non-root plot.
// Preserve the original offsets even in repeated sentences, nested lists and marked text.
export function capture(doc: Rich, range: Range | null, limited = true) {
  const anchors: Anchor[] = [];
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
    for (const child of children) visit(child);
    if (["Paragraph", "Heading", "CodeBlock"].includes(type)) {
      const a = Math.max(start, range?.from ?? start),
        b = Math.min(offset, range?.to ?? offset);
      if (a < b) {
        if (
          type === "CodeBlock" ||
          children.some(
            (n) => !["Text", "LineBreak"].includes(n.type) || Object.hasOwn(n.marks ?? {}, "Code"),
          )
        )
          skipped++;
        else {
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
  return { anchors, skipped };
}
