import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import type { Editor, Note } from "./editor.ts";
import {
  capture,
  focusAreas,
  staleReview,
  type Range,
  type Reviewer,
  type ReviewRequest,
  type Anchor,
} from "./review.ts";
import { BriefSummary, WholePiece } from "./conversation-ui.tsx";
import { useVersion, useVersions, type Past } from "./history-ui.tsx";
import { docOf, earlierNotes, followable, lastSeen, tallyOf, titleOf, versionName } from "./revision.ts";
import { modelName, money, providerName, type Model } from "./engine.ts";
import { ModelPicker, type Engine } from "./engine-ui.tsx";
import s from "./desk.module.css";

type ReviewStart = { request: ReviewRequest; anchors: Anchor[]; snapshot: Editor["wg"]["state"]["doc"] };
export function ReviewForm({
  editor,
  title,
  past,
  engine,
  start,
  close,
}: {
  editor: Editor;
  title: string;
  past: Past;
  engine: Engine;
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
  const [whole, setWhole] = useState(!editor.nearbyOnly());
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
  const earlier = useMemo(() => earlierNotes(initial.doc.toJSON(), editor.notes(), range), [range, initial]);
  const open = followable(earlier).length;
  const [follow, setFollow] = useState(true);
  const following = follow && open > 0;
  // The last reviewed version is the natural one to compare with, until the writer picks another.
  const { versions, error: unlisted } = useVersions(past);
  const [picked, pickVersion] = useState<string>();
  const wanted = selected
    ? ""
    : (picked ?? versions?.find((v) => v.kind === "review" && v.review?.scope === "all")?.version ?? "");
  const stored = useVersion(past, wanted || null);
  const previous = useMemo(() => {
    if (!stored?.body) return stored?.error;
    try {
      return capture(docOf(stored.body), null).anchors.map((a) => a.original);
    } catch {
      return "This version is too long to compare, or has no prose.";
    }
  }, [stored?.body, stored?.error]);
  const unchanged =
    Array.isArray(previous) &&
    typeof preview !== "string" &&
    previous.length === preview.anchors.length &&
    previous.every((text, i) => text === preview.anchors[i].original);
  const compare = wanted && Array.isArray(previous) && !unchanged ? wanted : null;
  const ready =
    typeof preview !== "string" &&
    (versions !== undefined || unlisted !== undefined || selected) &&
    (!wanted || previous !== undefined) &&
    (focus.length > 0 || following || compare !== null);
  return (
    <form
      className={s.review}
      onSubmit={(e) => {
        e.preventDefault();
        if (typeof preview === "string" || !ready) return;
        start({
          snapshot: initial.doc,
          anchors: preview.anchors,
          request: {
            range,
            passages: preview.anchors.map((a) => a.original),
            focus,
            question: question.trim(),
            followUp: following,
            compare,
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
      {selected && (
        <WholePiece>
          <input
            type="checkbox"
            checked={whole}
            onChange={(e) => {
              setWhole(e.target.checked);
              editor.setNearbyOnly(!e.target.checked);
            }}
          />
        </WholePiece>
      )}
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
      {(open > 0 || !!versions?.length) && (
        <fieldset className={s.since}>
          <legend>Your revision</legend>
          <label>
            <input
              type="checkbox"
              checked={following}
              disabled={!open}
              onChange={(e) => setFollow(e.target.checked)}
            />
            {open
              ? `Follow up on ${open} open ${open === 1 ? "note" : "notes"}`
              : "No open notes to follow up"}
          </label>
          {!selected && !!versions?.length && (
            <label>
              Compare with
              <select value={wanted} onChange={(e) => pickVersion(e.target.value)}>
                <option value="">Nothing</option>
                {versions.map((v) => (
                  <option key={v.version} value={v.version}>
                    {versionName(v)}
                  </option>
                ))}
              </select>
            </label>
          )}
          {unchanged && <p>The text is the same as that version, so there is nothing to compare.</p>}
          {typeof previous === "string" && <p role="alert">{previous}</p>}
          {!focus.length && (following || compare) && <p>No focus chosen: this looks for no new issues.</p>}
        </fieldset>
      )}
      {unlisted && <p role="alert">Earlier versions could not be read. {unlisted}</p>}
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
      {earlier.kept.length > 0 && (
        <details>
          <summary>
            Earlier notes included · {earlier.kept.length}
            {earlier.omitted > 0 && ` (${earlier.omitted} older left out)`}
          </summary>
          <p>
            With what you and the editor said, so it doesn't repeat itself. Private notes, and notes you never
            asked about, stay out.
          </p>
          <ol>
            {earlier.kept.map(({ id, open }) => (
              <li key={id}>
                {open ? "" : "Resolved · "}
                {editor.notes().find((n) => n.id === id)?.body}
              </li>
            ))}
          </ol>
        </details>
      )}
      {compare && Array.isArray(previous) && (
        <details>
          <summary>Earlier version to send · {previous.length} passages</summary>
          <ol>
            {previous.map((text, i) => (
              <li key={i}>{text}</li>
            ))}
          </ol>
        </details>
      )}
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
              {preview.blocks.map((b, i) =>
                "omitted" in b ? (
                  <li key={i} data-omitted>
                    Left out: {b.omitted}
                  </li>
                ) : (
                  preview.anchors.slice(b.from, b.to).map(({ original }, k) => (
                    <li key={`${i}-${k}`} value={b.from + k + 1} data-block={b.kind} data-first={k === 0}>
                      {original}
                    </li>
                  ))
                ),
              )}
            </ol>
          </details>
          {preview.skipped > 0 && (
            <p>
              {preview.skipped} {preview.skipped === 1 ? "block is" : "blocks are"} left out. The reviewer is
              told what kind of thing is there, not what it says.
            </p>
          )}
        </>
      )}
      <ModelPicker engine={engine} />
      <p>
        Starting a review sends the title “{titleOf(editor.base.sourceText, title)}”, what is listed above,
        your focus and question{selected && whole ? ", with the whole piece as background," : ""} to{" "}
        <b>
          {modelName(engine.model.id)} at {providerName(engine.model.provider)}
        </b>{" "}
        through your local Pi CLI, usually in up to {(focus.length ? 2 : 0) + (following || compare ? 2 : 0)}{" "}
        calls: each reading has a second call that checks it. Up to six new notes, no edits.
      </p>
      <footer>
        <button type="button" onClick={close}>
          Cancel
        </button>
        <button className={s.solid} type="submit" disabled={!ready}>
          Start review
        </button>
      </footer>
    </form>
  );
}

export function useReview(
  editor: RefObject<Editor | null>,
  review: Reviewer | undefined,
  model: Model | undefined,
  reveal: (id: number) => void,
  overview: (version: string) => void,
) {
  const active = useRef<AbortController | null>(null);
  const source = useRef<ReviewStart["snapshot"] | null>(null);
  const [pending, setPending] = useState(false),
    [message, setMessage] = useState(""),
    [version, setVersion] = useState("");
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
    if (!target || !review || !model || active.current) return;
    if (target.wg.state.doc !== snapshot) {
      setMessage(staleReview);
      return;
    }
    const control = new AbortController();
    active.current = control;
    source.current = snapshot;
    setPending(true);
    setMessage("");
    setVersion("");
    try {
      const result = await review({ ...request, model }, control.signal);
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
          label: `Review · ${modelName(model.id)}`,
          review: { model: modelName(model.id), at: Date.now() },
          body: comment,
          replies: [],
        });
      }
      const withheld = result.withheld ? ` ${result.withheld} withheld by the editorial check.` : "";
      const judged = new Map(result.followUps.map((f) => [f.note, f]));
      const at = Date.now();
      const followed = existing.map((n) => {
        const f = judged.get(n.id);
        // Still open about the very same words adds nothing to the thread.
        if (!f || n.closed || (f.verdict === "same" && f.about === lastSeen(n))) return n;
        const { verdict, comment: text, about } = f;
        const removed = n.detached ? { removed: true } : {};
        return {
          ...n,
          replies: [...n.replies, { by: "editor" as const, text, at, about, verdict, ...removed }],
        };
      });
      if (added.length || followed.some((n, i) => n !== existing[i])) {
        const notes = [...followed, ...added];
        if (JSON.stringify({ ...target.snapshot(), notes }).length > 2 * 1024 * 1024) {
          setMessage("Not enough space to save these notes. No notes added.");
          return;
        }
        target.setNotes(notes);
        const first = added[0] ?? followed.find((n, i) => n !== existing[i]);
        if (first) reveal(first.id);
      }
      const tally = tallyOf(result.followUps);
      const fresh = added.length
        ? `${added.length} review ${added.length === 1 ? "note" : "notes"} added.`
        : result.notes.length
          ? "These notes are already attached."
          : !request.focus.length
            ? ""
            : result.withheld
              ? "No new notes."
              : tally || result.overall
                ? "No new issues flagged."
                : "Review complete. No issues flagged.";
      setMessage(
        [tally && `Your open notes: ${tally}`, fresh].filter(Boolean).join(" ") +
          withheld +
          ` Cost about ${money(result.cost)}.`,
      );
      if (result.overall) setVersion(result.version);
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
        <span>
          {pending
            ? `Reading${model ? ` with ${modelName(model.id)}` : ""}… Editing will stop this review.`
            : message}
        </span>
        {!pending && version && <button onClick={() => overview(version)}>Read the overview</button>}
        <button onClick={pending ? stop : () => setMessage("")}>{pending ? "Stop review" : "Dismiss"}</button>
      </div>
    ) : null;
  return { pending, start, banner };
}
