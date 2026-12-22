import { diffLines } from "diff";
import { useEffect, useRef, useState, type RefObject } from "react";
import type { Editor } from "./editor.ts";
import s from "./desk.module.css";

/** A manuscript's file, as the library reaches it. */
export type FileLink = {
  path: string;
  /** The same from its folder on, to show. */
  label: string;
  peek: (stamp: string) => Promise<{
    kind: "same" | "changed" | "missing" | "closed" | "failed";
    text: string;
    stamp: string;
    error: string;
  }>;
  save: (
    expected: string | null,
    text: string,
  ) => Promise<{
    kind: "saved" | "conflict" | "missing" | "failed";
    text: string;
    stamp: string;
    error: string;
  }>;
  unlink: () => void;
  openFolder: () => void;
  /** Keeps the draft as it is now in History. */
  keep: () => Promise<unknown>;
};
type Problem =
  | { kind: "changed"; text: string; stamp: string }
  | { kind: "missing" }
  | { kind: "closed" }
  | { kind: "failed"; error: string };
export type FileState = {
  path: string;
  unsaved: boolean;
  saving: boolean;
  problem: Problem | null;
  notice: string;
  /** A save whose Markdown reads back differently, until the writer looked at it. */
  doubtful: string | null;
  save: (sure?: boolean) => void;
  overwrite: () => void;
  takeFile: () => void;
  dismiss: () => void;
  link: FileLink;
};
const why = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * Keeps a draft and its file together. The file is written only by `save` and `overwrite`, which a person asks for.
 * It is looked at when the manuscript opens, when the page is returned to, and every few seconds while it is in view.
 */
export function useFile(
  editor: RefObject<Editor | null>,
  link: FileLink | undefined,
  hold: boolean,
): FileState | undefined {
  const [problem, setProblem] = useState<Problem | null>(null);
  const [notice, setNotice] = useState("");
  const [saving, setSaving] = useState(false);
  const [doubtful, setDoubtful] = useState<string | null>(null);
  const stamp = useRef(""),
    busy = useRef(false),
    latest = useRef({ link, hold });
  latest.current = { link, hold };
  async function look() {
    const { link, hold } = latest.current;
    const doc = editor.current;
    if (!link || !doc || hold || busy.current) return;
    busy.current = true;
    try {
      const found = await link.peek(stamp.current);
      if (editor.current !== doc) return;
      if (found.kind === "same") return;
      if (found.kind !== "changed")
        return setProblem(
          found.kind === "failed" ? { kind: "failed", error: found.error } : { kind: found.kind },
        );
      const { text } = found;
      if (text === doc.base.sourceText) setProblem(null);
      // Saved, but the page closed before the draft heard of it.
      else if (text === doc.markdown()) {
        doc.rebase(text);
        setProblem(null);
      } else if (doc.unsaved()) {
        setProblem({ kind: "changed", text, stamp: found.stamp });
        return;
      } else {
        doc.adopt(text);
        setProblem(null);
        setNotice("The file changed outside Marginalia. This is its new text, with your notes kept.");
      }
      stamp.current = found.stamp;
    } catch (e) {
      setProblem({ kind: "failed", error: why(e) });
    } finally {
      busy.current = false;
    }
  }
  const linked = !!link;
  useEffect(() => {
    if (!notice.endsWith("file.") && !notice.endsWith("date.")) return;
    const timer = setTimeout(() => setNotice(""), 4000);
    return () => clearTimeout(timer);
  }, [notice]);
  useEffect(() => {
    if (!linked) return;
    void look();
    const seen = () => {
      if (document.visibilityState === "visible") void look();
    };
    const timer = setInterval(seen, 5000);
    window.addEventListener("focus", seen);
    document.addEventListener("visibilitychange", seen);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", seen);
      document.removeEventListener("visibilitychange", seen);
    };
  }, [linked]);
  async function write(expected: string | null) {
    const doc = editor.current;
    if (!link || !doc || saving) return;
    // A look under way is short; a save must not run beside it.
    while (busy.current) await new Promise((done) => setTimeout(done, 50));
    busy.current = true;
    setSaving(true);
    setNotice("");
    setDoubtful(null);
    const text = doc.markdown(),
      written = doc.mark();
    try {
      const done = await link.save(expected, text);
      if (editor.current !== doc) return;
      if (done.kind === "saved") {
        stamp.current = done.stamp;
        doc.rebase(text, written);
        setProblem(null);
        setNotice("Saved to file.");
      } else if (done.kind === "conflict")
        setProblem({ kind: "changed", text: done.text, stamp: done.stamp });
      else if (done.kind === "missing") setProblem({ kind: "missing" });
      else setProblem({ kind: "failed", error: done.error });
    } catch (e) {
      setProblem({ kind: "failed", error: why(e) });
    } finally {
      busy.current = false;
      setSaving(false);
    }
  }
  if (!link) return undefined;
  return {
    link,
    path: link.path,
    unsaved: !!editor.current?.unsaved(),
    saving,
    problem,
    notice,
    doubtful,
    dismiss: () => {
      setNotice("");
      setDoubtful(null);
      if (problem?.kind === "failed") setProblem(null);
    },
    save: (sure) => {
      const doc = editor.current;
      if (!doc || problem?.kind === "changed" || problem?.kind === "closed") return;
      if (problem?.kind !== "missing" && !doc.unsaved()) return setNotice("The file is already up to date.");
      const text = doc.markdown();
      if (!sure && text !== doc.base.sourceText && !doc.sameContent(text)) return setDoubtful(text);
      void write(problem?.kind === "missing" ? null : doc.base.sourceText);
    },
    overwrite: () => {
      if (problem?.kind === "changed") void write(problem.text);
    },
    takeFile: () => {
      const doc = editor.current;
      if (problem?.kind !== "changed" || !doc) return;
      const { text, stamp: seen } = problem;
      setSaving(true);
      link
        .keep()
        .then(() => {
          if (editor.current !== doc) return;
          doc.adopt(text);
          stamp.current = seen;
          setProblem(null);
          setNotice("This is the file's text now. Your draft is in History.");
        })
        .catch((e) => setProblem({ kind: "failed", error: why(e) }))
        .finally(() => setSaving(false));
    },
  };
}

