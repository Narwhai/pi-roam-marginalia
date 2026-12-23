import { Wordgard, Decoration } from "wordgard/editor";
import { GardState, Transaction } from "wordgard/state";
import { history } from "wordgard/history";
import * as schema from "wordgard/schema";
import type { ChangeSet } from "wordgard/doc";
import type { Brief, Reply } from "./conversation.ts";
import { changesBetween, onlyPlace } from "./adopt.ts";
import { standing } from "./revision.ts";
import { parse, exportFile, type Rich } from "./markdown.ts";

export const sample = `# In praise of getting lost

There used to be a bookshop on my way home from work. I never once went in looking for a particular book. I went in because the light was on.

The owner had a system that made sense only to him. A field guide to British moths sat next to a biography of Virginia Woolf. I bought both.

## The shortest route

Somewhere along the way, we got very good at finding exactly what we wanted. The result was inevitable. We stopped finding things we didn't know we wanted.

I think about that shop whenever I open my notes. I have spent years making them searchable. I have tags and folders and an elaborate system of links, all designed to take me straight to the place I already know I want to go.

Last Tuesday I opened an old notebook at random. Between a shopping list and a sketch of a chair, I found a question I had written down six years earlier.

*When did I last change my mind about something important?*

I still haven't answered it. But I've left the notebook open on my desk.
`;
export type Note = {
  id: number;
  from: number;
  to: number;
  original: string;
  label: string;
  body: string;
  replies: Reply[];
  review?: { model: string; at: number };
  closed?: boolean;
  detached?: boolean;
};
export type Draft = {
  name: string;
  /** The Markdown `doc` was edited from: of a file, what it said last. */
  raw: string;
  doc?: Rich;
  notes?: Note[];
  brief?: Brief;
  /** Questions, checks and reviews of a selection send only what is nearby, never the whole piece. */
  nearbyOnly?: boolean;
  /** The draft of a file says something the file doesn't. */
  unsaved?: boolean;
};
export const example: Draft = { name: "getting-lost.md", raw: sample };
const seeds = [
  [
    "the light was on",
    "Voice",
    "That small detail tells me why you went in. The short sentence also gives the opening a natural pause.",
  ],
  [
    "The result was inevitable.",
    "Argument",
    "I can follow the shift from browsing to searching. What makes the loss of discovery inevitable, rather than just more likely?",
  ],
  [
    "I have tags and folders and an elaborate system of links, all designed to take me straight to the place I already know I want to go.",
    "Flow",
    "The list builds momentum, but I lost the thread near the end. Is the length meant to mirror the effort of maintaining this system?",
  ],
];
function seed(doc: Rich) {
  const notes: Note[] = [];
  let pos = 0;
  for (const block of doc.content ?? []) {
    const line = block.content?.map((n) => n.param ?? "").join("") ?? "";
    for (const [original, label, body] of seeds) {
      const index = line.indexOf(original);
      if (index < 0) continue;
      const from = pos + 1 + index;
      notes.push({
        id: notes.length + 1,
        from,
        to: from + original.length,
        original,
        label,
        body,
        replies: [],
      });
    }
    pos += line.length + 2;
  }
  return notes;
}
function mapNote(note: Note, changes: ChangeSet) {
  if (note.detached) return note;
  let from = changes.mapPos(note.from, 1),
    to = changes.mapPos(note.to, -1);
  // A replacement of the exact selection maps its two endpoints past each other.
  if (from >= to) {
    from = changes.mapPos(note.from, -1);
    to = changes.mapPos(note.to, 1);
  }
  return { ...note, from, to, detached: from >= to };
}
const setNotes = Transaction.Effect.define<Note[]>();
const notesField = GardState.Field.define<Note[]>({
  create: () => [],
  update(value, tr) {
    for (const e of tr.effects) if (e.is(setNotes)) return e.value;
    return tr.docChanged ? value.map((n) => mapNote(n, tr.changes)) : value;
  },
});
const decorations = Decoration.Range.source.of((state) =>
  Decoration.Range.set((add) => {
    for (const n of state
      .field(notesField)
      .filter((n) => !n.closed && !n.detached)
      .sort((a, b) => a.from - b.from)) {
      add(
        Decoration.Range.wrapper("span", {
          attributes: {
            "data-thread": String(n.id),
            "data-kind": n.label,
            "data-standing": standing(n, state.doc.textContent(n)) ?? "",
          },
        }),
        n.from,
        n.to,
      );
    }
  }),
);
export function start(parent: HTMLElement, draft: Draft, notify: (save: boolean) => void, ofFile = false) {
  let base = parse(draft.raw);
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
    history(),
  ];
  const normalize = (doc: Rich) => GardState.create({ config, doc }).doc.toJSON();
  let initial = normalize(base.doc);
  // The document as it was when the file last said the same.
  let synced = JSON.stringify(ofFile && !draft.unsaved ? (draft.doc ?? initial) : initial);
  const notes = draft.notes ?? (draft.raw === sample ? seed(initial) : []);
  let brief = draft.brief,
    nearbyOnly = draft.nearbyOnly;
  const wg = Wordgard.create({
    parent,
    doc: draft.doc ?? initial,
    config: [
      config,
      notesField.init(() => notes),
      decorations,
      Wordgard.updateListener.of((update) => {
        if (update.docChanged || update.state.field(notesField) !== update.startState.field(notesField))
          notify(true);
        else if (update.geometryChanged || update.selectionSet) notify(false);
      }),
    ],
  });
  wg.contentDOM.setAttribute("aria-label", "Manuscript");
  const now = () => JSON.stringify(wg.state.doc.toJSON());
  const unsaved = () => {
    const doc = now();
    return doc !== synced && doc !== JSON.stringify(initial);
  };
  return {
    wg,
    /** What the manuscript was read from last. */
    get base() {
      return base;
    },
    unsaved,
    /** The document as it is, to name later as the one a file was written from. */
    mark: now,
    /** The file says `text` now, written from the document at `mark`. The document itself stays. */
    rebase(text: string, mark = now()) {
      base = parse(text);
      initial = normalize(base.doc);
      synced = mark;
      notify(true);
    },
    /** Takes over `text`, changed by another program. Notes stay with their words, also where a passage moved. */
    adopt(text: string) {
      const next = parse(text),
        target = normalize(next.doc),
        before = wg.state.doc;
      const changes = changesBetween(wg.state.schema, before.toJSON(), target);
      const was = new Map(
        wg.state
          .field(notesField)
          .filter((n) => !n.detached)
          .map((n) => [n.id, before.textContent(n)]),
      );
      base = next;
      initial = target;
      synced = JSON.stringify(target);
      if (changes.length) wg.dispatch({ changes });
      const doc = wg.state.doc;
      const notes = wg.state.field(notesField).map((n) => {
        const words = n.detached ? was.get(n.id) : undefined;
        const at = words ? onlyPlace(doc.toJSON(), words) : undefined;
        return at ? { ...n, ...at, detached: false } : n;
      });
      wg.dispatch({ effects: [setNotes.of(notes)] });
      wg.flush();
      notify(true);
    },
    notes: () => wg.state.field(notesField),
    brief: () => brief,
    nearbyOnly: () => nearbyOnly === true,
    setNearbyOnly(value: boolean) {
      nearbyOnly = value;
      notify(true);
    },
    setBrief(value: Brief | undefined) {
      brief = value;
      notify(true);
    },
    setNotes(value: Note[]) {
      wg.dispatch({ effects: [setNotes.of(value)] });
      wg.flush();
    },
    snapshot(): Draft {
      return {
        name: draft.name,
        raw: draft.raw,
        doc: wg.state.doc.toJSON(),
        notes: wg.state.field(notesField),
        ...(brief ? { brief } : {}),
        ...(nearbyOnly ? { nearbyOnly } : {}),
        ...(ofFile && unsaved() ? { unsaved: true } : {}),
      };
    },
    markdown: () =>
      now() === synced ? base.sourceText : exportFile(base, initial, wg.state.doc.toJSON(), normalize),
    sameContent(output: string) {
      try {
        return JSON.stringify(normalize(parse(output).doc)) === JSON.stringify(wg.state.doc.toJSON());
      } catch {
        return false;
      }
    },
  };
}
export type Editor = ReturnType<typeof start>;
