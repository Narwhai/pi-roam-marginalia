import { useEffect, useRef, useState, type RefObject } from "react";
import {
  briefFields,
  briefLimit,
  messagesOf,
  questionLimit,
  unanswered,
  type Brief,
  type Discuss,
  type Message,
  type Recheck,
  type RecheckAll,
  type Reply,
} from "./conversation.ts";
import { isRevised, standing, tallyOf, verdicts } from "./revision.ts";
import { modelName, providerName, type Model } from "./engine.ts";
import type { Editor, Note } from "./editor.ts";
import s from "./desk.module.css";

export function BriefForm({
  brief,
  nearbyOnly,
  save,
  close,
}: {
  brief: Brief | undefined;
  nearbyOnly: boolean;
  save: (brief: Brief | undefined, nearbyOnly: boolean) => void;
  close: () => void;
}) {
  return (
    <form
      className={s.brief}
      onSubmit={(e) => {
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        const next: Brief = {};
        for (const [key] of briefFields) {
          const text = String(data.get(key) ?? "").trim();
          if (text) next[key] = text;
        }
        save(Object.keys(next).length ? next : undefined, !data.has("whole"));
      }}
    >
      <p>
        Your editor reads this with every review and every question about this manuscript. Leave anything
        blank. It is never exported.
      </p>
      {briefFields.map(([key, label, hint]) => (
        <label key={key}>
          {label}
          <textarea
            name={key}
            rows={2}
            maxLength={briefLimit}
            defaultValue={brief?.[key] ?? ""}
            placeholder={hint}
          />
        </label>
      ))}
      <WholePiece>
        <input type="checkbox" name="whole" defaultChecked={!nearbyOnly} />
      </WholePiece>
      <footer>
        <button type="button" onClick={close}>
          Cancel
        </button>
        <button className={s.solid}>Save brief</button>
      </footer>
    </form>
  );
}
/** The choice between the whole piece and only what is nearby, kept per manuscript. */
export function WholePiece({ children }: { children: React.ReactNode }) {
  return (
    <label className={s.whole}>
      {children}
      <span>
        Let the editor read the whole piece
        <small>
          As background for your questions, revision checks and reviews of a selection. Turned off, those send
          only the passage and the text near it. A review of the entire manuscript always reads all of it.
        </small>
      </span>
    </label>
  );
}
export function BriefSummary({ brief }: { brief: Brief | undefined }) {
  if (!brief) return <p>No writing brief yet. Add one with the Brief button to give the reviewer context.</p>;
  return (
    <details>
      <summary>Writing brief included</summary>
      <dl>
        {briefFields.map(([key, label]) =>
          brief[key] ? (
            <div key={key}>
              <dt>{label}</dt>
              <dd>{brief[key]}</dd>
            </div>
          ) : null,
        )}
      </dl>
    </details>
  );
}

