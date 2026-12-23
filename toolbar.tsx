import { useEffect } from "react";
import { Command, setTextblockType, type Menu } from "wordgard/command";
import { undoButton, redoButton } from "wordgard/history";
import { Heading, Paragraph, CodeBlock } from "wordgard/types";
import * as schema from "wordgard/schema";
import type { Wordgard } from "wordgard/editor";
import { focusKeys } from "./look-ui.tsx";
import s from "./desk.module.css";

const mac = /Mac|iPhone|iPad/.test(navigator.platform);
const mod = mac ? "⌘" : "Ctrl";
const alt = mac ? "Option" : "Alt";
const blocks = [Paragraph, ...[1, 2, 3, 4, 5, 6].map((n) => Heading.of(n)), CodeBlock];
const blockNames = [
  "Paragraph",
  "Heading 1",
  "Heading 2",
  "Heading 3",
  "Heading 4",
  "Heading 5",
  "Heading 6",
  "Code block",
];
const icons = {
  undo: "M8 4 3 9l5 5M3 9h11a6 6 0 0 1 0 12h-3",
  redo: "m16 4 5 5-5 5m5-5H10a6 6 0 0 0 0 12h3",
  bold: "M6 4h7a4 4 0 1 1 0 8H6zM6 12h8a4 4 0 0 1 0 8H6z",
  italic: "M10 4h10M4 20h10M15 4 9 20",
  strike: "M17 7c0-4-10-5-10 0 0 1 .5 2 2 2.7M3 12h18m-6 2c5 3 0 7-4 6-2 0-4-1-4.5-3",
  code: "m7 6-5 6 5 6m10-12 5 6-5 6M14 4l-4 16",
  link: "M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7L12 5m2 6a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7L12 19",
  bullets: "M9 6h12M9 12h12M9 18h12M3 6h1m-1 6h1m-1 6h1",
  numbers: "M10 6h11M10 12h11M10 18h11M3 5l1-1v5M3 14c.5-2 4-1 2.5 1L3 18h3",
  quote: "M10 6H4v7h6v-3c0 6-2 8-5 9M21 6h-6v7h6v-3c0 6-2 8-5 9",
  keyboard: "M2 5h20v14H2zM6 9h.1M10 9h.1M14 9h.1M18 9h.1M6 12h.1M10 12h.1M14 12h.1M18 12h.1M8 15h8",
};
function Glyph({ name }: { name: keyof typeof icons }) {
  return (
    <svg
      aria-hidden="true"
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={name === "bold" ? 2.8 : 1.9}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={icons[name]} />
    </svg>
  );
}
const tools = [
  ["Undo", "undo", undoButton, "Z"],
  ["Redo", "redo", redoButton, mac ? "Shift+Z" : "Y"],
  ["Bold", "bold", schema.strong.button, "B"],
  ["Italic", "italic", schema.emphasis.button, "I"],
  ["Strikethrough", "strike", schema.strikethrough.button, "Shift+X"],
  ["Inline code", "code", schema.code.button, "`"],
  ["Link", "link", schema.link.button, "K"],
  ["Bulleted list", "bullets", schema.bulletList.toggleButton, "Shift+8"],
  ["Numbered list", "numbers", schema.orderedList.toggleButton, "Shift+7"],
  ["Block quote", "quote", schema.blockquote.button, "Shift+9"],
] as const satisfies readonly (readonly [string, keyof typeof icons, Menu.Button, string])[];

