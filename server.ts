import {
  and,
  arr,
  BACKGROUND_CONTEXT,
  callerKeyOf,
  contribute,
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
  num,
  obj,
  opt,
  PersonId,
  type PiRoamPrincipal,
  queries,
  query,
  type Static,
  str,
  uuidv7,
} from "@earendil-works/pi-roam/v1";
import { readFile } from "node:fs/promises";
import { pluginFile } from "@earendil-works/chord/plugins";
import { Http, OwnerAccess, ServerRuntime, thingServer } from "@earendil-works/pi-roam/v1/server";
import { faces, fontPath } from "./type.ts";
import { marginalia } from "./plugin.ts";
import {
  createFields,
  FolderView,
  LinkView,
  modelFields,
  useFields,
  editFields,
  saveFields,
  Entry,
  Id,
  Library,
  Manuscript,
  messages,
  ModelRef,
  UseView,
  VersionReview,
  VersionView,
} from "./contract.ts";

import { type Complete, evaluate, recheck, recheckAll, respond } from "./editorial.ts";
import { cleanBrief, noReply, type RecheckResult, textAt, threadInput, unanswered } from "./conversation.ts";
import {
  docOf,
  earlierNotes,
  followLimit,
  importedVersion,
  revisedNotes,
  textOf,
  titleOf,
  type Version,
} from "./revision.ts";
import type { Note } from "./editor.ts";
import { askModel, listModels, ModelError } from "./model-cli.ts";
import {
  type Activity,
  addSpent,
  defaultModel,
  keyOf,
  type Model,
  modelName,
  nothingSpent,
  type Spent,
  type Use,
} from "./engine.ts";
import {
  createText,
  DiskError,
  findMoved,
  folderAt,
  isInside,
  listMarkdown,
  MissingFile,
  readText,
  replaceText,
  resolveIn,
  stampNow,
  stemOf,
} from "./disk.ts";
import { backgroundOf, capture, failure, type Read, staleReview } from "./review.ts";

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
/** The model a person picked last. */
const Choices = marginalia.table("choices", {
  version: 1,
  columns: { person: PersonId, provider: str(), model: str() },
  key: ["person"],
});
/** One row per review, question or check: what its calls used. Never the text. */
const Uses = marginalia.table("uses", {
  version: 1,
  columns: {
    person: PersonId,
    use: str(),
    at: EpochMs,
    kind: str(),
    manuscript: str(),
    provider: str(),
    model: str(),
    calls: int(),
    unfinished: int(),
    input: int(),
    output: int(),
    cost: num(),
  },
  key: ["person", "use"],
});
/** Folders on this device a person opened. Files are only read and written inside them. */
const Folders = marginalia.table("folders", {
  version: 1,
  columns: { person: PersonId, folder: str(), path: str() },
  key: ["person", "folder"],
});
/** The file each manuscript drafts: where it is, and which file that is when it is renamed. */
const Links = marginalia.table("links", {
  version: 1,
  columns: { person: PersonId, id: str(), path: str(), ident: str(), unsaved: bool() },
  key: ["person", "id"],
});
const Store = marginalia.local("store", {
  version: 1,
  params: {},
  members: {
    entries: queries(Entry, { mine: obj({ person: PersonId }) }),
    folders: queries(FolderView, { mine: obj({ person: PersonId }) }),
    links: queries(LinkView, { mine: obj({ person: PersonId }) }),
    addFolder: method(obj({ person: PersonId, path: str() })),
    dropFolder: method(obj({ person: PersonId, folder: str() })),
    link: method(obj({ person: PersonId, id: str(), path: str(), ident: str() })),
    unlink: method(obj({ person: PersonId, id: str() })),
    /** The link of a manuscript, or of a path. */
    linkOf: method(
      obj({ person: PersonId, id: opt(str()), path: opt(str()), ident: opt(str()) }),
      nullable(obj({ id: str(), path: str(), ident: str() })),
    ),
    foldersNow: method(obj({ person: PersonId }), arr(FolderView)),
    create: method(obj({ person: PersonId, ...createFields }), Entry),
    open: method(obj({ person: PersonId, id: Id }), nullable(Manuscript)),
    save: method(obj({ person: PersonId, ...saveFields }), nullable(Entry)),
    edit: method(obj({ person: PersonId, ...editFields }), nullable(Entry)),
    keep: method(
      obj({ person: PersonId, id: Id, body: str(), about: nullable(VersionReview), kind: str() }),
      VersionView,
    ),
    choice: method(obj({ person: PersonId }), nullable(ModelRef)),
    choose: method(obj({ person: PersonId, ...modelFields })),
    spend: method(obj({ person: PersonId, ...useFields })),
    usage: method(
      obj({ person: PersonId, since: EpochMs }),
      obj({ totals: arr(UseView), recent: arr(UseView) }),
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
const fontFiles = new Set<string>(faces.map((f) => f.file));
export default defineFacet((host) => {
  // Pi's page takes fonts only from Pi itself. They are open fonts and the same for everyone, so no sign-in.
  contribute(host, marginalia.id("fonts"), (self) =>
    self.contribute(Http, {
      routes: {
        [`GET ${fontPath}/:file`]: {
          public: true,
          handler: async (request) => {
            const { file = "" } = request.params;
            if (!fontFiles.has(file)) return { kind: "error", status: 404 };
            const bytes = await readFile(pluginFile(`fonts/${file}`));
            return {
              kind: "bytes",
              mime: "font/woff2",
              size: bytes.length,
              inline: true,
              read: async (offset, length) => bytes.subarray(offset, offset + length),
              headers: { "Cache-Control": "public, max-age=31536000, immutable" },
            };
          },
        },
      },
    }),
  );
  host.serve(Store, (_, self) => {
    const books = self.table(Book),
      versions = self.table(Versions),
      texts = self.table(VersionTexts),
      choices = self.table(Choices),
      uses = self.table(Uses),
      folders = self.table(Folders),
      links = self.table(Links);
    return {
      entries: self.queries(
        books,
        {
          map: metadata,
          reads: ["id", "title", "collection", "favourite", "archived", "revision", "modified"],
        },
        { mine: ({ person }) => query(Book).where((r) => eq(r.person, person)) },
      ),
      folders: self.queries(
        folders,
        { map: ({ folder, path }) => ({ folder, path }), reads: ["folder", "path"] },
        { mine: ({ person }) => query(Folders).where((r) => eq(r.person, person)) },
      ),
      links: self.queries(
        links,
        { map: ({ id, path, unsaved }) => ({ id, path, unsaved }), reads: ["id", "path", "unsaved"] },
        { mine: ({ person }) => query(Links).where((r) => eq(r.person, person)) },
      ),
      addFolder: ({ person, path }, ctx) =>
        self.tx(async (tx) => {
          for await (const row of tx.rows(
            folders,
            query(Folders).where((r) => eq(r.person, person)),
          ))
            if (row.path === path) return null;
          tx.put(folders, { person, folder: uuidv7(), path });
          return null;
        }, ctx),
      dropFolder: ({ person, folder }, ctx) =>
        self.tx(async (tx) => {
          tx.delete(folders, { person, folder });
          return null;
        }, ctx),
      foldersNow: ({ person }, ctx) =>
        self.tx(async (tx) => {
          const found: { folder: string; path: string }[] = [];
          for await (const { folder, path } of tx.rows(
            folders,
            query(Folders).where((r) => eq(r.person, person)),
          ))
            found.push({ folder, path });
          return found;
        }, ctx),
      link: ({ person, id, path, ident }, ctx) =>
        self.tx(async (tx) => {
          const before = await tx.get(links, { person, id });
          tx.put(links, { person, id, path, ident, unsaved: before?.unsaved ?? false });
          return null;
        }, ctx),
      unlink: ({ person, id }, ctx) =>
        self.tx(async (tx) => {
          tx.delete(links, { person, id });
          return null;
        }, ctx),
      linkOf: ({ person, id, path, ident }, ctx) =>
        self.tx(async (tx) => {
          for await (const row of tx.rows(
            links,
            query(Links).where((r) => eq(r.person, person)),
          ))
            if (row.id === id || row.path === path || row.ident === ident)
              return { id: row.id, path: row.path, ident: row.ident };
          return null;
        }, ctx),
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
          const link = await tx.get(links, { person, id }),
            unsaved = JSON.parse(body).unsaved === true;
          if (link && link.unsaved !== unsaved) tx.put(links, { ...link, unsaved });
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
          const about = { kind: kind as Version["kind"], words: wordsIn(body), review };
          tx.put(versions, { person, id, version, at, about: JSON.stringify(about) });
          tx.put(texts, { person, id, version, body: JSON.stringify({ name, raw, doc, brief, notes: [] }) });
          return { version, at, ...about };
        }, ctx),
      choice: ({ person }, ctx) =>
        self.tx(async (tx) => {
          const row = await tx.get(choices, { person });
          return row ? { provider: row.provider, id: row.model } : null;
        }, ctx),
      choose: ({ person, provider, id }, ctx) =>
        self.tx(async (tx) => {
          tx.put(choices, { person, provider, model: id });
          return null;
        }, ctx),
      spend: ({ person, id, actions: _one, ...used }, ctx) =>
        self.tx(async (tx) => {
          tx.put(uses, { person, use: uuidv7(), model: id, ...used });
          return null;
        }, ctx),
      usage: ({ person, since }, ctx) =>
        self.tx(async (tx) => {
          const totals = new Map<string, Use>();
          const recent: Use[] = [];
          for await (const { person: _person, use: _use, model, ...row } of tx.rows(
            uses,
            query(Uses)
              .where((r) => eq(r.person, person))
              .orderBy((r) => r.use, "desc"),
          )) {
            if (row.at < since) break;
            const use: Use = { ...row, id: model, kind: row.kind as Activity, actions: 1 };
            if (recent.length < 20) recent.push(use);
            const key = JSON.stringify([use.provider, use.id, use.manuscript, use.kind]);
            const sum = totals.get(key);
            if (sum) {
              addSpent(sum, use);
              sum.actions++;
            } else totals.set(key, { ...use });
          }
          return { totals: [...totals.values()], recent } as {
            totals: Static<typeof UseView>[];
            recent: Static<typeof UseView>[];
          };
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
          // With a file, the Markdown it was read from moves on with each save; its first text is stored instead.
          const stored = found.some((v) => ["import", "opened", "file"].includes(v.kind));
          if (raw.trim() && !stored)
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
  // Signing in or out of a provider shows within a minute.
  let listed: { at: number; models: Promise<Model[]> } | undefined;
  const modelsOn = (home: string) => {
    if (!listed || Date.now() - listed.at > 60000) {
      const models = listModels(home, AbortSignal.timeout(15000));
      listed = { at: Date.now(), models };
      models.catch(() => (listed = undefined));
    }
    return listed.models;
  };
  thingServer(host, Library, {
    implement: ({ caller, self }) => {
      if (caller.kind !== "person") throw forbidden("Personal library");
      const person = caller.person,
        store = self.get(Store, {});
      const runtime = self.registry(ServerRuntime);
      /** An open note with what a question about it sends, from the saved manuscript. */
      const titleNow = async ({ entry, body }: Manuscript, ctx: Ctx<PiRoamPrincipal>) => {
        const link = await store.linkOf({ person, id: entry.id }, ctx);
        return titleOf(JSON.parse(body).raw, link ? stemOf(link.path) : entry.title);
      };
      const threadOf = async (id: string, noteId: number, ctx: Ctx<PiRoamPrincipal>, checking = false) => {
        const book = await store.open({ person, id }, ctx);
        if (!book || book.entry.archived) return undefined;
        const draft = JSON.parse(book.body);
        const note = draft.notes.find((n: { id: number }) => n.id === noteId);
        if (!note || note.closed) return undefined;
        const title = await titleNow(book, ctx);
        const whole = draft.nearbyOnly !== true;
        const options = { title, whole, checking };
        return { note, input: threadInput(docOf(book.body), note, cleanBrief(draft.brief), options) };
      };
      const isOwner = async (ctx: Ctx<PiRoamPrincipal>) =>
        await ctx.get(OwnerAccess, { callerKey: callerKeyOf(caller) });
      /** Work on the machine's files: for an owner alone, as the folder may be any on this device. */
      async function onDisk<T>(
        ctx: Ctx<PiRoamPrincipal>,
        fail: (why: string) => T,
        work: () => Promise<T>,
      ): Promise<T> {
        if (!(await isOwner(ctx)).owner.value) return fail("Only a Pi owner can open files on this device.");
        try {
          return await work();
        } catch (e) {
          if (e instanceof DiskError) return fail(e.message);
          throw e;
        }
      }
      const rootOf = async (folder: string, ctx: Ctx<PiRoamPrincipal>) => {
        const found = (await store.foldersNow({ person }, ctx)).find((f) => f.folder === folder);
        if (!found) throw new DiskError("This folder is no longer open.");
        return found.path;
      };
      /** The open folder a file is in; none: the file is not ours to touch. */
      const rootAround = async (path: string, ctx: Ctx<PiRoamPrincipal>) =>
        (await store.foldersNow({ person }, ctx)).find((f) => isInside(f.path, path))?.path;
      const isMissing = (path: string) =>
        stampNow(path).then(
          () => false,
          (e) => e instanceof MissingFile,
        );
      const hasFirstCopy = async (id: string, ctx: Ctx<PiRoamPrincipal>) =>
        (await store.versions({ person, id }, ctx)).some((v) => v.kind === "import" && v.at > 0);
      /** One request to the editor at a time, for an owner (it uses their local sign-ins), within `ms`. */
      async function withEditor<T>(
        ctx: Ctx<PiRoamPrincipal>,
        { model, kind, manuscript, ms }: { model: Model; kind: Activity; manuscript: string; ms: number },
        fail: (why: string) => T,
        work: (complete: Complete, signal: AbortSignal, spent: Spent) => Promise<T>,
      ): Promise<T> {
        const access = await isOwner(ctx);
        if (!access.owner.value)
          return fail("Only a Pi owner can ask the editor, as it uses the owner's sign-ins.");
        if (reviewing.has(person)) return fail("The editor is still busy. Try again in a moment.");
        reviewing.add(person);
        const stop = new AbortController();
        const signal = AbortSignal.any([
          stop.signal,
          AbortSignal.timeout(ms),
          ...(ctx.abortSignal ? [ctx.abortSignal] : []),
        ]);
        const spent = nothingSpent();
        const running = new Set<Promise<unknown>>();
        try {
          const known = await modelsOn(runtime.value.home);
          if (!known.some((m) => keyOf(m) === keyOf(model)))
            return fail(`Your Pi CLI is not signed in for ${modelName(model.id)}. Choose another model.`);
          const result = await work(
            (policy, input, careful) => {
              if (!access.owner.value) throw Error("No longer an owner");
              const { home } = runtime.value;
              const spend = (used: Spent) => void addSpent(spent, used);
              const call = askModel({ home, model, signal, spend }, policy, input, careful);
              const done = call.catch(() => {}).finally(() => running.delete(done));
              running.add(done);
              return call;
            },
            signal,
            spent,
          );
          signal.throwIfAborted();
          return result;
        } catch (e) {
          return fail(
            signal.aborted
              ? "The editor took too long or was stopped. Nothing was added."
              : e instanceof ModelError
                ? `${modelName(model.id)} gave no answer: ${e.message}`
                : `${modelName(model.id)} is unavailable. Check your local Pi CLI and its sign-in, then try again.`,
          );
        } finally {
          // One of two parallel readings may still run when the other failed.
          stop.abort();
          await Promise.all(running);
          reviewing.delete(person);
          // Counted also when the person stopped it: their own call is over by then.
          if (spent.calls)
            await store
              .spend(
                { person, ...model, kind, manuscript, at: epochNow(), actions: 1, ...spent },
                BACKGROUND_CONTEXT,
              )
              .catch((e: unknown) => console.error("marginalia: usage not recorded", e));
        }
      }
      return {
        review: ({ model, id, revision, range, passages, focus, question, followUp, compare }, ctx) =>
          withEditor(
            ctx,
            { model, kind: "review", manuscript: id, ms: 240000 },
            failure,
            async (complete, signal, spent) => {
              const current = async () => {
                const book = await store.open({ person, id }, ctx);
                return book && !book.entry.archived && book.entry.revision === revision ? book : undefined;
              };
              const book = await current();
              if (!book) return failure(staleReview);
              const draft = JSON.parse(book.body),
                doc = docOf(book.body);
              const { anchors, blocks } = capture(doc, range);
              const texts = anchors.map((a) => a.original);
              if (texts.length !== passages.length || texts.some((t, i) => t !== passages[i]))
                return failure(staleReview);
              let previous: Read | undefined;
              if (compare !== null) {
                const body = range ? null : await store.version({ person, id, version: compare }, ctx);
                if (!body) return failure("That earlier version is not available for this review.");
                try {
                  const read = capture(docOf(body), null);
                  previous = { texts: read.anchors.map((a) => a.original), blocks: read.blocks };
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
                {
                  title: await titleNow(book, ctx),
                  blocks,
                  brief: cleanBrief(draft.brief),
                  earlier: earlierNotes(doc, draft.notes, range),
                  previous,
                  background: range && !draft.nearbyOnly ? backgroundOf(doc, [range]) : undefined,
                },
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
                    model: modelName(model.id),
                    cost: spent.cost,
                  },
                },
                ctx,
              );
              return { ...result, version, cost: spent.cost };
            },
          ),
        // Built from the saved manuscript: the page names a note and its question, never the text to send.
        discuss: ({ model, id, note: noteId, question }, ctx) =>
          withEditor(ctx, { model, kind: "reply", manuscript: id, ms: 200000 }, noReply, async (complete) => {
            const thread = await threadOf(id, noteId, ctx);
            if (!thread || unanswered(thread.note.replies) !== question) return noReply(threadChanged);
            return respond(thread.input, complete);
          }),
        recheck: ({ model, id, note: noteId }, ctx) => {
          const fail = (why: string) => ({ ...noReply(why), verdict: "" as const });
          return withEditor<RecheckResult>(
            ctx,
            { model, kind: "check", manuscript: id, ms: 200000 },
            fail,
            async (complete) => {
              const thread = await threadOf(id, noteId, ctx, true);
              return thread ? recheck(thread.input, complete) : fail(threadChanged);
            },
          );
        },
        recheckAll: ({ model, id }, ctx) => {
          const fail = (error: string) => ({ error, followUps: [] });
          return withEditor(
            ctx,
            { model, kind: "check", manuscript: id, ms: 240000 },
            fail,
            async (complete) => {
              const book = await store.open({ person, id }, ctx);
              if (!book || book.entry.archived) return fail(threadChanged);
              const { notes, brief, nearbyOnly } = JSON.parse(book.body),
                doc = docOf(book.body);
              const revised = revisedNotes<Note>(notes, (n) => textAt(doc, n)).slice(0, followLimit);
              if (!revised.length) return fail(threadChanged);
              const threads = revised.map((n) => ({
                note: n.id,
                ...threadInput(doc, n, undefined, { limit: 3000, nearby: nearbyOnly === true }),
              }));
              const marks = revised.flatMap((n) =>
                n.detached ? [] : [{ from: n.from, to: n.to, note: n.id }],
              );
              return recheckAll(
                threads,
                {
                  title: await titleNow(book, ctx),
                  brief: cleanBrief(brief),
                  background: nearbyOnly ? undefined : backgroundOf(doc, marks),
                },
                complete,
              );
            },
          );
        },
        engine: async (_, ctx) => {
          const model = (await store.choice({ person }, ctx)) ?? defaultModel;
          if (!(await isOwner(ctx)).owner.value)
            return { model, models: [], error: "Only a Pi owner can ask the editor." };
          try {
            return { model, models: await modelsOn(runtime.value.home), error: "" };
          } catch {
            return { model, models: [], error: "The local Pi CLI could not list its models." };
          }
        },
        choose: async (model, ctx) => {
          if (!(await isOwner(ctx)).owner.value) return false;
          if (!(await modelsOn(runtime.value.home)).some((m) => keyOf(m) === keyOf(model))) return false;
          await store.choose({ person, ...model }, ctx);
          return true;
        },
        usage: ({ since }, ctx) => store.usage({ person, since }, ctx),
        folders: () => self.list("folders", [[store.folders.mine, { person }]]).value,
        links: () => self.list("links", [[store.links.mine, { person }]]).value,
        openFolder: ({ path }, ctx) =>
          onDisk(
            ctx,
            (error) => ({ error }),
            async () => {
              await store.addFolder({ person, path: await folderAt(path) }, ctx);
              return { error: "" };
            },
          ),
        // The files and their drafts stay as they are.
        closeFolder: ({ folder }, ctx) => store.dropFolder({ person, folder }, ctx),
        files: ({ folder }, ctx) =>
          onDisk(
            ctx,
            (error) => ({ error, files: [], more: false }),
            async () => ({
              error: "",
              ...(await listMarkdown(await rootOf(folder, ctx))),
            }),
          ),
        openFile: ({ folder, file }, ctx) =>
          onDisk(
            ctx,
            (error) => ({ error, manuscript: null }),
            async () => {
              const path = await resolveIn(await rootOf(folder, ctx), file);
              const disk = await readText(path);
              let link = await store.linkOf({ person, path }, ctx);
              if (!link) {
                // Known under another name, and gone from there: it was renamed.
                const known = await store.linkOf({ person, ident: disk.ident }, ctx);
                if (known && (await isMissing(known.path))) {
                  await store.link({ person, id: known.id, path, ident: disk.ident }, ctx);
                  link = known;
                }
              }
              const book = link && (await store.open({ person, id: link.id }, ctx));
              if (book?.entry.archived) {
                await store.edit({ person, ...book.entry, archived: false }, ctx);
                return { error: "", manuscript: await store.open({ person, id: book.entry.id }, ctx) };
              }
              if (book) return { error: "", manuscript: book };
              const name = path.slice(path.lastIndexOf("/") + 1);
              const body = JSON.stringify({ name, raw: disk.text, notes: [] });
              const entry = await store.create(
                { person, title: stemOf(path).slice(0, 160) || "Untitled", collection: "", body },
                ctx,
              );
              await store.link({ person, id: entry.id, path, ident: disk.ident }, ctx);
              await store.keep({ person, id: entry.id, body, kind: "opened", about: null }, ctx);
              return { error: "", manuscript: { entry, body } };
            },
          ),
        peekFile: ({ id, stamp }, ctx) => {
          const only = (kind: "same" | "missing" | "closed" | "failed", error = "") => ({
            kind,
            text: "",
            stamp: "",
            error,
          });
          return onDisk(
            ctx,
            (error) => only("failed", error),
            async () => {
              const link = await store.linkOf({ person, id }, ctx);
              if (!link) return only("closed");
              const root = await rootAround(link.path, ctx);
              if (!root) return only("closed");
              try {
                if (stamp && (await stampNow(link.path)) === stamp) return only("same");
                const { ident, ...disk } = await readText(link.path);
                if (ident !== link.ident) await store.link({ person, id, path: link.path, ident }, ctx);
                return { kind: "changed" as const, text: disk.text, stamp: disk.stamp, error: "" };
              } catch (e) {
                if (!(e instanceof MissingFile)) throw e;
                const book = await store.open({ person, id }, ctx);
                const path = book && (await findMoved(root, link.ident, JSON.parse(book.body).raw));
                // Another manuscript may already draft the file found.
                if (!path || (await store.linkOf({ person, path }, ctx))) return only("missing");
                const disk = await readText(path);
                await store.link({ person, id, path, ident: disk.ident }, ctx);
                return { kind: "changed" as const, text: disk.text, stamp: disk.stamp, error: "" };
              }
            },
          );
        },
        saveFile: ({ id, expected, text }, ctx) => {
          const only = (kind: "missing" | "failed", error: string) => ({ kind, text: "", stamp: "", error });
          return onDisk(
            ctx,
            (error) => only("failed", error),
            async () => {
              const link = await store.linkOf({ person, id }, ctx);
              if (!link || !(await rootAround(link.path, ctx)))
                return only("failed", "Its folder isn't open in Marginalia, so the file was left alone.");
              const { path } = link;
              let done;
              try {
                done =
                  expected === null ? await createText(path, text) : await replaceText(path, expected, text);
              } catch (e) {
                if (e instanceof MissingFile) return only("missing", e.message);
                throw e;
              }
              if (done.kind === "conflict")
                return { kind: "conflict" as const, text: done.disk.text, stamp: done.disk.stamp, error: "" };
              await store.link({ person, id, path, ident: done.ident }, ctx);
              // Both what the file says now and anything it said that no other copy has.
              const book = await store.open({ person, id }, ctx);
              const { name = "", raw = "", brief } = book ? JSON.parse(book.body) : {};
              const copy = (said: string, kind: "file" | "replaced") =>
                store.keep(
                  {
                    person,
                    id,
                    body: JSON.stringify({ name, raw: said, brief, notes: [] }),
                    kind,
                    about: null,
                  },
                  ctx,
                );
              if (expected !== null && expected !== raw) await copy(expected, "replaced");
              await copy(text, "file");
              return { kind: "saved" as const, text: "", stamp: done.stamp, error: "" };
            },
          );
        },
        placeFile: ({ id, folder, file, text }, ctx) =>
          onDisk(
            ctx,
            (error) => ({ error }),
            async () => {
              const book = await store.open({ person, id }, ctx);
              if (!book || book.entry.archived || (await store.linkOf({ person, id }, ctx)))
                return { error: "This manuscript already has a file." };
              const path = await resolveIn(await rootOf(folder, ctx), file);
              const done = await createText(path, text);
              if (done.kind === "conflict")
                return { error: "A file with this name is already there. Choose another name." };
              if (JSON.parse(book.body).raw.trim() && !(await hasFirstCopy(id, ctx)))
                await store.keep(
                  {
                    person,
                    id,
                    body: JSON.stringify({ ...JSON.parse(book.body), doc: undefined }),
                    kind: "import",
                    about: null,
                  },
                  ctx,
                );
              await store.link({ person, id, path, ident: done.ident }, ctx);
              return { error: "" };
            },
          ),
        unlinkFile: ({ id }, ctx) => store.unlink({ person, id }, ctx),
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
