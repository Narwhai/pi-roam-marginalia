import { useEffect, useRef } from "react";
import { defaultLook, fonts, schemes, sizes, spacings, widths, type Look } from "./type.ts";
import s from "./desk.module.css";

const mac = /Mac|iPhone|iPad/.test(navigator.platform);
export const focusKeys = mac ? "⌘+Shift+F" : "Ctrl+Shift+F";
function Choice<K extends string>({
  label,
  of,
  value,
  choose,
}: {
  label: string;
  of: Record<K, string>;
  value: K;
  choose: (value: K) => void;
}) {
  return (
    <div className={s.choice} role="group" aria-label={label}>
      <span>{label}</span>
      <div>
        {(Object.keys(of) as K[]).map((key) => (
          <button key={key} aria-pressed={value === key} onClick={() => choose(key)}>
            {of[key]}
          </button>
        ))}
      </div>
    </div>
  );
}
/** The "Aa" panel: what it changes shows on the page beside it at once. */
export function LookPanel({
  look,
  set,
  focus,
  close,
}: {
  look: Look;
  set: (look: Look) => void;
  focus: () => void;
  close: () => void;
}) {
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    panel.current?.querySelector<HTMLElement>('[aria-pressed="true"]')?.focus();
    const away = (e: PointerEvent) => {
      const at = e.composedPath();
      if (!at.includes(panel.current!) && !at.some((n) => n instanceof HTMLElement && n.dataset.look))
        close();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      close();
    };
    window.addEventListener("pointerdown", away, true);
    window.addEventListener("keydown", key, true);
    return () => {
      window.removeEventListener("pointerdown", away, true);
      window.removeEventListener("keydown", key, true);
    };
  }, []);
  const size = (by: number) =>
    set({ ...look, size: Math.min(sizes.max, Math.max(sizes.min, look.size + by)) });
  return (
    <div ref={panel} className={s.look} role="dialog" aria-label="Text and focus">
      <div className={s.fonts} role="group" aria-label="Font">
        {(Object.keys(fonts) as (keyof typeof fonts)[]).map((font) => (
          <button
            key={font}
            aria-pressed={look.font === font}
            onClick={() => set({ ...look, font })}
            title={fonts[font].about}
          >
            <span style={{ fontFamily: fonts[font].stack }}>{fonts[font].name}</span>
            <small>{fonts[font].about}</small>
          </button>
        ))}
      </div>
      <div className={s.choice} role="group" aria-label="Text size">
        <span>Text size</span>
        <div>
          <button aria-label="Smaller text" disabled={look.size <= sizes.min} onClick={() => size(-1)}>
            A−
          </button>
          <output>{look.size}</output>
          <button aria-label="Larger text" disabled={look.size >= sizes.max} onClick={() => size(1)}>
            A＋
          </button>
        </div>
      </div>
      <Choice
        label="Line width"
        of={
          { narrow: "Narrow", medium: "Medium", wide: "Wide" } satisfies Record<keyof typeof widths, string>
        }
        value={look.width}
        choose={(width) => set({ ...look, width })}
      />
      <Choice
        label="Line spacing"
        of={
          { close: "Close", normal: "Normal", airy: "Airy" } satisfies Record<keyof typeof spacings, string>
        }
        value={look.spacing}
        choose={(spacing) => set({ ...look, spacing })}
      />
      <Choice
        label="Colours"
        of={schemes}
        value={look.scheme}
        choose={(scheme) => set({ ...look, scheme })}
      />
      <fieldset>
        <legend>
          Focus mode <kbd>{focusKeys}</kbd>
        </legend>
        <label>
          <input
            type="checkbox"
            checked={look.dim}
            onChange={(e) => set({ ...look, dim: e.target.checked })}
          />
          Dim all but the current paragraph
        </label>
        <label>
          <input
            type="checkbox"
            checked={look.steady}
            onChange={(e) => set({ ...look, steady: e.target.checked })}
          />
          Keep the line I'm writing at one height
        </label>
      </fieldset>
      <footer>
        <button onClick={() => set(defaultLook)}>Reset</button>
        <button
          className={s.solid}
          onClick={() => {
            close();
            focus();
          }}
        >
          Start focus mode
        </button>
      </footer>
      <small>Kept on this device, for all manuscripts. Your text and files are never changed.</small>
    </div>
  );
}