export type Talk = {
  /** Whether requests send the whole piece as background. */
  whole: boolean;
  model: Model;
  /** The note whose question is being answered, or all revised ones. */
  pending: number | "all" | null;
  /** Another request is running, so a new one has to wait. */
  busy: boolean;
  problem: { note: number; text: string } | null;
  ask: (note: Note, question?: string) => void;
  /** Has the editor judge the note against the passage as it is now. */
  recheck: (note: Note) => void;
  /** The same for every revised note at once, and what came of it. */
  recheckAll: (count: number) => void;
  outcome: string;
  stop: () => void;
};
export function useTalk(
  editor: RefObject<Editor | null>,
  discuss: Discuss | undefined,
  recheck: Recheck | undefined,
  recheckAll: RecheckAll | undefined,
  model: Model | undefined,
  reviewing: boolean,
): Talk | undefined {
  const active = useRef<AbortController | null>(null);
  const [pending, setPending] = useState<number | "all" | null>(null);
  const [outcome, setOutcome] = useState("");
  const [problem, setProblem] = useState<Talk["problem"]>(null);
  useEffect(() => () => active.current?.abort(), []);
  if (!discuss || !recheck || !recheckAll || !model) return undefined;
  const append = (id: number, message: Message) => {
    const doc = editor.current;
    if (!doc) return;
    doc.setNotes(doc.notes().map((n) => (n.id === id ? { ...n, replies: [...n.replies, message] } : n)));
  };
  // Without a new question this retries the one still waiting in the thread.
  async function ask(note: Note, question?: string) {
    const target = editor.current;
    const text = question ?? unanswered(note.replies);
    if (!target || !text || active.current || reviewing) return;
    const control = new AbortController();
    active.current = control;
    setPending(note.id);
    setProblem(null);
    if (question) append(note.id, { by: "you", text: question, at: Date.now() });
    try {
      const result = await discuss!({ model: model!, note: note.id, question: text }, control.signal);
      if (control.signal.aborted || editor.current !== target) return;
      // The writer may keep typing meanwhile. The thread must still be waiting for this very answer.
      const now = target.notes().find((n) => n.id === note.id);
      if (!now || unanswered(now.replies) !== text) return;
      if (result.error) setProblem({ note: note.id, text: result.error });
      else append(note.id, { by: "editor", text: result.reply, at: Date.now(), about: result.about });
    } catch {
      if (!control.signal.aborted) setProblem({ note: note.id, text: "Connection interrupted. Try again." });
    } finally {
      if (active.current === control) {
        active.current = null;
        setPending(null);
      }
    }
  }
  async function check(note: Note) {
    const target = editor.current;
    if (!target || active.current || reviewing) return;
    const control = new AbortController();
    const removed = !!note.detached;
    active.current = control;
    setPending(note.id);
    setProblem(null);
    try {
      const { error, reply, about, verdict } = await recheck!(
        { model: model!, note: note.id },
        control.signal,
      );
      if (control.signal.aborted || editor.current !== target) return;
      if (error || !verdict) setProblem({ note: note.id, text: error });
      else
        append(note.id, {
          by: "editor",
          text: reply,
          at: Date.now(),
          about,
          verdict,
          ...(removed ? { removed } : {}),
        });
    } catch {
      if (!control.signal.aborted) setProblem({ note: note.id, text: "Connection interrupted. Try again." });
    } finally {
      if (active.current === control) {
        active.current = null;
        setPending(null);
      }
    }
  }
  async function checkAll(count: number) {
    const target = editor.current;
    if (!target || active.current || reviewing) return;
    const control = new AbortController();
    active.current = control;
    setPending("all");
    setProblem(null);
    setOutcome("");
    try {
      const { error, followUps } = await recheckAll!({ model: model! }, control.signal);
      if (control.signal.aborted || editor.current !== target) return;
      if (error) return setOutcome(error);
      const judged = new Map(followUps.map((f) => [f.note, f]));
      const at = Date.now();
      target.setNotes(
        target.notes().map((n) => {
          const f = judged.get(n.id);
          if (!f || n.closed) return n;
          const { comment: text, about, verdict } = f;
          const removed = n.detached ? { removed: true } : {};
          return {
            ...n,
            replies: [...n.replies, { by: "editor" as const, text, at, about, verdict, ...removed }],
          };
        }),
      );
      const missing = count - followUps.length;
      setOutcome(
        [tallyOf(followUps), missing > 0 && `${missing} got no answer. Check again.`]
          .filter(Boolean)
          .join(" "),
      );
    } catch {
      if (!control.signal.aborted) setOutcome("Connection interrupted. Try again.");
    } finally {
      if (active.current === control) {
        active.current = null;
        setPending(null);
      }
    }
  }
  return {
    whole: !editor.current?.nearbyOnly(),
    model,
    pending,
    busy: pending !== null || reviewing,
    problem,
    ask: (note, question) => void ask(note, question),
    recheck: (note) => void check(note),
    recheckAll: (count) => void checkAll(count),
    outcome,
    stop: () => {
      active.current?.abort();
      active.current = null;
      setPending(null);
    },
  };
}

