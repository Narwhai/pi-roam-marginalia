import { bool, type EpochMs, str, withAbortSignal } from "@earendil-works/pi-roam/v1";
import { type Held, plugin, useAction, useHost, slotOf, usePageSlot } from "@earendil-works/pi-roam/v1/web";
import { useState, useRef, useEffect } from "react";
import { type Entry, Library, type Manuscript } from "./contract.ts";
import { noReply } from "./conversation.ts";
import type { Version } from "./revision.ts";
import { failure, staleReview } from "./review.ts";
import { Autosave } from "./autosave.ts";
import { defaultModel, type Model, type Usage } from "./engine.ts";
import { EnginePanel, type Engine } from "./engine-ui.tsx";
import { Desk, Sheet } from "./desk.tsx";
import s from "./library.module.css";

type Hold = Held<typeof Library.contract, readonly ["entries"]>;
type Props = { held: Hold; access: NonNullable<Hold["can"]["write"]>; rows: readonly Entry[] };
const web = plugin("roman.marginalia");
const collapsed = web.pageSlot<boolean>("collapsed", {
  initial: false,
  stored: { version: 1, schema: bool() },
});
const last = web.pageSlot<string>("last", { initial: "", stored: { version: 1, schema: str() } });
const recovery = web.pageSlot<string>("recovery", {
  initial: "",
  stored: { version: 1, schema: str(), evict: "last" },
});
type Form = { kind: "new"; raw: string; title: string } | { kind: "edit"; entry: Entry };
const drafts = (name: string, raw: string) => JSON.stringify({ name, raw, notes: [] });
function SidebarIcon() {
  return (
    <svg
      aria-hidden="true"
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.65"
    >
      <rect x="3" y="4" width="18" height="16" rx="3" />
      <path d="M10 4v16" />
    </svg>
  );
}

