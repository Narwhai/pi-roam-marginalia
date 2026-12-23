import type { Model } from "./engine.ts";
import type { Rich } from "./markdown.ts";
import { backgroundOf, capture, type Range } from "./review.ts";
import { type FollowUp, lastSeen, type Verdict } from "./revision.ts";

// A plain string is a private note, including every reply written before v0.4. Never send one to a model.
export type Message = {
  by: "you" | "editor";
  text: string;
  at: number;
  about?: string;
  verdict?: Verdict;
  removed?: boolean;
};
export type Reply = string | Message;
export const briefFields = [
  ["audience", "Who is this for?", "Readers, and what they already know"],
  ["purpose", "What should it do?", "Persuade, explain, entertain, remember…"],
  ["intention", "What must survive editing?", "The idea or feeling you don't want to lose"],
  ["voice", "What is deliberate about the voice?", "Fragments, dialect, humour, formality…"],
] as const;
export type Brief = Partial<Record<(typeof briefFields)[number][0], string>>;
export const briefLimit = 600;
export const questionLimit = 1500;
export const replyLimit = 1200;
const threadLimit = 12000;

export type Thread = { body: string; review?: unknown; original: string; detached?: boolean } & Range & {
    replies: Reply[];
  };
export type DiscussRequest = { model: Model; note: number; question: string };
export type DiscussResult = { error: string; reply: string; about: string };
export type RecheckResult = DiscussResult & { verdict: Verdict | "" };
export type RecheckAllResult = { error: string; followUps: FollowUp[] };
export type RecheckAll = (request: { model: Model }, signal: AbortSignal) => Promise<RecheckAllResult>;
export type Recheck = (
  request: { model: Model; note: number },
  signal: AbortSignal,
) => Promise<RecheckResult>;
export type Discuss = (request: DiscussRequest, signal: AbortSignal) => Promise<DiscussResult>;
export const noReply = (error: string): DiscussResult => ({ error, reply: "", about: "" });

export function cleanBrief(value: unknown): Brief | undefined {
  if (!value || typeof value !== "object") return undefined;
  const brief: Brief = {};
  for (const [key] of briefFields) {
    const text = (value as Record<string, unknown>)[key];
    if (typeof text === "string" && text.trim()) brief[key] = text.trim().slice(0, briefLimit);
  }
  return Object.keys(brief).length ? brief : undefined;
}
export const messagesOf = (replies: Reply[]) => replies.filter((r): r is Message => typeof r !== "string");
/** The question still waiting for an answer, if the last sent message is the writer's. */
export function unanswered(replies: Reply[]) {
  const last = messagesOf(replies).at(-1);
  return last?.by === "you" ? last.text : undefined;
}

/** The text between two Wordgard positions, one newline between blocks, as `textContent` gives it. */
export function textAt(doc: Rich, { from, to }: Range) {
  let offset = 0,
    text = "",
    separate = false;
  const visit = (node: Rich) => {
    if (node.type === "Text" || node.type === "LineBreak") {
      const value = node.type === "Text" ? String(node.param) : "\n";
      const part = value.slice(Math.max(0, from - offset), Math.max(0, to - offset));
      if (part) {
        text += (separate && text ? "\n" : "") + part;
        separate = false;
      }
      offset += value.length;
      return;
    }
    if (node.type !== "Doc") offset++;
    for (const child of node.content ?? []) visit(child);
    if (node.type !== "Doc") {
      offset++;
      separate = true;
    }
  };
  visit(doc);
  return text;
}

/** The latest sent messages that fit in `limit` characters. Private notes are never among them. */
export function conversationOf(replies: Reply[], limit: number) {
  const sent = messagesOf(replies);
  const conversation: { from: string; text: string }[] = [];
  let room = limit;
  for (const { by, text } of sent.toReversed()) {
    room -= text.length;
    if (room < 0) break;
    conversation.unshift({ from: by === "you" ? "writer" : "editor", text });
  }
  return { conversation, omitted: sent.length - conversation.length };
}

/** What one question sends: the thread without private notes, its passage, and a little text either side. */
export function threadInput(
  doc: Rich,
  note: Thread,
  brief: Brief | undefined,
  {
    title = "",
    limit = threadLimit,
    whole = false,
    nearby = !whole,
    checking = false,
  }: {
    title?: string;
    limit?: number;
    /** Sends the rest of the manuscript as background, instead of the text nearby. */
    whole?: boolean;
    nearby?: boolean;
    checking?: boolean;
  } = {},
) {
  const current = note.detached ? "" : textAt(doc, note);
  const before: string[] = [],
    after: string[] = [];
  let section = "",
    inHeading = false;
  if (nearby && !note.detached) {
    let anchors: ReturnType<typeof capture>["anchors"] = [];
    try {
      const read = capture(doc, null, false);
      anchors = read.anchors;
      for (const b of read.blocks) {
        if ("omitted" in b || anchors[b.from].from >= note.to) continue;
        if (b.kind !== "heading") continue;
        inHeading = anchors[b.to - 1].to > note.from;
        if (!inHeading)
          section = anchors
            .slice(b.from, b.to)
            .map((a) => a.original)
            .join(" ");
      }
    } catch {
      /* No prose around it: code only. */
    }
    const take = (items: typeof anchors, into: string[]) => {
      let room = 1500;
      for (const { original } of items) {
        room -= original.length;
        if (room < 0 || into.length === 6) break;
        into.push(original);
      }
    };
    take(anchors.filter((a) => a.to <= note.from).reverse(), before);
    take(
      anchors.filter((a) => a.from >= note.to),
      after,
    );
    before.reverse();
  }
  const { conversation, omitted } = conversationOf(note.replies, limit);
  const seen = lastSeen(note);
  return {
    about: current || note.original,
    background: whole ? backgroundOf(doc, note.detached ? [] : [note]) : undefined,
    input: {
      ...(brief ? { brief } : {}),
      ...(title ? { title } : {}),
      ...(section ? { section } : {}),
      passage: current || note.original,
      ...(inHeading ? { passageIsHeading: true } : {}),
      ...(current && current !== note.original ? { passageWhenNoted: note.original } : {}),
      ...(current && seen !== note.original && seen !== current ? { passageLastDiscussed: seen } : {}),
      ...(note.detached ? { passageWasDeleted: true } : {}),
      ...(checking && current && current === seen ? { passageUnchanged: true } : {}),
      ...(nearby ? { before, after } : {}),
      note: { from: note.review ? "editor" : "writer", text: note.body },
      ...(omitted ? { earlierMessagesOmitted: true } : {}),
      conversation,
    },
  };
}
