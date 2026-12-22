import { diffWordsWithSpace } from "diff";
import { useEffect, useMemo, useState } from "react";
import { money } from "./engine.ts";
import type { Editor } from "./editor.ts";
import {
  docOf,
  importedVersion,
  improvements,
  intentions,
  textOf,
  versionName,
  type Overall,
  type Version,
} from "./revision.ts";
import s from "./desk.module.css";

/** What the library knows of a manuscript's past. Each rejects with words to show. */
export type Past = {
  list: () => Promise<Version[]>;
  read: (version: string) => Promise<string>;
  keep: () => Promise<Version>;
  /** Opens a version as a manuscript of its own. */
  copy: (body: string, name: string) => void;
};
const why = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Every version, newest first; `reload` reads them again. */
export function useVersions(past: Past) {
  const [state, set] = useState<{ versions?: Version[]; error?: string }>({});
  const [round, reload] = useState(0);
  useEffect(() => {
    let live = true;
    past.list().then(
      (versions) => live && set({ versions }),
      (e) => live && set({ error: why(e) }),
    );
    return () => {
      live = false;
    };
  }, [round]);
  return { ...state, reload: () => reload((n) => n + 1) };
}
/** The stored text of `version`, once read. */
export function useVersion(past: Past, version: string | null) {
  const [state, set] = useState<{ version: string; body?: string; error?: string }>();
  useEffect(() => {
    if (version === null) return;
    let live = true;
    past.read(version).then(
      (body) => live && set({ version, body }),
      (e) => live && set({ version, error: why(e) }),
    );
    return () => {
      live = false;
    };
  }, [version]);
  return state && state.version === version ? state : undefined;
}

export function OverallView({ overall }: { overall: Overall }) {
  return (
    <div className={s.overall}>
      <p>
        <b data-tone={overall.improved}>{improvements[overall.improved]}</b>
        <b data-tone={overall.intention}>{intentions[overall.intention]}</b>
      </p>
      <p>{overall.text}</p>
    </div>
  );
}

export function History({ past, editor, first }: { past: Past; editor: Editor; first: string | null }) {
  const { versions, error, reload } = useVersions(past);
  const [picked, pick] = useState(first);
  const [problem, setProblem] = useState("");
  const [saving, setSaving] = useState(false);
  const chosen = versions?.find((v) => v.version === picked) ?? versions?.[0];
  const stored = useVersion(past, chosen?.version ?? null);
  const parts = useMemo(() => {
    if (!stored?.body) return undefined;
    const before = textOf(docOf(stored.body)),
      now = textOf(editor.wg.state.doc.toJSON());
    if (before === now) return [];
    return diffWordsWithSpace(before, now, { maxEditLength: 4000 }) ?? "large";
  }, [stored?.body]);
  const named = (id: string) => {
    const v = versions?.find((v) => v.version === id);
    return v ? versionName(v) : "an earlier version";
  };
  const counted = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
  return (
    <div className={s.history}>
      <p>
        Every review keeps a copy of the text it read. Save one yourself before a big change. Copies never
        change and are not exported.
      </p>
      <button
        className={s.solid}
        disabled={saving}
        onClick={() => {
          setSaving(true);
          setProblem("");
          past
            .keep()
            .then(
              ({ version }) => {
                pick(version);
                reload();
              },
              (e) => setProblem(why(e)),
            )
            .finally(() => setSaving(false));
        }}
      >
        Save this version
      </button>
      {(problem || error) && <p role="alert">{problem || error}</p>}
      {!versions && !error && <p>Reading history…</p>}
      {versions?.length === 0 && <p>No versions yet.</p>}
      {chosen && versions && (
        <>
          <ul aria-label="Versions">
            {versions.map((v) => (
              <li key={v.version}>
                <button aria-pressed={v === chosen} onClick={() => pick(v.version)}>
                  <span>{versionName(v)}</span>
                  <small>
                    {counted(v.words, "word")}
                    {v.review &&
                      ` · ${v.review.scope === "selection" ? "selection · " : ""}${counted(v.review.notes, "new note")}`}
                    {!!v.review?.followUps && ` · ${v.review.followUps} followed up`}
                    {v.review?.model && ` · ${v.review.model}`}
                    {v.review?.cost !== undefined && ` · ${money(v.review.cost)}`}
                  </small>
                </button>
              </li>
            ))}
          </ul>
          {chosen.review?.overall && (
            <section>
              <h3>Compared with {named(chosen.review.comparedWith)}</h3>
              <OverallView overall={chosen.review.overall} />
            </section>
          )}
          <section>
            <h3>Changes since this version</h3>
            {stored?.error ? (
              <p role="alert">{stored.error}</p>
            ) : !parts ? (
              <p>Comparing…</p>
            ) : parts === "large" ? (
              <p>Too much has changed to show word by word. Open the version to read it.</p>
            ) : !parts.length ? (
              <p>No changes to the text.</p>
            ) : (
              <pre>
                {parts.map((part, i) => (
                  <span key={i} data-diff={part.added ? "add" : part.removed ? "remove" : "keep"}>
                    {part.value}
                  </span>
                ))}
              </pre>
            )}
          </section>
          <footer>
            <span>{chosen.version === importedVersion ? "Your original file" : ""}</span>
            <button disabled={!stored?.body} onClick={() => past.copy(stored!.body!, versionName(chosen))}>
              Open as a new manuscript
            </button>
          </footer>
        </>
      )}
    </div>
  );
}
