import { Fragment, useEffect, useId, useMemo, useRef, useState } from "react";
import {
  activities,
  amount,
  keyOf,
  modelName,
  money,
  providerName,
  type Activity,
  type Model,
  type Usage,
  type Use,
} from "./engine.ts";
import s from "./engine-ui.module.css";

/** The model the editor runs on, as the library knows it. */
export type Engine = {
  model: Model;
  /** `undefined` while they are being read. */
  models?: Model[];
  error?: string;
  choose: (model: Model) => void;
};
/** Every word typed has to be in the model's or provider's name, in any order. */
export function matching(models: Model[], query: string) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return models.filter((m) => {
    const names = `${keyOf(m)} ${modelName(m.id)} ${providerName(m.provider)}`.toLowerCase();
    return words.every((word) => names.includes(word));
  });
}
export function ModelPicker({ engine: { model, models, error, choose } }: { engine: Engine }) {
  const [open, setOpen] = useState(false);
  const [query, search] = useState("");
  const [at, move] = useState(0);
  const id = useId();
  const button = useRef<HTMLButtonElement>(null),
    list = useRef<HTMLUListElement>(null);
  const missing = !!models && !models.some((m) => keyOf(m) === keyOf(model));
  const found = useMemo(() => matching(models ?? [], query), [models, query]);
  useEffect(() => {
    list.current?.querySelector('[data-on="true"]')?.scrollIntoView({ block: "nearest" });
  }, [at, open, query]);
  const close = () => {
    setOpen(false);
    button.current?.focus();
  };
  const pick = (next: Model | undefined) => {
    if (!next) return;
    choose(next);
    close();
  };
  return (
    <div className={s.picker}>
      <div className={s.current}>
        <span id={`${id}-label`}>Model</span>
        <button
          ref={button}
          type="button"
          disabled={!models?.length}
          aria-expanded={open}
          aria-labelledby={`${id}-label ${id}-now`}
          onClick={() => {
            if (open) return close();
            search("");
            move(
              Math.max(
                0,
                models!.findIndex((m) => keyOf(m) === keyOf(model)),
              ),
            );
            setOpen(true);
          }}
        >
          <span id={`${id}-now`}>
            {modelName(model.id)} <small>{providerName(model.provider)}</small>
          </span>
          <span aria-hidden="true">{open ? "▴" : "▾"}</span>
        </button>
      </div>
      {open && (
        <div className={s.list}>
          <input
            autoFocus
            role="combobox"
            aria-label="Search models"
            aria-expanded="true"
            aria-controls={`${id}-list`}
            aria-activedescendant={found[at] ? `${id}-${at}` : undefined}
            placeholder={`Search ${models!.length} models or providers…`}
            value={query}
            onChange={(e) => {
              search(e.target.value);
              move(0);
            }}
            onKeyDown={(e) => {
              const step = { ArrowDown: 1, ArrowUp: -1, PageDown: 8, PageUp: -8 }[e.key];
              if (step) move(Math.min(found.length - 1, Math.max(0, at + step)));
              else if (e.key === "Enter") pick(found[at]);
              else if (e.key === "Escape") close();
              else return;
              // Neither submit the form nor close the dialog around this.
              e.preventDefault();
              e.stopPropagation();
            }}
          />
          <ul ref={list} id={`${id}-list`} role="listbox" aria-label="Models">
            {found.map((m, i) => (
              <Fragment key={keyOf(m)}>
                {m.provider !== found[i - 1]?.provider && (
                  <li className={s.group} role="presentation">
                    {providerName(m.provider)}
                  </li>
                )}
                <li
                  id={`${id}-${i}`}
                  className={s.option}
                  role="option"
                  aria-selected={keyOf(m) === keyOf(model)}
                  data-on={i === at}
                  onMouseMove={() => move(i)}
                  onClick={() => pick(m)}
                >
                  <span>{modelName(m.id)}</span>
                  <small>{m.id}</small>
                </li>
              </Fragment>
            ))}
          </ul>
          {!found.length && <p>No model matches “{query}”.</p>}
        </div>
      )}
      {error && <p role="alert">{error}</p>}
      {missing && (
        <p role="alert">
          Your Pi CLI is no longer signed in for {modelName(model.id)} at {providerName(model.provider)}.
          Choose another model.
        </p>
      )}
    </div>
  );
}