export function LibraryApp({ held, access, rows }: Props) {
  const host = useHost(),
    action = useAction(held);
  const [closed, setClosed] = usePageSlot(collapsed);
  const [drawer, setDrawer] = useState(false);
  const [filter, filterBy] = useState<"all" | "stars" | "archive">("all");
  const [query, search] = useState("");
  const [form, showForm] = useState<Form | null>(null);
  const [opened, setOpened] = useState<Autosave | null>(null);
  const [error, warn] = useState("");
  const [busy, working] = useState(false);
  const [, update] = useState(0);
  const [version, bump] = useState(0);
  const current = useRef<Autosave | null>(null),
    lock = useRef(false),
    input = useRef<HTMLInputElement>(null);
  const active = opened?.entry;
  const [engineOpen, showEngine] = useState(false);
  const [engine, setEngine] = useState<Omit<Engine, "choose">>({ model: defaultModel });
  useEffect(() => {
    void action
      .overlap((ctx) => access.engine({}, ctx))
      .then((r) =>
        setEngine(
          r.kind === "failed"
            ? { model: defaultModel, models: [], error: r.error }
            : { model: r.value.model, models: r.value.models, error: r.value.error || undefined },
        ),
      );
  }, []);
  const choose = async (model: Model) => {
    setEngine((now) => ({ ...now, model, error: undefined }));
    const r = await action.overlap((ctx) => access.choose(model, ctx));
    if (r.kind === "failed" || !r.value)
      setEngine((now) => ({ ...now, error: "This choice could not be saved: it lasts until you reload." }));
  };
  const lastId = slotOf(host, last);
  const archived = rows.filter((e) => e.archived).length;
  const conflict = opened?.state === "Conflict";
  const stale =
    opened?.state === "Saved to Pi" &&
    rows.some((r) => r.id === active?.id && r.revision !== active.revision);
  function mount(book: Manuscript | null) {
    if (!book) {
      current.current = null;
      setOpened(null);
      lastId.remove();
      return;
    }
    const id = book.entry.id;
    const queue = new Autosave(
      book,
      slotOf(host, recovery, id),
      async (revision, body) => {
        const r = await action.overlap((ctx) => access.save({ id, revision, body }, ctx));
        if (r.kind === "failed") throw Error(r.error);
        return r.value;
      },
      () => {
        if (current.current === queue) update((n) => n + 1);
      },
    );
    current.current = queue;
    setOpened(queue);
    bump((v) => v + 1);
    lastId.set(id);
    if (queue.state === "Save failed") void queue.flush();
  }
  // Switching, archiving or creating must not lose in-flight edits.
  async function run(fn: () => Promise<void>, skipFlush = false) {
    if (lock.current) return;
    lock.current = true;
    working(true);
    warn("");
    try {
      if (!skipFlush && current.current && !(await current.current.flush())) {
        showForm(null);
        setDrawer(false);
        return;
      }
      await fn();
    } catch (e) {
      warn(e instanceof Error ? e.message : String(e));
    } finally {
      lock.current = false;
      working(false);
    }
  }
  async function openBook(id: string, discard = false) {
    const r = await action.overlap((ctx) => access.open({ id }, ctx));
    if (r.kind === "failed") throw Error(r.error);
    if (discard) current.current?.discard();
    mount(r.value && !r.value.entry.archived ? r.value : null);
    setDrawer(false);
  }
  const booted = useRef(false);
  useEffect(() => {
    if (booted.current) return;
    booted.current = true;
    const target =
      rows.find((r) => r.id === lastId.read() && !r.archived) ??
      rows.filter((r) => !r.archived).sort((a, b) => b.modified - a.modified)[0];
    if (target) void run(() => openBook(target.id));
  }, []);
  useEffect(() => {
    function unload(e: BeforeUnloadEvent) {
      if (current.current && current.current.state !== "Saved to Pi") {
        e.preventDefault();
        e.returnValue = true;
      }
    }
    function key(e: KeyboardEvent) {
      if (e.key === "Escape") setDrawer(false);
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s" && current.current) {
        e.preventDefault();
        void current.current.flush();
      }
    }
    window.addEventListener("keydown", key);
    window.addEventListener("beforeunload", unload);
    return () => {
      window.removeEventListener("keydown", key);
      window.removeEventListener("beforeunload", unload);
      if (current.current?.state === "Saving…") void current.current.flush();
    };
  }, []);
  function reset() {
    showForm(null);
    search("");
    filterBy("all");
    setDrawer(false);
  }
  async function create(title: string, collection: string, body: string) {
    const r = await action.overlap((ctx) => access.create({ title, collection, body }, ctx));
    if (r.kind === "failed") throw Error(r.error);
    mount({ entry: r.value, body });
    reset();
  }
  async function change(
    entry: Entry,
    patch: Partial<Pick<Entry, "title" | "collection" | "archived" | "favourite">>,
  ) {
    const selected = current.current?.entry.id === entry.id;
    const base = selected ? current.current!.entry : entry;
    const { title, collection, archived, favourite, revision, id } = { ...base, ...patch };
    const r = await action.overlap((ctx) =>
      access.edit({ id, title, collection, archived, favourite, revision }, ctx),
    );
    if (r.kind === "failed") throw Error(r.error);
    if (!r.value) throw Error("This manuscript changed elsewhere. Reopen it before continuing.");
    if (selected && current.current) current.current.entry = r.value;
    if (archived && selected) mount(null);
    if (entry.archived && patch.archived === false) {
      await openBook(id);
      reset();
    }
    showForm(null);
  }
  async function importFile(file: File) {
    try {
      if (file.size > 300000) throw Error("Choose a Markdown file under 300 KB.");
      const raw = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(await file.arrayBuffer());
      if (raw.includes("\0")) throw Error("Choose a UTF-8 text file.");
      showForm({ kind: "new", raw, title: file.name.replace(/\.(md|markdown|txt)$/i, "").slice(0, 160) });
    } catch (e) {
      warn(String(e));
    }
  }
  const groupNames = [...new Set(rows.map((e) => e.collection).filter(Boolean))].sort();
  const shown = rows
    .filter(
      (r) =>
        (filter === "archive") === r.archived &&
        (filter !== "stars" || r.favourite) &&
        `${r.title} ${r.collection}`.toLowerCase().includes(query.trim().toLowerCase()),
    )
    .sort((a, b) => b.modified - a.modified);
  const groups = ["", ...groupNames]
    .map((name) => ({ name, books: shown.filter((e) => e.collection === name) }))
    .filter((group) => group.books.length);
  const newBook = () => {
    warn("");
    showForm({ kind: "new", title: "", raw: "" });
  };
  const importButton = <button onClick={() => input.current?.click()}>Import .md</button>;
  const toggle = (
    <button
      title="Toggle library"
      aria-label="Toggle library"
      className={s.toggle}
      onClick={() => {
        if (matchMedia("(max-width: 960px)").matches) setDrawer(true);
        else setClosed(!closed);
      }}
    >
      <SidebarIcon />
    </button>
  );
  const header = (
    <>
      {toggle}
      <button
        className={s.title}
        title="Rename or organise manuscript"
        onClick={() => active && showForm({ kind: "edit", entry: active })}
      >
        {active?.title}
      </button>
      {active && (
        <button
          aria-label={active.favourite ? "Remove from favourites" : "Add to favourites"}
          className={s.star}
          onClick={() => void run(() => change(active, { favourite: !active.favourite }))}
        >
          {active.favourite ? "★" : "☆"}
        </button>
      )}
      <div className={s.quick}>
        <button onClick={newBook}>New</button>
        {importButton}
      </div>
    </>
  );
  return (
    <div className={s.shell} data-closed={closed} data-drawer={drawer}>
      <input
        ref={input}
        type="file"
        accept=".md,.markdown,.txt"
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) void importFile(file);
        }}
      />
      {drawer && <button aria-label="Close library" className={s.scrim} onClick={() => setDrawer(false)} />}
      <nav inert={busy} className={s.sidebar} aria-label="Manuscript library">
        <div className={s.brand}>
          <span>Marginalia</span>
          <button
            aria-label="Collapse library"
            onClick={() => {
              setClosed(true);
              setDrawer(false);
            }}
          >
            <SidebarIcon />
          </button>
        </div>
        <button className={s.primary} onClick={newBook}>
          ＋ New manuscript
        </button>
        <input
          type="search"
          aria-label="Search library"
          placeholder="Search library…"
          value={query}
          onChange={(e) => search(e.target.value)}
        />
        <div className={s.filters}>
          {(
            [
              ["all", "Library"],
              ["stars", "Favourites"],
              ["archive", "Archive"],
            ] as const
          ).map(([key, label]) => (
            <button key={key} aria-pressed={filter === key} onClick={() => filterBy(key)}>
              {label}
              {key === "archive" && archived ? ` (${archived})` : ""}
            </button>
          ))}
        </div>
        <div className={s.books}>
          {!groups.length && (
            <p>
              {query
                ? "No matching manuscripts."
                : filter === "archive"
                  ? "Nothing archived."
                  : filter === "stars"
                    ? "Star a manuscript to find it here."
                    : "No manuscripts yet."}
            </p>
          )}
          {groups.map(({ name, books }) => (
            <section key={name}>
              <h3>{name || "Manuscripts"}</h3>
              {books.map((e) => (
                <div key={e.id} data-picked={active?.id === e.id}>
                  <button
                    className={s.row}
                    aria-current={active?.id === e.id ? "page" : undefined}
                    onClick={() =>
                      e.archived ? showForm({ kind: "edit", entry: e }) : void run(() => openBook(e.id))
                    }
                  >
                    <strong>
                      {e.favourite ? "★ " : ""}
                      {e.title}
                    </strong>
                    <small>
                      {new Date(e.modified).toLocaleDateString(undefined, {
                        month: "short",
                        day: "numeric",
                        year: "numeric",
                      })}
                    </small>
                  </button>
                  <button
                    aria-label={`${e.archived ? "Restore" : "Manage"} ${e.title}`}
                    className={s.more}
                    onClick={() =>
                      e.archived
                        ? void run(() => change(e, { archived: false }))
                        : showForm({ kind: "edit", entry: e })
                    }
                  >
                    {e.archived ? "Restore" : "•••"}
                  </button>
                </div>
              ))}
            </section>
          ))}
        </div>
        <div className={s.bottom}>
          {importButton}
          <button onClick={() => showEngine(true)}>Model & usage</button>
        </div>
      </nav>
      <main className={s.main} inert={busy}>
        {error && !form && (
          <div className={s.notice} role="alert">
            {error}
            <button onClick={() => warn("")}>Dismiss</button>
          </div>
        )}
        {opened && active && (conflict || stale || opened.state === "Save failed") && (
          <div className={s.notice} role="alert">
            {stale
              ? "A newer revision is available."
              : conflict
                ? "Another copy changed. Your edits have not overwritten it."
                : "Not saved. Retry or export a copy."}
            {opened.state === "Save failed" && <button onClick={() => void opened.flush()}>Retry</button>}
            {!stale && (
              <button
                onClick={() =>
                  void run(async () => {
                    await create((active.title + " (copy)").slice(0, 160), active.collection, opened.body);
                    opened.discard();
                  }, true)
                }
              >
                Save as new
              </button>
            )}
            <button
              onClick={() => {
                if (stale || confirm("Discard the unsaved edits and load the version on Pi?"))
                  void run(() => openBook(active.id, true), true);
              }}
            >
              Reload from Pi
            </button>
          </div>
        )}
        {opened && active ? (
          <Desk
            key={version}
            storage={opened}
            library={{
              title: active.title,
              header,
              status: opened.state,
              review: async (request, signal) => {
                if (stale || conflict) return failure(staleReview);
                const before = opened.body;
                if (!(await opened.flush())) return failure("Save your manuscript before reviewing.");
                signal.throwIfAborted();
                if (before !== opened.body || opened !== current.current) return failure(staleReview);
                const { id, revision } = opened.entry;
                const r = await action.overlap((ctx) =>
                  access.review({ id, revision, ...request }, withAbortSignal(signal, ctx)),
                );
                if (
                  opened !== current.current ||
                  opened.entry.revision !== revision ||
                  before !== opened.body
                )
                  return failure(staleReview);
                if (r.kind === "failed")
                  return failure("Review interrupted. Check your connection and try again.");
                return r.value;
              },
              discuss: async (request, signal) => {
                if (stale || conflict) return noReply("This manuscript changed elsewhere. Reload it first.");
                if (!(await opened.flush()))
                  return noReply("Your question isn't saved yet, so it wasn't sent.");
                signal.throwIfAborted();
                const { id } = opened.entry;
                const r = await action.overlap((ctx) =>
                  access.discuss({ id, ...request }, withAbortSignal(signal, ctx)),
                );
                if (r.kind === "failed") return noReply("Connection interrupted. Try again.");
                return r.value;
              },
              recheck: async (request, signal) => {
                const fail = (why: string) => ({ ...noReply(why), verdict: "" as const });
                if (stale || conflict) return fail("This manuscript changed elsewhere. Reload it first.");
                if (!(await opened.flush())) return fail("Your revision isn't saved yet, so it wasn't sent.");
                signal.throwIfAborted();
                const { id } = opened.entry;
                const r = await action.overlap((ctx) =>
                  access.recheck({ id, ...request }, withAbortSignal(signal, ctx)),
                );
                if (r.kind === "failed") return fail("Connection interrupted. Try again.");
                return r.value;
              },
              recheckAll: async (request, signal) => {
                const fail = (error: string) => ({ error, followUps: [] });
                if (stale || conflict) return fail("This manuscript changed elsewhere. Reload it first.");
                if (!(await opened.flush()))
                  return fail("Your revisions aren't saved yet, so nothing was sent.");
                signal.throwIfAborted();
                const { id } = opened.entry;
                const r = await action.overlap((ctx) =>
                  access.recheckAll({ id, ...request }, withAbortSignal(signal, ctx)),
                );
                if (r.kind === "failed") return fail("Connection interrupted. Try again.");
                return r.value;
              },
              engine: { ...engine, choose: (model) => void choose(model) },
              past: {
                list: async (): Promise<Version[]> => {
                  const r = await action.overlap((ctx) => access.versions({ id: active.id }, ctx));
                  if (r.kind === "failed") throw Error(r.error);
                  return r.value;
                },
                read: async (version) => {
                  const r = await action.overlap((ctx) => access.version({ id: active.id, version }, ctx));
                  if (r.kind === "failed") throw Error(r.error);
                  if (r.value === null) throw Error("This version is no longer here.");
                  return r.value;
                },
                keep: async () => {
                  if (stale || conflict || !(await opened.flush()))
                    throw Error("Save your manuscript first, or reload the newer copy.");
                  const { id, revision } = opened.entry;
                  const r = await action.overlap((ctx) => access.keep({ id, revision }, ctx));
                  if (r.kind === "failed") throw Error(r.error);
                  if (!r.value) throw Error("The manuscript changed meanwhile. Try again.");
                  return r.value;
                },
                copy: (body, name) =>
                  void run(() => create(`${active.title} (${name})`.slice(0, 160), active.collection, body)),
              },
            }}
          />
        ) : (
          <div className={s.empty}>
            <div>{toggle} Marginalia</div>
            <section>
              <div className={s.mark}>M</div>
              <h1>{busy ? "Opening…" : "Your writing desk"}</h1>
              <p>
                {rows.some((e) => !e.archived)
                  ? "Choose a manuscript from your library or start a new one."
                  : "Start with a blank page or bring in a Markdown file."}
              </p>
              <div>
                <button className={s.primary} onClick={newBook}>
                  New manuscript
                </button>
                {importButton}
              </div>
            </section>
          </div>
        )}
      </main>
      {engineOpen && (
        <div className={`${s.modal} ${s.engine}`}>
          <Sheet title="Model & usage" close={() => showEngine(false)}>
            <EnginePanel
              engine={{ ...engine, choose: (model) => void choose(model) }}
              read={async (since): Promise<Usage> => {
                const r = await action.overlap((ctx) => access.usage({ since: since as EpochMs }, ctx));
                if (r.kind === "failed") throw Error(r.error);
                return r.value;
              }}
              titleOf={(id) => rows.find((e) => e.id === id)?.title ?? "Another manuscript"}
            />
          </Sheet>
        </div>
      )}
      {form && (
        <div className={s.modal}>
          <Sheet
            title={
              form.kind === "new"
                ? form.raw
                  ? "Import Markdown"
                  : "New manuscript"
                : form.entry.archived
                  ? "Archived manuscript"
                  : "Manage manuscript"
            }
            close={() => {
              if (!busy) {
                showForm(null);
                warn("");
              }
            }}
          >
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const fields = new FormData(e.currentTarget);
                const title = String(fields.get("title")).trim(),
                  collection = String(fields.get("collection")).trim();
                if (!title) return;
                void run(() =>
                  form.kind === "new"
                    ? create(title, collection, drafts(title, form.raw))
                    : change(form.entry, { title, collection, archived: false }),
                );
              }}
            >
              <label>
                Title
                <input
                  name="title"
                  maxLength={160}
                  required
                  pattern={".*\\S.*"}
                  autoFocus
                  defaultValue={form.kind === "new" ? form.title : form.entry.title}
                  placeholder="Untitled manuscript"
                />
              </label>
              <label>
                Collection
                <input
                  name="collection"
                  maxLength={80}
                  list="collections"
                  defaultValue={form.kind === "edit" ? form.entry.collection : ""}
                  placeholder="Optional"
                />
              </label>
              <datalist id="collections">
                {groupNames.map((g) => (
                  <option key={g}>{g}</option>
                ))}
              </datalist>
              {error && <p role="alert">{error}</p>}
              <footer>
                {form.kind === "edit" && !form.entry.archived ? (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void run(() => change(form.entry, { archived: true }))}
                  >
                    Archive
                  </button>
                ) : (
                  <span />
                )}
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    showForm(null);
                    warn("");
                  }}
                >
                  Cancel
                </button>
                <button className={s.primary} disabled={busy}>
                  {form.kind === "new" ? "Create" : form.entry.archived ? "Restore" : "Save changes"}
                </button>
              </footer>
            </form>
          </Sheet>
        </div>
      )}
    </div>
  );
}