export function LineDiff({ before, after }: { before: string; after: string }) {
  const parts = diffLines(before, after, { maxEditLength: 3000 });
  if (!parts) return <pre>{after}</pre>;
  return (
    <pre>
      {parts.map((part, i) => (
        <span key={i} data-diff={part.added ? "add" : part.removed ? "remove" : "keep"}>
          {part.value}
        </span>
      ))}
    </pre>
  );
}
/** What stands between a draft and its file, with what can be done about it. */
export function FileBar({ file, compare }: { file: FileState; compare: () => void }) {
  const { problem, notice, saving } = file;
  if (!problem)
    return notice ? (
      <div className={s.reviewStatus} role="status">
        <span>{notice}</span>
        <button onClick={file.dismiss}>Dismiss</button>
      </div>
    ) : null;
  return (
    <div className={s.fileProblem} role="alert">
      <span>
        {problem.kind === "changed"
          ? "This file changed outside Marginalia, and your draft has edits that aren't in it. Neither was touched."
          : problem.kind === "missing"
            ? "The file is no longer there. Your draft is safe here."
            : problem.kind === "closed"
              ? "This file's folder isn't open, so Marginalia leaves it alone. Your draft is safe here."
              : problem.error}
      </span>
      {problem.kind === "changed" && (
        <>
          <button onClick={compare}>Compare</button>
          <button disabled={saving} onClick={file.takeFile}>
            Use the file's text
          </button>
          <button disabled={saving} onClick={file.overwrite}>
            Replace the file with my draft
          </button>
        </>
      )}
      {problem.kind === "missing" && (
        <>
          <button disabled={saving} onClick={() => file.save()}>
            Save it there again
          </button>
          <button onClick={file.link.unlink}>Keep only in the library</button>
        </>
      )}
      {problem.kind === "closed" && (
        <>
          <button onClick={file.link.openFolder}>Open a folder…</button>
          <button onClick={file.link.unlink}>Keep only in the library</button>
        </>
      )}
      {problem.kind === "failed" && <button onClick={file.dismiss}>Dismiss</button>}
    </div>
  );
}
