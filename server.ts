import {
  callerKeyOf,
  bool,
  defineFacet,
  EpochMs,
  epochNow,
  eq,
  forbidden,
  int,
  invalid,
  method,
  nullable,
  obj,
  PersonId,
  queries,
  query,
  str,
  uuidv7,
} from "@earendil-works/pi-roam/v1";
import { OwnerAccess, ServerRuntime, thingServer } from "@earendil-works/pi-roam/v1/server";
import { marginalia } from "./plugin.ts";
import {
  createFields,
  editFields,
  saveFields,
  Entry,
  Id,
  Library,
  Manuscript,
  messages,
} from "./contract.ts";

import { evaluate, respond } from "./editorial.ts";
import { cleanBrief, noReply, threadInput, unanswered } from "./conversation.ts";
import { luna } from "./luna.ts";
import { capture, failure, staleReview } from "./review.ts";
import { parse } from "./markdown.ts";

const Book = marginalia.table("manuscripts", {
  version: 1,
  columns: {
    person: PersonId,
    id: str(),
    title: str(),
    collection: str(),
    favourite: bool(),
    archived: bool(),
    revision: int(),
    modified: EpochMs,
    body: str(),
  },
  key: ["person", "id"],
});
const Store = marginalia.local("store", {
  version: 1,
  params: {},
  members: {
    entries: queries(Entry, { mine: obj({ person: PersonId }) }),
    create: method(obj({ person: PersonId, ...createFields }), Entry),
    open: method(obj({ person: PersonId, id: Id }), nullable(Manuscript)),
    save: method(obj({ person: PersonId, ...saveFields }), nullable(Entry)),
    edit: method(obj({ person: PersonId, ...editFields }), nullable(Entry)),
  },
});
function metadata({ id, title, collection, favourite, archived, revision, modified }: Entry) {
  return { id, title, collection, favourite, archived, revision, modified };
}
function check(body: string) {
  try {
    const data = JSON.parse(body);
    if (
      typeof data?.raw === "string" &&
      typeof data.name === "string" &&
      (!data.doc || data.doc.type === "Doc") &&
      Array.isArray(data.notes)
    )
      return;
  } catch {
    /* reject malformed drafts */
  }
  throw invalid("args", "Invalid manuscript", { message: messages.message("bad") });
}
export default defineFacet((host) => {
  host.serve(Store, (_, self) => {
    const books = self.table(Book);
    return {
      entries: self.queries(
        books,
        {
          map: metadata,
          reads: ["id", "title", "collection", "favourite", "archived", "revision", "modified"],
        },
        { mine: ({ person }) => query(Book).where((r) => eq(r.person, person)) },
      ),
      create: ({ person, title, collection, body }, ctx) =>
        self.tx(async (tx) => {
          check(body);
          const row = {
            person,
            id: uuidv7(),
            title,
            collection,
            archived: false,
            favourite: false,
            modified: epochNow(),
            revision: 1,
            body,
          };
          tx.put(books, row);
          return metadata(row);
        }, ctx),
      open: ({ person, id }, ctx) =>
        self.tx(async (tx) => {
          const row = await tx.get(books, { person, id });
          return row ? { entry: metadata(row), body: row.body } : null;
        }, ctx),
      save: ({ person, id, revision, body }, ctx) =>
        self.tx(async (tx) => {
          check(body);
          const row = await tx.get(books, { person, id });
          if (!row || row.archived || row.revision !== revision) return null;
          const next = { ...row, body, revision: revision + 1, modified: epochNow() };
          tx.put(books, next);
          return metadata(next);
        }, ctx),
      edit: ({ person, id, revision, ...fields }, ctx) =>
        self.tx(async (tx) => {
          const row = await tx.get(books, { person, id });
          if (!row || row.revision !== revision) return null;
          const next = { ...row, ...fields, revision: revision + 1, modified: epochNow() };
          tx.put(books, next);
          return metadata(next);
        }, ctx),
    };
  });
  const reviewing = new Set<string>();
  thingServer(host, Library, {
    implement: ({ caller, self }) => {
      if (caller.kind !== "person") throw forbidden("Personal library");
      const person = caller.person,
        store = self.get(Store, {});
      const runtime = self.registry(ServerRuntime);
      return {
        review: async ({ id, revision, range, passages, focus, question }, ctx) => {
          // The CLI uses the machine owner's sign-in, not a shared workspace provider.
          const access = await ctx.get(OwnerAccess, { callerKey: callerKeyOf(caller) });
          if (!access.owner.value)
            return failure("Only a Pi owner can request reviews using the local Codex account.");
          if (reviewing.has(person)) return failure("A review is already running. Wait for it to finish.");
          reviewing.add(person);
          const deadline = AbortSignal.timeout(80000);
          const signal = ctx.abortSignal ? AbortSignal.any([ctx.abortSignal, deadline]) : deadline;
          try {
            const book = await store.open({ person, id }, ctx);
            if (!book || book.entry.archived || book.entry.revision !== revision) return failure(staleReview);
            const draft = JSON.parse(book.body);
            const snapshot = capture(draft.doc ?? parse(draft.raw).doc, range);
            const texts = snapshot.anchors.map((a) => a.original);
            if (texts.length !== passages.length || texts.some((t, i) => t !== passages[i]))
              return failure(staleReview);
            let superseded = false;
            const result = await evaluate(
              { range, passages: texts, focus, question },
              async (policy, input) => {
                // Recheck before both calls: a second tab can supersede the snapshot during generation.
                signal.throwIfAborted();
                const latest = await store.open({ person, id }, ctx);
                if (
                  !access.owner.value ||
                  !latest ||
                  latest.entry.revision !== revision ||
                  latest.entry.archived
                ) {
                  superseded = true;
                  return "";
                }
                return luna(runtime.value.home, signal, policy, input);
              },
              cleanBrief(draft.brief),
            );
            if (superseded) return failure(staleReview);
            signal.throwIfAborted();
            const after = await store.open({ person, id }, ctx);
            if (!after || after.entry.revision !== revision || after.entry.archived)
              return failure(staleReview);
            return result;
          } catch {
            return failure(
              signal.aborted
                ? "Review stopped or timed out. No notes were added."
                : "Review unavailable. Check your local Pi CLI and Codex sign-in, then try again.",
            );
          } finally {
            reviewing.delete(person);
          }
        },
        // Built from the saved manuscript: the page names a note and its question, never the text to send.
        discuss: async ({ id, note: noteId, question }, ctx) => {
          const access = await ctx.get(OwnerAccess, { callerKey: callerKeyOf(caller) });
          if (!access.owner.value)
            return noReply("Only a Pi owner can ask the editor using the local Codex account.");
          if (reviewing.has(person)) return noReply("The editor is still busy. Try again in a moment.");
          reviewing.add(person);
          const deadline = AbortSignal.timeout(80000);
          const signal = ctx.abortSignal ? AbortSignal.any([ctx.abortSignal, deadline]) : deadline;
          try {
            const book = await store.open({ person, id }, ctx);
            const draft = book && !book.entry.archived ? JSON.parse(book.body) : undefined;
            const note = draft?.notes.find((n: { id: number }) => n.id === noteId);
            if (!note || note.closed || unanswered(note.replies) !== question)
              return noReply("This conversation changed elsewhere. Reopen the manuscript and try again.");
            const thread = threadInput(draft.doc ?? parse(draft.raw).doc, note, cleanBrief(draft.brief));
            const result = await respond(thread, (policy, input) => {
              if (!access.owner.value) throw Error("No longer an owner");
              return luna(runtime.value.home, signal, policy, input);
            });
            signal.throwIfAborted();
            return result;
          } catch {
            return noReply(
              signal.aborted
                ? "The editor took too long or was stopped."
                : "The editor is unavailable. Check your local Pi CLI and Codex sign-in, then try again.",
            );
          } finally {
            reviewing.delete(person);
          }
        },
        entries: () => self.list("entries", [[store.entries.mine, { person }]]).value,
        create: (args, ctx) => store.create({ ...args, person }, ctx),
        open: ({ id }, ctx) => store.open({ person, id }, ctx),
        save: (args, ctx) => store.save({ ...args, person }, ctx),
        edit: (args, ctx) => store.edit({ ...args, person }, ctx),
      };
    },
  });
});