function changeBlock(wg: Wordgard, index: number) {
  Command.dispatch(wg, setTextblockType, blocks[index]);
  wg.focus();
}
export function ShortcutGuide() {
  const shortcuts = [
    ["Paragraph", `${alt}+0`],
    ["Heading 1–6", `${alt}+1–6`],
    ["Code block", `${alt}+7`],
    ...tools.map(([name, , , key]) => [name, key]),
    ["Focus mode", "Shift+F"],
  ];
  return (
    <>
      <div className={s.shortcuts}>
        {shortcuts.map(([name, key]) => (
          <div key={name}>
            <span>{name}</span>
            <kbd>
              {mod}+{key}
            </kbd>
          </div>
        ))}
      </div>
      <p>
        At the start of a paragraph, type <code>#</code>, <code>##</code>, <code>-</code>, <code>1.</code> or{" "}
        <code>&gt;</code> followed by a space. Select text before adding a link or note.
      </p>
    </>
  );
}
export function Toolbar({
  wg,
  help,
  note,
  hidden,
  toggle,
  look,
  focus,
}: {
  wg?: Wordgard;
  help: () => void;
  note?: () => void;
  hidden: boolean;
  toggle: () => void;
  /** Opens the text settings, and says whether they are. */
  look: { shown: boolean; toggle: () => void };
  focus: () => void;
}) {
  // Only the manuscript receives extra shortcuts. Wordgard supplies the normal
  // text and history bindings, as well as Ctrl+Shift+0…6 for block styles.
  useEffect(() => {
    if (!wg) return;
    function keydown(e: KeyboardEvent) {
      if (
        !wg ||
        e.isComposing ||
        e.defaultPrevented ||
        !(mac ? e.metaKey : e.ctrlKey) ||
        e.getModifierState("AltGraph")
      )
        return;
      const digit = /^Digit(\d)$/.exec(e.code)?.[1];
      if (e.altKey && !e.shiftKey && digit !== undefined && Number(digit) < blocks.length) {
        e.preventDefault();
        e.stopPropagation();
        changeBlock(wg, Number(digit));
        return;
      }
      if (e.shiftKey && !e.altKey) {
        const tool = tools.find((t) => t[3] === `Shift+${digit ?? e.key.toUpperCase()}`);
        if (tool) {
          e.preventDefault();
          e.stopPropagation();
          Command.dispatch(wg, tool[2].run);
        }
      }
    }
    wg.contentDOM.addEventListener("keydown", keydown, true);
    return () => wg.contentDOM.removeEventListener("keydown", keydown, true);
  }, [wg]);
  const tag = wg?.state.sel.head.textblockParent?.tag;
  const index = Math.max(
    0,
    blocks.findIndex((block) => tag?.eq(block)),
  );
  function group(start: number, end: number) {
    return (
      <div className={s.group}>
        {tools.slice(start, end).map(([name, icon, item, shortcut]) => (
          <button
            key={name}
            aria-label={name}
            title={`${name} · ${mod}+${shortcut}${icon === "link" ? " (select text first)" : ""}`}
            disabled={!wg || item.enable?.(wg.state) === false}
            aria-pressed={wg && item.active?.(wg.state)}
            onClick={() => {
              if (wg) {
                wg.focus();
                Command.dispatch(wg, item.run);
              }
            }}
          >
            <Glyph name={icon} />
          </button>
        ))}
      </div>
    );
  }
  return (
    <div
      className={s.toolbar}
      role="group"
      aria-label="Manuscript formatting"
      onMouseDown={(e) => {
        if ((e.target as Element).closest("button")) e.preventDefault();
      }}
    >
      {group(0, 2)}
      <select
        aria-label="Paragraph style"
        disabled={!wg}
        title={`Paragraph style · ${mod}+${alt}+0–7`}
        value={index}
        onChange={(e) => {
          if (wg) changeBlock(wg, Number(e.target.value));
        }}
      >
        {blockNames.map((name, i) => (
          <option key={name} value={i}>
            {name}
          </option>
        ))}
      </select>
      {group(2, 7)}
      {group(7, 10)}
      <button
        title={note ? "Add a margin note" : "Select text in the manuscript first"}
        disabled={!note}
        onClick={note}
      >
        ＋ Note
      </button>
      <div className={s.extras}>
        <button
          data-look
          className={s.aa}
          aria-label="Text and focus"
          title="Font, size, line width and focus mode"
          aria-expanded={look.shown}
          onClick={look.toggle}
        >
          Aa
        </button>
        <button title={`Focus mode (${focusKeys})`} onClick={focus}>
          Focus
        </button>
        <button aria-label="Keyboard shortcuts" title="Keyboard shortcuts" onClick={help}>
          <Glyph name="keyboard" />
        </button>
        <button onClick={toggle}>{hidden ? "Show notes" : "Hide notes"}</button>
      </div>
    </div>
  );
}
