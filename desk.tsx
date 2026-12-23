import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  Branches,
  BriefForm,
  countsOf,
  Messages,
  useTalk,
  type Talk,
  type Unsent,
} from "./conversation-ui.tsx";
import type { Discuss, Recheck, RecheckAll } from "./conversation.ts";
import { History, type Past } from "./history-ui.tsx";
import { followLimit, revisedNotes, standing, verdicts } from "./revision.ts";
import { modelName, providerName } from "./engine.ts";
import type { Engine } from "./engine-ui.tsx";
import { ReviewForm, useReview } from "./review-ui.tsx";
import type { Reviewer } from "./review.ts";
import { Toolbar, ShortcutGuide } from "./toolbar.tsx";
import { FileBar, LineDiff, useFile, type FileLink } from "./file-ui.tsx";
import { example, start, type Note, type Draft, type Editor } from "./editor.ts";
import { useFocus } from "./focus.ts";
import { LookPanel } from "./look-ui.tsx";
import { paperCSS } from "./paper.ts";
import { defaultLook, styleOf, type Look } from "./type.ts";
import s from "./desk.module.css";
import theme from "./theme.module.css";

type Storage = { read: () => string; set: (value: string) => boolean };
function restore(storage: Storage): Draft {
  try {
    const saved = storage.read();
    if (saved) return JSON.parse(saved);
  } catch {
    /* No browser storage. */
  }
  return example;
}
export function Sheet({
  title,
  close,
  children,
}: {
  title: string;
  close: () => void;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const node = ref.current!;
    node.showModal();
    return () => node.close();
  }, []);
  return (
    <dialog ref={ref} className={s.sheet} aria-label={title} onCancel={close}>
      <header>
        <h2>{title}</h2>
        <button aria-label="Close" onClick={close}>
          ✕
        </button>
      </header>
      {children}
    </dialog>
  );
}
function Export({ doc, close, title }: { doc: Editor; close: () => void; title?: string }) {
  const [all, showAll] = useState(false);
  const source = doc.base.sourceText,
    output = doc.markdown(),
    match = source === output;
  const download = () => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([output], { type: "text/markdown;charset=UTF-8" }));
    a.download = title
      ? title.replace(/[\\/]/g, "-") + ".md"
      : doc.snapshot().name.replace(/\.(md|markdown|txt)$/i, "") + "-edited.md";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 30000);
  };
  return (
    <Sheet title="Export Markdown" close={close}>
      <p>
        {match
          ? "Exact match · No changes to the imported Markdown."
          : "Compare with the original before saving. Edited blocks may use different Markdown syntax."}
      </p>
      {!match && !doc.sameContent(output) && (
        <p role="alert">
          Reopening this Markdown changes the document structure. Check formatting and line breaks before
          using this copy.
        </p>
      )}
      {!match && (
        <button className={s.switcher} onClick={() => showAll(!all)}>
          {all ? "Show changes" : "Show clean Markdown"}
        </button>
      )}
      {all || match ? <pre>{output}</pre> : <LineDiff before={source} after={output} />}
      <footer>
        <span>{doc.base.frontMatter ? "Frontmatter kept · " : ""}Notes excluded</span>
        <button className={s.solid} onClick={download}>
          Download copy ↓
        </button>
      </footer>
    </Sheet>
  );
}
function Card({
  note,
  current,
  active,
  focus,
  replace,
  talk,
}: {
  note: Note;
  current: string;
  active: boolean;
  focus: () => void;
  replace: (note: Note) => void;
  talk?: Talk;
}) {
  const [reply, setReply] = useState("");
  const [unsent, setUnsent] = useState<Unsent>({ talk: "", private: "" });
  const counts = talk ? countsOf(note.replies) : { talk: note.replies.length, private: 0 };
  const summary = [
    counts.talk && (counts.talk === 1 ? "1 reply" : `${counts.talk} replies`),
    counts.private && `${counts.private} private`,
  ].filter(Boolean);
  const changed = current !== note.original;
  const verdict = standing(note, note.detached ? "" : current);
  return (
    <article
      className={s.card}
      data-card={note.id}
      data-kind={note.label}
      data-active={active}
      data-standing={verdict}
      onClick={focus}
    >
      <button className={s.label} onClick={focus}>
        {note.label}
        <small data-verdict={verdict || undefined}>
          {verdict === "settled" && "✓ "}
          {verdict ? verdicts[verdict] : note.detached ? "Detached" : changed ? "Edited" : ""}
        </small>
      </button>
      <p>{note.body}</p>
      {active && (
        <>
          <blockquote>
            {note.detached ? "Original: " : ""}
            {current || note.original}
          </blockquote>
          {changed && !note.detached && (
            <details>
              <summary>Original passage</summary>
              <blockquote>{note.original}</blockquote>
            </details>
          )}
          {talk ? (
            <Branches
              note={note}
              talk={talk}
              current={current}
              unsent={unsent}
              type={(branch, text) => setUnsent((now) => ({ ...now, [branch]: text }))}
              keep={(text) => replace({ ...note, replies: [...note.replies, text] })}
            />
          ) : (
            <Messages replies={note.replies} />
          )}
          {!note.closed && !talk && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (reply.trim()) {
                  replace({ ...note, replies: [...note.replies, reply.trim()] });
                  setReply("");
                }
              }}
            >
              <input
                aria-label="Reply"
                placeholder="Write a reply…"
                value={reply}
                onChange={(e) => setReply(e.target.value)}
              />
              <button aria-label="Send reply" disabled={!reply.trim()}>
                ↑
              </button>
            </form>
          )}
        </>
      )}
      <div className={s.actions}>
        {!active && <button onClick={focus}>{summary.join(" · ") || "Reply"}</button>}
        <button
          onClick={(e) => {
            e.stopPropagation();
            replace({ ...note, closed: !note.closed });
          }}
        >
          {note.closed ? "Reopen" : "Resolve"}
        </button>
      </div>
    </article>
  );
}
/** How the page looks, kept by whoever shows it: it outlives the manuscript open now. */
export type View = {
  look: Look;
  setLook: (look: Look) => void;
  focus: boolean;
  setFocus: (focus: boolean) => void;
};
function useOwnView(): View {
  const [look, setLook] = useState(defaultLook);
  const [focus, setFocus] = useState(false);
  return { look, setLook, focus, setFocus };
}
/** What can be done with several notes at once: check every revision, and put away what is settled. */
function Bulk({
  talk,
  notes,
  textOf,
  close,
}: {
  talk: Talk;
  notes: Note[];
  textOf: (note: Note) => string;
  close: (ids: number[], closed: boolean) => void;
}) {
  const [resolved, setResolved] = useState<number[]>([]);
  const revised = revisedNotes(notes, textOf).length;
  const settled = notes
    .filter((n) => !n.closed && standing(n, n.detached ? "" : textOf(n)) === "settled")
    .map((n) => n.id);
  const undoable = resolved.filter((id) => notes.some((n) => n.id === id && n.closed));
  const now = Math.min(revised, followLimit);
  const running = talk.pending === "all";
  if (!running && !revised && !settled.length && !talk.outcome && !undoable.length) return null;
  return (
    <div className={s.bulk}>
      {running ? (
        <p role="status">
          The editor is reading your revisions… <button onClick={talk.stop}>Stop</button>
        </p>
      ) : (
        <>
          {revised > 0 && (
            <button disabled={talk.busy} onClick={() => talk.recheckAll(now)}>
              Check {now < revised ? `${now} of ${revised}` : revised}{" "}
              {revised === 1 ? "revision" : "revisions"}
            </button>
          )}
          {settled.length > 0 && (
            <button
              data-settled
              onClick={() => {
                close(settled, true);
                setResolved(settled);
              }}
            >
              ✓ Resolve {settled.length} settled
            </button>
          )}
          {talk.outcome && <p role="status">{talk.outcome}</p>}
          {undoable.length > 0 && (
            <p>
              {undoable.length} {undoable.length === 1 ? "note" : "notes"} resolved.{" "}
              <button
                onClick={() => {
                  close(undoable, false);
                  setResolved([]);
                }}
              >
                {undoable.length === 1 ? "Reopen it" : "Reopen them"}
              </button>
            </p>
          )}
          {revised > 0 && (
            <small>
              Checking sends the title, the notes you revised, their passages,{" "}
              {talk.whole ? "the whole piece as background" : "nearby text"}, conversations and your brief to{" "}
              {modelName(talk.model.id)} at {providerName(talk.model.provider)}. It looks for nothing new.
            </small>
          )}
        </>
      )}
    </div>
  );
}
export function Desk({
  storage,
  library,
}: {
  storage: Storage;
  library?: {
    header: React.ReactNode;
    status: string;
    title: string;
    review: Reviewer;
    discuss: Discuss;
    recheck: Recheck;
    recheckAll: RecheckAll;
    past: Past;
    engine: Engine;
    file?: FileLink;
    /** Offers to make a file of a manuscript that has none. */
    place?: (doc: Editor) => void;
    view: View;
  };
}) {
  const own = useOwnView();
  const { look, setLook, focus, setFocus } = library?.view ?? own;
  const [draft, load] = useState(() => restore(storage));
  const holder = useRef<HTMLDivElement>(null),
    rail = useRef<HTMLElement>(null),
    input = useRef<HTMLInputElement>(null);
  const editor = useRef<Editor | null>(null);
  const [active, activate] = useState<number | null>(null),
    [closed, archive] = useState(false),
    [notesHidden, hide] = useState(false);
  const hidden = notesHidden || focus;
  const [looking, showLook] = useState(false);
  const [modal, open] = useState<
      "export" | "note" | "keys" | "review" | "brief" | "history" | "compare" | null
    >(null),
    [version, openVersion] = useState<string | null>(null),
    [error, warn] = useState(""),
    [saved, save] = useState(true);
  const [anchor, select] = useState({ from: 0, to: 0, original: "" });
  const [, paint] = useState(0);
  useLayoutEffect(() => {
    const el = holder.current!;
    const root = el.shadowRoot ?? el.attachShadow({ mode: "open", delegatesFocus: true });
    const style = new CSSStyleSheet();
    style.replaceSync(paperCSS);
    root.adoptedStyleSheets = [style];
    const parent = document.createElement("div");
    parent.className = "mount";
    root.appendChild(parent);
    let live = true;
    const refresh = (persist: boolean) => {
      if (!live) return;
      const doc = editor.current;
      if (persist && doc) {
        try {
          save(storage.set(JSON.stringify(doc.snapshot())));
        } catch {
          save(false);
        }
      }
      paint((n) => n + 1);
    };
    try {
      editor.current = start(parent, draft, refresh, !!library?.file);
      refresh(!library);
    } catch (e) {
      warn("Could not load that document. " + String(e));
    }
    const observer = new ResizeObserver(() => refresh(false));
    observer.observe(el);
    return () => {
      live = false;
      observer.disconnect();
      root.replaceChildren();
      editor.current = null;
    };
  }, [draft]);
  useLayoutEffect(() => {
    const el = holder.current?.shadowRoot;
    if (!el) return;
    const sheet = new CSSStyleSheet();
    if (active !== null && Number.isInteger(active) && !hidden)
      sheet.replaceSync(
        `:host [data-thread="${active}"]{box-shadow:inset 0 -2px var(--mg-accent);background:color-mix(in srgb,var(--mg-wash),var(--mg-accent) 16%)}`,
      );
    el.adoptedStyleSheets.push(sheet);
    return () => {
      el.adoptedStyleSheets = el.adoptedStyleSheets.filter((s) => s !== sheet);
    };
  }, [active, draft, hidden]);
  const doc = editor.current;
  const scroller = useRef<HTMLDivElement>(null);
  const moved = useFocus({ doc, holder, scroller, focus, setFocus, look, busy: modal !== null });
  const notes = doc?.notes() ?? [];
  const visible = notes
    .filter((n) => !!n.closed === closed)
    .sort((a, b) => Number(!!a.detached) - Number(!!b.detached) || a.from - b.from);
  const target = (id: number) =>
    holder.current?.shadowRoot?.querySelector<HTMLElement>(`[data-thread="${id}"]`);
  useLayoutEffect(() => {
    const column = rail.current;
    if (!column) return;
    const align = () => {
      const top = column.getBoundingClientRect().top;
      let y = 0;
      for (const card of column.querySelectorAll<HTMLElement>("article")) {
        const mark = target(Number(card.dataset.card));
        const goal = mark ? mark.getBoundingClientRect().top - top - 14 : 0;
        const gap = Math.max(0, goal - y);
        card.style.marginTop = `${gap}px`;
        y += gap + card.offsetHeight + 14;
      }
    };
    align();
    const observer = new ResizeObserver(align);
    for (const card of column.querySelectorAll("article")) observer.observe(card);
    return () => observer.disconnect();
  });
  const choose = (id: number) => {
    activate(id);
    requestAnimationFrame(() => {
      const card = rail.current?.querySelector(`[data-card="${id}"]`);
      card?.scrollIntoView({ block: "nearest" });
    });
  };
  const review = useReview(
    editor,
    library?.review,
    library?.engine.model,
    (id) => {
      archive(false);
      hide(false);
      choose(id);
    },
    (version) => {
      openVersion(version);
      open("history");
    },
  );
  const talk = useTalk(
    editor,
    library?.discuss,
    library?.recheck,
    library?.recheckAll,
    library?.engine.model,
    review.pending,
  );
  const file = useFile(editor, library?.file, review.pending);
  const saveFile = useRef<() => void>(undefined);
  saveFile.current = file && (() => file.save());
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || e.key.toLowerCase() !== "s") return;
      if (!saveFile.current) return;
      e.preventDefault();
      if (!e.repeat) saveFile.current();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);
  const replace = (note: Note) => doc?.setNotes(notes.map((n) => (n.id === note.id ? note : n)));
  const swap = (next: Draft) => {
    if (
      doc &&
      (doc.markdown() !== example.raw ||
        notes.some((n) => n.closed || n.replies.length) ||
        notes.length !== 3) &&
      !confirm("Replace this local draft and its notes? Download your Markdown first if you need a copy.")
    )
      return;
    warn("");
    activate(null);
    archive(false);
    hide(false);
    load({ ...next });
  };
  const read = async (file: File) => {
    try {
      if (file.size > 300000) throw Error("Try a note under 300 KB.");
      const raw = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(await file.arrayBuffer());
      if (raw.includes("\0")) throw Error("Choose a UTF-8 text file.");
      swap({ raw, name: file.name });
    } catch (e) {
      warn(String(e));
    }
  };
  const selection = doc?.wg.state.selection;
  const selectionText = selection ? (doc?.wg.state.doc.textContent(selection) ?? "") : "";
  const words = doc?.wg.state.doc.textContent().match(/\S+/gu)?.length ?? 0;
  return (
    <div
      className={`${theme.theme} ${s.desk}`}
      data-hidden={hidden}
      data-focus={focus}
      data-steady={look.steady}
      style={styleOf(look)}
    >
      <div className={s.leave} data-moved={moved}>
        <span>
          {words} {words === 1 ? "word" : "words"}
        </span>
        <button onClick={() => setFocus(false)}>Leave focus (Esc)</button>
      </div>
      <header className={s.top}>
        {library ? (
          library.header
        ) : (
          <>
            <div className={s.brand}>
              <svg viewBox="0 0 32 32" width="30" height="30" aria-hidden="true">
                <path fill="currentColor" d="M4 3h24v19L16 30 4 22z" />
                <path fill="none" stroke="white" strokeWidth="1.7" d="M9 21V10l7 8 7-8v11" />
              </svg>
              Marginalia
            </div>
            <span className={s.file}>{draft.name}</span>
            <button onClick={() => swap({ name: "untitled.md", raw: "" })}>New</button>
            <button onClick={() => swap(example)}>Example</button>
            <input
              hidden
              type="file"
              accept=".md,.markdown,.txt"
              ref={input}
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = "";
                if (f) void read(f);
              }}
            />
            <button onClick={() => input.current?.click()}>Import .md</button>
          </>
        )}
        {library && (
          <>
            <button disabled={!doc || review.pending} onClick={() => open("brief")}>
              Brief
            </button>
            <button
              disabled={!doc || review.pending}
              onClick={() => {
                openVersion(null);
                open("history");
              }}
            >
              History
            </button>
            <button disabled={!doc || talk?.busy} className={s.solid} onClick={() => open("review")}>
              Review
            </button>
          </>
        )}
        {file ? (
          <button
            className={s.save}
            data-unsaved={file.unsaved}
            title={`Write your draft to ${file.path} (Ctrl+S)`}
            disabled={file.saving || (!file.unsaved && file.problem?.kind !== "missing")}
            onClick={() => file.save()}
          >
            {file.saving ? "Saving…" : file.unsaved ? "Save to file" : "✓ In file"}
          </button>
        ) : (
          library?.place && (
            <button disabled={!doc} onClick={() => doc && library.place!(doc)}>
              Save as file…
            </button>
          )
        )}
        <button disabled={!doc} className={library ? undefined : s.solid} onClick={() => open("export")}>
          {file ? "Changes" : "Export .md ↓"}
        </button>
      </header>
      <Toolbar
        wg={doc?.wg}
        hidden={hidden}
        toggle={() => hide(!notesHidden)}
        look={{ shown: looking, toggle: () => showLook(!looking) }}
        focus={() => setFocus(true)}
        help={() => open("keys")}
        note={
          selection && selectionText.trim()
            ? () => {
                select({ from: selection.from, to: selection.to, original: selectionText });
                open("note");
              }
            : undefined
        }
      />
      {looking && !focus && (
        <div className={s.lookAt}>
          <LookPanel look={look} set={setLook} focus={() => setFocus(true)} close={() => showLook(false)} />
        </div>
      )}
      {review.banner}
      {file && <FileBar file={file} compare={() => open("compare")} />}
      {file?.problem?.kind === "changed" && modal === "compare" && doc && (
        <Sheet title="The file and your draft" close={() => open(null)}>
          <p>Struck through: only in the file. Highlighted: only in your draft.</p>
          <LineDiff before={file.problem.text} after={doc.markdown()} />
        </Sheet>
      )}
      {file?.doubtful && doc && (
        <Sheet title="Check before saving" close={file.dismiss}>
          <p role="alert">
            Written as Markdown, part of this draft reads back a little differently, often around line breaks,
            lists or symbols. This is what would change in the file.
          </p>
          <LineDiff before={doc.base.sourceText} after={file.doubtful} />
          <footer>
            <button onClick={file.dismiss}>Cancel</button>
            <button className={s.solid} onClick={() => file.save(true)}>
              Save to file
            </button>
          </footer>
        </Sheet>
      )}
      {modal === "review" && doc && library && (
        <Sheet title="Review manuscript" close={() => open(null)}>
          <ReviewForm
            editor={doc}
            title={library.title}
            past={library.past}
            engine={library.engine}
            close={() => open(null)}
            start={(initial) => {
              open(null);
              void review.start(initial);
            }}
          />
        </Sheet>
      )}
      {modal === "history" && doc && library && (
        <Sheet title="History" close={() => open(null)}>
          <History past={library.past} editor={doc} first={version} />
        </Sheet>
      )}
      {modal === "brief" && doc && (
        <Sheet title="Writing brief" close={() => open(null)}>
          <BriefForm
            brief={doc.brief()}
            nearbyOnly={doc.nearbyOnly()}
            close={() => open(null)}
            save={(brief, nearbyOnly) => {
              doc.setNearbyOnly(nearbyOnly);
              doc.setBrief(brief);
              open(null);
            }}
          />
        </Sheet>
      )}
      {modal === "keys" && (
        <Sheet title="Keyboard shortcuts" close={() => open(null)}>
          <ShortcutGuide />
        </Sheet>
      )}
      {error && <div role="alert">{error}</div>}
      <div className={s.scroll} ref={scroller}>
        <div className={s.page}>
          <section>
            <div className={s.kicker}>
              {file ? (
                <span className={s.path} title={file.path}>
                  {file.link.label}
                </span>
              ) : (
                "Manuscript"
              )}
              {!library && (
                <>
                  {" "}
                  <span> / </span> Wordgard
                </>
              )}
              {doc?.base.frontMatter ? " · Frontmatter kept" : ""}
            </div>
            <div
              ref={holder}
              data-hidden={hidden}
              className={s.paper}
              onClick={(e) => {
                const tag = (e.nativeEvent.composedPath()[0] as Element).closest<HTMLElement>(
                  "[data-thread]",
                );
                if ((e.nativeEvent.composedPath()[0] as Element).closest("a")) e.preventDefault();
                if (tag && !hidden) {
                  archive(false);
                  choose(Number(tag.dataset.thread));
                } else activate(null);
              }}
            />
          </section>
          {!hidden && (
            <aside>
              <div className={s.tabs}>
                <button aria-pressed={!closed} onClick={() => archive(false)}>
                  Notes · {notes.filter((n) => !n.closed).length}
                </button>
                <button aria-pressed={closed} onClick={() => archive(true)}>
                  Resolved · {notes.filter((n) => n.closed).length}
                </button>
              </div>
              {talk && doc && !closed && (
                <Bulk
                  talk={talk}
                  notes={notes}
                  textOf={(n) => doc.wg.state.doc.textContent(n)}
                  close={(ids, closed) =>
                    doc.setNotes(doc.notes().map((n) => (ids.includes(n.id) ? { ...n, closed } : n)))
                  }
                />
              )}
              <section ref={rail} className={s.rail}>
                {!visible.length && (
                  <p>
                    {closed
                      ? "No resolved notes."
                      : library
                        ? "Request a review, or select a passage and press ＋ Note to start a conversation about it."
                        : "Select a passage and press ＋ Note to try an anchored comment."}
                  </p>
                )}
                {visible.map((n) => (
                  <Card
                    key={n.id}
                    note={n}
                    current={n.detached ? "" : (doc?.wg.state.doc.textContent(n) ?? "")}
                    active={active === n.id}
                    focus={() => {
                      if (active !== n.id) choose(n.id);
                    }}
                    replace={replace}
                    talk={talk}
                  />
                ))}
              </section>
            </aside>
          )}
        </div>
      </div>
      <footer className={s.status}>
        <span>
          {words} {words === 1 ? "word" : "words"}
        </span>
        <span>
          {library
            ? library.status + (file ? (file.unsaved ? " · Not in the file yet" : " · File up to date") : "")
            : saved
              ? "Saved in this browser"
              : "Not saved · Export a copy"}
        </span>
        {!library && <span>Prototype · No AI connected</span>}
      </footer>
      {modal === "export" && doc && <Export doc={doc} title={library?.title} close={() => open(null)} />}
      {modal === "note" && doc && (
        <Sheet title="Add a margin note" close={() => open(null)}>
          <blockquote>{anchor.original}</blockquote>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const body = String(new FormData(e.currentTarget).get("body")).trim();
              if (!body) return;
              const id = Math.max(0, ...notes.map((n) => n.id)) + 1;
              doc.setNotes([...notes, { ...anchor, id, label: "Your note", body, replies: [] }]);
              hide(false);
              archive(false);
              open(null);
              choose(id);
            }}
          >
            <textarea name="body" placeholder="What would you like to revisit?" required autoFocus />
            <footer>
              <button type="button" onClick={() => open(null)}>
                Cancel
              </button>
              <button className={s.solid}>Add note</button>
            </footer>
          </form>
        </Sheet>
      )}
    </div>
  );
}