const day = 24 * 60 * 60 * 1000;
const periods = [
  ["Last 7 days", 7],
  ["Last 30 days", 30],
  ["All time", 0],
] as const;
/** Adds rows up by `key`, the most expensive first. */
function by(rows: Use[], key: (use: Use) => string) {
  const sums = new Map<string, { name: string; actions: number; tokens: number; cost: number }>();
  for (const use of rows) {
    const name = key(use);
    const sum = sums.get(name) ?? { name, actions: 0, tokens: 0, cost: 0 };
    sum.actions += use.actions;
    sum.tokens += use.input + use.output;
    sum.cost += use.cost;
    sums.set(name, sum);
  }
  return [...sums.values()].sort((a, b) => b.cost - a.cost || b.tokens - a.tokens);
}
export function EnginePanel({
  engine,
  read,
  titleOf,
}: {
  engine: Engine;
  read: (since: number) => Promise<Usage>;
  titleOf: (manuscript: string) => string;
}) {
  const [days, setDays] = useState(30);
  const [state, set] = useState<{ usage?: Usage; error?: string }>({});
  useEffect(() => {
    let live = true;
    read(days ? Date.now() - days * day : 0).then(
      (usage) => live && set({ usage }),
      (e) => live && set({ error: e instanceof Error ? e.message : String(e) }),
    );
    return () => {
      live = false;
    };
  }, [days]);
  const { usage, error } = state;
  const all = usage && by(usage.totals, () => "all")[0];
  const unfinished = usage?.totals.reduce((n, use) => n + use.unfinished, 0) ?? 0;
  const table = (title: string, key: (use: Use) => string) => (
    <table>
      <thead>
        <tr>
          <th>{title}</th>
          <th>Used</th>
          <th>Tokens</th>
          <th>Cost</th>
        </tr>
      </thead>
      <tbody>
        {by(usage!.totals, key).map((row) => (
          <tr key={row.name}>
            <td>{row.name}</td>
            <td>{row.actions}×</td>
            <td>{amount(row.tokens)}</td>
            <td>{money(row.cost)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
  return (
    <>
      <ModelPicker engine={engine} />
      <p>
        Every review, question and check uses this model, and sends its text to that provider. The editorial
        rules were tuned on GPT-6 Luna: another model may judge differently, or need more tries to answer in
        the right form.
      </p>
      <label>
        Usage
        <select value={days} onChange={(e) => setDays(Number(e.target.value))}>
          {periods.map(([label, value]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </label>
      {error && <p role="alert">{error}</p>}
      {!usage && !error && <p>Reading usage…</p>}
      {usage && !all && <p>Nothing used in this period. Counting started with version 0.6.</p>}
      {usage && all && (
        <>
          <p data-total>
            <b>{money(all.cost)}</b> {all.actions} {all.actions === 1 ? "request" : "requests"} ·{" "}
            {amount(all.tokens)} tokens
          </p>
          {table("Model", (use) => `${modelName(use.id)} · ${providerName(use.provider)}`)}
          {table("Activity", (use) => activities[use.kind])}
          {table("Manuscript", (use) => titleOf(use.manuscript))}
          <details>
            <summary>Latest requests</summary>
            <ul>
              {usage.recent.map((use, i) => (
                <li key={i}>
                  {new Date(use.at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })} ·{" "}
                  {single[use.kind]} · {titleOf(use.manuscript)} · {modelName(use.id)} · {amount(use.input)}{" "}
                  in, {amount(use.output)} out · {money(use.cost)}
                </li>
              ))}
            </ul>
          </details>
          <p>
            Costs are the Pi CLI's estimates at list price. A subscription such as Codex or Copilot isn't
            billed this way: there they show relative use, not a charge.
            {unfinished > 0 &&
              ` ${unfinished} stopped or failed ${unfinished === 1 ? "call" : "calls"} reported no usage and may have cost something.`}
          </p>
        </>
      )}
    </>
  );
}
const single: Record<Activity, string> = { review: "Review", reply: "Question", check: "Revision check" };
