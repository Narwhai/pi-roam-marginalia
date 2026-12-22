import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import type { Editor, Note } from "./editor.ts";
import {
  capture,
  focusAreas,
  modelName,
  staleReview,
  type Range,
  type Reviewer,
  type ReviewRequest,
  type Anchor,
} from "./review.ts";
import { BriefSummary } from "./conversation-ui.tsx";
import s from "./desk.module.css";

type ReviewStart = { request: ReviewRequest; anchors: Anchor[]; snapshot: Editor["wg"]["state"]["doc"] };
export function ReviewForm({
  editor,
  start,
  close,
}: {
  editor: Editor;
  start: (initial: ReviewStart) => void;
  close: () => void;
}) {
  const [initial] = useState(() => {
    const { selection, doc } = editor.wg.state;
    const range: Range | null =
      selection && doc.textContent(selection).trim() ? { from: selection.from, to: selection.to } : null;
    return { range, doc };
  });
  const [selected, choose] = useState(!!initial.range);
  const [focus, setFocus] = useState<string[]>([...focusAreas]);
  const [question, setQuestion] = useState("");
  const range = selected ? initial.range : null;
  const preview = useMemo(() => {
    try {
      const result = capture(initial.doc.toJSON(), range);
      if (result.anchors.some((a) => initial.doc.textContent(a) !== a.original))
        throw Error("Could not verify the selected text.");
      return result;
    } catch (e) {
      return e instanceof Error ? e.message : "Unable to read this passage.";
    }
  }, [range, initial]);
  return (
    <form
      className={s.review}
      onSubmit={(e) => {
        e.preventDefault();
        if (typeof preview === "string" || !focus.length) return;
        start({
          snapshot: initial.doc,
          anchors: preview.anchors,
          request: {
            range,
            passages: preview.anchors.map((a) => a.original),
            focus,
            question: question.trim(),
          },
        });
      }}
    >
      <fieldset>
        <legend>Scope</legend>
        <label>
          <input type="radio" name="scope" checked={!selected} onChange={() => choose(false)} />
          Entire manuscript
        </label>
        <label>
          <input
            type="radio"
            name="scope"
            disabled={!initial.range}
            checked={selected}
            onChange={() => choose(true)}
          />
          Selected text
        </label>
      </fieldset>
      <fieldset>
        <legend>Review focus</legend>
        {focusAreas.map((area) => (
          <label key={area}>
            <input
              type="checkbox"
              checked={focus.includes(area)}
              onChange={(e) =>
                setFocus(e.target.checked ? [...focus, area] : focus.filter((a) => a !== area))
              }
            />
            {area}
          </label>
        ))}
      </fieldset>
      <label className={s.question}>
        What should the reviewer know? (optional)
        <textarea
          rows={2}
          maxLength={600}
          value={question}
          placeholder="Audience, intent, or a specific question…"
          onChange={(e) => setQuestion(e.target.value)}
        />
      </label>
      <BriefSummary brief={editor.brief()} />
      {typeof preview === "string" ? (
        <p role="alert">{preview}</p>
      ) : (
        <>
          <details>
            <summary>
              Preview text to send · {preview.anchors.length}{" "}
              {preview.anchors.length === 1 ? "passage" : "passages"}
            </summary>
            <ol>
              {preview.anchors.map(({ original }, i) => (
                <li key={i}>{original}</li>
              ))}
            </ol>
          </details>
          {preview.skipped > 0 && (
            <p>
              {preview.skipped} block(s) excluded: code, paragraphs with inline code, or unsupported Markdown.
            </p>
          )}
        </>
      )}
      <p>
        <b>OpenAI · {modelName}</b> via your local Pi CLI (Codex). Starting a review sends the previewed text,
        brief, focus and question to OpenAI. A second call checks proposed notes. Up to six comments, no
        edits. Usage may count against your plan.
      </p>
      <footer>
        <button type="button" onClick={close}>
          Cancel
        </button>
        <button className={s.solid} type="submit" disabled={typeof preview === "string" || !focus.length}>
          Start review
        </button>
      </footer>
    </form>
  );
}

export function useReview(
  editor: RefObject<Editor | null>,
  review: Reviewer | undefined,
  reveal: (id: number) => void,
) {
  const active = useRef<AbortController | null>(null);
  const source = useRef<ReviewStart["snapshot"] | null>(null);
  const [pending, setPending] = useState(false),
    [message, setMessage] = useState("");
  useEffect(
    () => () => {
      active.current?.abort();
      active.current = null;
    },
    [],
  );
  function stop() {
    active.current?.abort();
    active.current = null;
    source.current = null;
    setPending(false);
    setMessage("Review stopped. No new notes added.");
  }
  const currentDoc = editor.current?.wg.state.doc;
  useEffect(() => {
    if (active.current && source.current !== currentDoc) {
      active.current.abort();
      active.current = null;
      source.current = null;
      setPending(false);
      setMessage(staleReview);
    }
  }, [currentDoc]);
  async function start({ request, snapshot, anchors }: ReviewStart) {
    const target = editor.current;
    if (!target || !review || active.current) return;
    if (target.wg.state.doc !== snapshot) {
      setMessage(staleReview);
      return;
    }
    const control = new AbortController();
    active.current = control;
    source.current = snapshot;
    setPending(true);
    setMessage("");
    try {
      const result = await review(request, control.signal);
      if (control.signal.aborted || editor.current !== target) return;
      if (snapshot !== target.wg.state.doc) {
        setMessage(staleReview);
        return;
      }
      if (result.error) {
        setMessage(result.error);
        return;
      }
      const existing = target.notes();
      let id = Math.max(0, ...existing.map((n) => n.id));
      const added: Note[] = [];
      for (const { passage, comment } of result.notes) {
        const a = anchors[passage - 1];
        if (!a || snapshot.textContent(a) !== a.original) {
          setMessage(staleReview);
          return;
        }
        if (existing.some((n) => !n.detached && n.from === a.from && n.to === a.to && n.body === comment))
          continue;
        added.push({
          ...a,
          id: ++id,
          label: `Review · ${modelName}`,
          review: { model: modelName, at: Date.now() },
          body: comment,
          replies: [],
        });
      }
      const withheld = result.withheld ? ` ${result.withheld} withheld by the editorial check.` : "";
      if (added.length) {
        const notes = [...existing, ...added];
        if (JSON.stringify({ ...target.snapshot(), notes }).length > 2 * 1024 * 1024) {
          setMessage("Not enough space to save these notes. No notes added.");
          return;
        }
        target.setNotes(notes);
        reveal(added[0].id);
      }
      setMessage(
        (added.length
          ? `${added.length} review ${added.length === 1 ? "note" : "notes"} added.`
          : result.notes.length
            ? "These notes are already attached."
            : result.withheld
              ? "No new notes."
              : "Review complete. No issues flagged.") + withheld,
      );
    } catch {
      if (!control.signal.aborted) setMessage("Review interrupted. No new notes added.");
    } finally {
      if (active.current === control) {
        active.current = null;
        source.current = null;
        setPending(false);
      }
    }
  }
  const banner =
    pending || message ? (
      <div className={s.reviewStatus} role="status">
        <span>{pending ? "Reviewing with GPT-6 Luna… Editing will stop this review." : message}</span>
        <button onClick={pending ? stop : () => setMessage("")}>{pending ? "Stop review" : "Dismiss"}</button>
      </div>
    ) : null;
  return { pending, start, banner };
}
