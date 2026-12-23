import { conversationOf, messagesOf, textAt, type Reply } from "./conversation.ts";
import { parse, type Rich } from "./markdown.ts";
import type { Range } from "./review.ts";

/** How a note stands after the writer revised: the editor's judgement, never a change to the note itself. */
export const verdicts = {
  settled: "Settled",
  better: "Better",
  same: "Still open",
  worse: "New problem",
} as const;
export type Verdict = keyof typeof verdicts;
export const isVerdict = (value: unknown): value is Verdict =>
  typeof value === "string" && Object.hasOwn(verdicts, value);
export type FollowUp = { note: number; verdict: Verdict; comment: string; about: string };

export const improvements = { yes: "Reads better", mixed: "Mixed", no: "Reads worse" } as const;
export const intentions = {
  kept: "Intention kept",
  shifted: "Intention shifted",
  unclear: "Intention unclear",
} as const;
export type Overall = {
  improved: keyof typeof improvements;
  intention: keyof typeof intentions;
  text: string;
};

/** The file a manuscript was imported from counts as its first version. It is never stored twice. */
export const importedVersion = "import";
export type Version = {
  version: string;
  at: number;
  kind: "review" | "saved" | "import" | "opened" | "file" | "replaced";
  words: number;
  /** A review only: what it added, and what it said of the whole against `comparedWith`. */
  review: {
    scope: "all" | "selection";
    notes: number;
    followUps: number;
    comparedWith: string;
    overall: Overall | null;
    model?: string;
    cost?: number;
  } | null;
};
const kinds: Record<Version["kind"], string> = {
  review: "Reviewed",
  saved: "Saved",
  import: "As imported",
  opened: "File as opened",
  file: "Saved to file",
  replaced: "File before you replaced it",
};
export const versionName = ({ kind, at }: Pick<Version, "kind" | "at">) =>
  kind === "import"
    ? kinds.import
    : `${kinds[kind]}${kind === "replaced" || kind === "opened" ? "," : ""} ${new Date(at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}`;

type NoteLike = Range & {
  id: number;
  original: string;
  body: string;
  review?: unknown;
  replies: Reply[];
  closed?: boolean;
  detached?: boolean;
};
/** The passage as the editor last spoke about it. */
export const lastSeen = (note: Pick<NoteLike, "original" | "replies">) =>
  messagesOf(note.replies).findLast((m) => m.by === "editor" && m.about !== undefined)?.about ??
  note.original;

const isShared = (n: Pick<NoteLike, "review" | "replies">) => !!n.review || messagesOf(n.replies).length > 0;
/** How many notes one request judges. */
export const followLimit = 20;
const earlierLimit = 40;
const roomFor = 24000;
/**
 * The notes a review may read: the editor's own, and those the writer already asked about. A note the writer
 * only made for themselves stays out, as private notes in a thread do.
 */
export function earlierNotes(doc: Rich, notes: readonly NoteLike[], range: Range | null) {
  const shared = notes.filter(
    (n) => isShared(n) && (!range || (!n.detached && n.from < range.to && n.to > range.from)),
  );
  let room = roomFor;
  const kept: { id: number; from: number; open: boolean; about: string; wire: object }[] = [];
  // Open notes first, the newest of each first: what no longer fits is the oldest resolved ones.
  for (const n of [...shared].sort((a, b) => Number(!!a.closed) - Number(!!b.closed) || b.id - a.id)) {
    const now = n.detached ? "" : textAt(doc, n);
    const { conversation } = conversationOf(n.replies, 3000);
    const wire = {
      id: n.id,
      status: n.closed ? "resolved by the writer" : "open",
      passageWhenNoted: n.original,
      ...(n.detached
        ? { passageWasDeleted: true }
        : now === n.original
          ? { passageUnchanged: true }
          : { passageNow: now }),
      note: { from: n.review ? "editor" : "writer", text: n.body },
      ...(conversation.length ? { conversation } : {}),
    };
    room -= JSON.stringify(wire).length;
    if (room < 0 || kept.length === earlierLimit) break;
    kept.push({ id: n.id, from: n.from, open: !n.closed, about: now || n.original, wire });
  }
  return { kept: kept.sort((a, b) => a.from - b.from), omitted: shared.length - kept.length };
}
export type Earlier = ReturnType<typeof earlierNotes>;
/** The open ones among them, which a re-review answers one by one. */
export const followable = ({ kept }: Earlier) => kept.filter((n) => n.open).slice(0, followLimit);

/** A stored manuscript's text: as last edited, else as its Markdown reads. */
export function docOf(body: string): Rich {
  const { doc, raw } = JSON.parse(body);
  return doc ?? parse(raw).doc;
}
export const textOf = (doc: Rich) => textAt(doc, { from: 0, to: Number.MAX_SAFE_INTEGER });

/** The editor's last verdict on a note, while the passage is still what it judged. Talking on keeps it. */
export function standing(note: Pick<NoteLike, "replies" | "detached">, current: string): Verdict | undefined {
  const said = messagesOf(note.replies).findLast((m) => m.verdict);
  return said?.verdict && (note.detached ? said.removed : said.about === current) ? said.verdict : undefined;
}

/** Whether the passage differs from what the editor last spoke about, so that a check has something to say. */
export const isRevised = (note: Pick<NoteLike, "original" | "replies" | "detached">, current: string) =>
  current !== lastSeen(note) && !(note.detached && messagesOf(note.replies).some((m) => m.removed));
/** The open notes a check of all revisions covers. Like a review, it leaves out notes never shared with the editor. */
export const revisedNotes = <N extends NoteLike>(notes: readonly N[], textOfNote: (note: N) => string) =>
  notes.filter((n) => !n.closed && isShared(n) && isRevised(n, n.detached ? "" : textOfNote(n)));
/** "2 settled, 1 better." */
export function tallyOf(followUps: readonly Pick<FollowUp, "verdict">[]) {
  const parts = (Object.keys(verdicts) as Verdict[]).flatMap((v) => {
    const n = followUps.filter((f) => f.verdict === v).length;
    return n ? [`${n} ${verdicts[v].toLowerCase()}`] : [];
  });
  return parts.length ? `${parts.join(", ")}.` : "";
}

/** What a manuscript is called: by its own frontmatter, as in a blog post, else by its name here. */
export function titleOf(raw: string, name: string) {
  const front = /^\ufeff?(---|\+\+\+)[ \t]*\r?\n([\s\S]*?)^\1[ \t]*\r?$/m.exec(raw);
  const line =
    front?.index === 0 ? /^title[ \t]*[:=][ \t]*(\S.*?)[ \t]*\r?$/m.exec(front[2])?.[1] : undefined;
  const title = line?.replace(/^(["'])(.*)\1$/, "$2").trim();
  return (title && !/^[|>&*{[]/.test(title) ? title : name).slice(0, 200);
}
