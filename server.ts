import {
  and,
  arr,
  callerKeyOf,
  type Ctx,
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
  type PiRoamPrincipal,
  queries,
  query,
  type Static,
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
  VersionReview,
  VersionView,
} from "./contract.ts";

import { type Complete, evaluate, recheck, respond } from "./editorial.ts";
import { cleanBrief, noReply, type RecheckResult, threadInput, unanswered } from "./conversation.ts";
import { docOf, earlierNotes, importedVersion, textOf, type Version } from "./revision.ts";
import { luna } from "./luna.ts";
import { capture, failure, staleReview } from "./review.ts";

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
// Never changed once written. The text is apart, so that listing a long history doesn't read it.
const Versions = marginalia.table("versions", {
  version: 1,
  columns: { person: PersonId, id: str(), version: str(), at: EpochMs, about: str() },
  key: ["person", "id", "version"],
});
const VersionTexts = marginalia.table("version-texts", {
  version: 1,
  columns: { person: PersonId, id: str(), version: str(), body: str() },
  key: ["person", "id", "version"],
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
    keep: method(
      obj({ person: PersonId, id: Id, body: str(), about: nullable(VersionReview), kind: str() }),
      VersionView,
    ),
    versions: method(obj({ person: PersonId, id: Id }), arr(VersionView)),
    version: method(obj({ person: PersonId, id: Id, version: Id }), nullable(str())),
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
const threadChanged = "This conversation changed elsewhere. Reopen the manuscript and try again.";
const wordsIn = (body: string) => textOf(docOf(body)).match(/\S+/gu)?.length ?? 0;
export default defineFacet((host) => {
  host.serve(Store, (_, self) => {
    const books = self.table(Book),
      versions = self.table(Versions),
      texts = self.table(VersionTexts);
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
      keep: ({ person, id, body, about: review, kind }, ctx) =>
        self.tx(async (tx) => {
          const version = uuidv7(),
            at = epochNow();
          // The manuscript alone: its notes live on in the margin.
          const { name, raw, doc, brief } = JSON.parse(body);
          const about = { kind: kind as "review" | "saved", words: wordsIn(body), review };
          tx.put(versions, { person, id, version, at, about: JSON.stringify(about) });
          tx.put(texts, { person, id, version, body: JSON.stringify({ name, raw, doc, brief, notes: [] }) });
          return { version, at, ...about };
        }, ctx),
      versions: ({ person, id }, ctx) =>
        self.tx(async (tx) => {
          const found: Version[] = [];
          for await (const { version, at, about } of tx.rows(
            versions,
            query(Versions)
              .where((r) => and(eq(r.person, person), eq(r.id, id)))
              .orderBy((r) => r.version, "desc"),
          ))
            found.push({ version, at, ...JSON.parse(about) });
          // An imported file is the first version. Manuscripts from before versions have it too.
          const book = await tx.get(books, { person, id });
          const raw: string = book ? JSON.parse(book.body).raw : "";
          if (raw.trim())
            found.push({
              version: importedVersion,
              at: 0,
              kind: "import",
              words: wordsIn(JSON.stringify({ raw })),
              review: null,
            });
          return found as Static<typeof VersionView>[];
        }, ctx),
      version: ({ person, id, version }, ctx) =>
        self.tx(async (tx) => {
          if (version !== importedVersion)
            return (await tx.get(texts, { person, id, version }))?.body ?? null;
          const book = await tx.get(books, { person, id });
          if (!book) return null;
          const { name, raw } = JSON.parse(book.body);
          return raw.trim() ? JSON.stringify({ name, raw, notes: [] }) : null;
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
      /** An open note with what a question about it sends, from the saved manuscript. */
      const threadOf = async (id: string, noteId: number, ctx: Ctx<PiRoamPrincipal>) => {
        const book = await store.open({ person, id }, ctx);
        if (!book || book.entry.archived) return undefined;
        const draft = JSON.parse(book.body);
        const note = draft.notes.find((n: { id: number }) => n.id === noteId);
        if (!note || note.closed) return undefined;
        return { note, input: threadInput(docOf(book.body), note, cleanBrief(draft.brief)) };
      };
      /** One request to the editor at a time, for an owner (it uses their local sign-in), within `ms`. */
      async function withEditor<T>(
        ctx: Ctx<PiRoamPrincipal>,
        ms: number,
        fail: (why: string) => T,
        work: (complete: Complete, signal: AbortSignal) => Promise<T>,
      ): Promise<T> {
        const access = await ctx.get(OwnerAccess, { callerKey: callerKeyOf(caller) });
        if (!access.owner.value)
          return fail("Only a Pi owner can ask the editor using the local Codex account.");
        if (reviewing.has(person)) return fail("The editor is still busy. Try again in a moment.");
        reviewing.add(person);
        const stop = new AbortController();
        const signal = AbortSignal.any([
          stop.signal,
          AbortSignal.timeout(ms),
          ...(ctx.abortSignal ? [ctx.abortSignal] : []),
        ]);
        try {
          const result = await work((policy, input, careful) => {
            if (!access.owner.value) throw Error("No longer an owner");
            return luna(runtime.value.home, signal, policy, input, careful);
          }, signal);
          signal.throwIfAborted();
          return result;
        } catch {
          return fail(
            signal.aborted
              ? "The editor took too long or was stopped. Nothing was added."
              : "The editor is unavailable. Check your local Pi CLI and Codex sign-in, then try again.",
          );
        } finally {
          // One of two parallel readings may still run when the other failed.
          stop.abort();
          reviewing.delete(person);
        }
      }
      return {
        review: ({ id, revision, range, passages, focus, question, followUp, compare }, ctx) =>
          withEditor(ctx, 150000, failure, async (complete, signal) => {
            const current = async () => {
              const book = await store.open({ person, id }, ctx);
              return book && !book.entry.archived && book.entry.revision === revision ? book : undefined;
            };
            const book = await current();
            if (!book) return failure(staleReview);
            const draft = JSON.parse(book.body),
              doc = docOf(book.body);
            const texts = capture(doc, range).anchors.map((a) => a.original);
            if (texts.length !== passages.length || texts.some((t, i) => t !== passages[i]))
              return failure(staleReview);
            let previous: string[] | undefined;
            if (compare !== null) {
              const body = range ? null : await store.version({ person, id, version: compare }, ctx);
              if (!body) return failure("That earlier version is not available for this review.");
              try {
                previous = capture(docOf(body), null).anchors.map((a) => a.original);
              } catch {
                return failure("That earlier version is too long, or has no prose to compare with.");
              }
            }
            let superseded = false;
            const result = await evaluate(
              { range, passages: texts, focus, question, followUp, compare },
              async (policy, input, careful) => {
                // Recheck before every call: a second tab can supersede the snapshot during generation.
                signal.throwIfAborted();
                if (!(await current())) {
                  superseded = true;
                  return "";
                }
                return complete(policy, input, careful);
              },
              { brief: cleanBrief(draft.brief), earlier: earlierNotes(doc, draft.notes, range), previous },
            );
            if (superseded) return failure(staleReview);
            signal.throwIfAborted();
            if (!(await current())) return failure(staleReview);
            if (result.error) return result;
            const { version } = await store.keep(
              {
                person,
                id,
                body: book.body,
                kind: "review",
                about: {
                  scope: range ? "selection" : "all",
                  notes: result.notes.length,
                  followUps: result.followUps.length,
                  comparedWith: compare ?? "",
                  overall: result.overall,
                },
              },
              ctx,
            );
            return { ...result, version };
          }),
        // Built from the saved manuscript: the page names a note and its question, never the text to send.
        discuss: ({ id, note: noteId, question }, ctx) =>
          withEditor(ctx, 120000, noReply, async (complete) => {
            const thread = await threadOf(id, noteId, ctx);
            if (!thread || unanswered(thread.note.replies) !== question) return noReply(threadChanged);
            return respond(thread.input, complete);
          }),
        recheck: ({ id, note: noteId }, ctx) => {
          const fail = (why: string) => ({ ...noReply(why), verdict: "" as const });
          return withEditor<RecheckResult>(ctx, 120000, fail, async (complete) => {
            const thread = await threadOf(id, noteId, ctx);
            return thread ? recheck(thread.input, complete) : fail(threadChanged);
          });
        },
        versions: ({ id }, ctx) => store.versions({ person, id }, ctx),
        version: ({ id, version }, ctx) => store.version({ person, id, version }, ctx),
        keep: async ({ id, revision }, ctx) => {
          const book = await store.open({ person, id }, ctx);
          if (!book || book.entry.archived || book.entry.revision !== revision) return null;
          return store.keep({ person, id, body: book.body, kind: "saved", about: null }, ctx);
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