/** The standalone preview's plain list of replies. */
export function Messages({ replies }: { replies: Reply[] }) {
  return replies.map((msg, i) => (
    <p key={i} className={s.reply}>
      <b>You</b> · {typeof msg === "string" ? msg : msg.text}
    </p>
  ));
}
export type Branch = "talk" | "private";
/** What is typed but not sent, kept by the card so that clicking elsewhere doesn't lose it. */
export type Unsent = Record<Branch, string>;
export const countsOf = (replies: Reply[]) => {
  const talk = messagesOf(replies).length;
  return { talk, private: replies.length - talk };
};
/** Under each comment, two branches: the conversation with the editor, and notes to self that are never sent. */
export function Branches({
  note,
  talk,
  current,
  unsent,
  type,
  keep,
}: {
  note: Note;
  talk: Talk;
  current: string;
  unsent: Unsent;
  type: (branch: Branch, text: string) => void;
  keep: (text: string) => void;
}) {
  const counts = countsOf(note.replies);
  const [branch, choose] = useState<Branch>(
    (counts.private && !counts.talk && !unsent.talk) || (unsent.private && !unsent.talk) ? "private" : "talk",
  );
  const label = (name: string, count: number) => (count ? `${name} · ${count}` : name);
  const value = unsent[branch].trim();
  const mine = talk.pending === note.id;
  const waiting = unanswered(note.replies) !== undefined;
  // A verdict of settled has nothing left to look for.
  const sharedAndOpen =
    (!!note.review || counts.talk > 0) &&
    !waiting &&
    standing(note, note.detached ? "" : current) !== "settled";
  const problem = talk.problem?.note === note.id ? talk.problem.text : "";
  const revised = isRevised(note, current);
  return (
    <div className={s.branches} data-branch={branch}>
      <div className={s.fork}>
        <button aria-pressed={branch === "talk"} onClick={() => choose("talk")}>
          {label("Conversation", counts.talk)}
        </button>
        <button aria-pressed={branch === "private"} onClick={() => choose("private")}>
          {label("Private notes", counts.private)}
        </button>
      </div>
      {note.replies.map((msg, i) =>
        typeof msg === "string"
          ? branch === "private" && (
              <p key={i} className={s.reply} data-by="self">
                {msg}
              </p>
            )
          : branch === "talk" && (
              <p key={i} className={s.reply} data-by={msg.by}>
                <b>{msg.by === "you" ? "You" : "Editor"}</b> ·{" "}
                {msg.verdict && (
                  <>
                    <b data-verdict={msg.verdict}>{verdicts[msg.verdict]}</b>{" "}
                  </>
                )}
                {msg.text}
                {msg.about !== undefined && current !== msg.about && (
                  <small>About an earlier version of this passage</small>
                )}
              </p>
            ),
      )}
      {note.closed ? (
        !counts[branch] && (
          <p className={s.none}>{branch === "talk" ? "No conversation." : "No private notes."}</p>
        )
      ) : (
        <div className={s.composer}>
          {branch === "talk" &&
            (mine ? (
              <p role="status">
                The editor is reading… <button onClick={talk.stop}>Stop</button>
              </p>
            ) : (
              <>
                {(waiting || problem) && (
                  <p role="status">
                    {problem || "No answer yet."}{" "}
                    {waiting && (
                      <button disabled={talk.busy} onClick={() => talk.ask(note)}>
                        Try again
                      </button>
                    )}
                  </p>
                )}
                {!revised && talk.whole && sharedAndOpen && (
                  <p className={s.again}>
                    Answered it somewhere else?{" "}
                    <button disabled={talk.busy} onClick={() => talk.recheck(note)}>
                      Check again
                    </button>
                  </p>
                )}
                {revised && (
                  <p className={s.revised}>
                    {note.detached ? "You removed this passage." : "You changed this passage."}{" "}
                    <button disabled={talk.busy} onClick={() => talk.recheck(note)}>
                      Check my revision
                    </button>
                  </p>
                )}
              </>
            ))}
          <textarea
            key={branch}
            aria-label={branch === "talk" ? "Message to the editor" : "Private note"}
            rows={2}
            maxLength={questionLimit}
            placeholder={branch === "talk" ? "Ask, explain or push back…" : "A note to yourself…"}
            value={unsent[branch]}
            onChange={(e) => type(branch, e.target.value)}
          />
          <div>
            <button
              className={s.solid}
              disabled={!value || (branch === "talk" && talk.busy)}
              onClick={() => {
                if (branch === "talk") talk.ask(note, value);
                else keep(value);
                type(branch, "");
              }}
            >
              {branch === "talk" ? "Ask editor" : "Save note"}
            </button>
          </div>
          <small>
            {branch === "talk"
              ? `Asking or checking sends the title, this note, its passage, ${talk.whole ? "the whole piece as background" : "its section heading, nearby text"}, your brief and this conversation to ${modelName(talk.model.id)} at ${providerName(talk.model.provider)}.`
              : "Only for you. Never sent to the editor or exported."}
          </small>
        </div>
      )}
    </div>
  );
}
