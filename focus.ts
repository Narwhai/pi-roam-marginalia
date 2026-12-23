import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import type { Editor } from "./editor.ts";
import type { Look } from "./type.ts";

/** The top-level blocks the selection is in, counted from one as CSS does. */
function blocksAt(doc: Editor) {
  const { selection, doc: text } = doc.wg.state;
  if (!selection) return undefined;
  let at = 0,
    first = 0,
    last = 0;
  for (const [i, block] of text.content.entries()) {
    if (at <= selection.from) first = i + 1;
    if (at < Math.max(selection.to, selection.from + 1)) last = i + 1;
    at += block.length;
  }
  return first ? { first, last: Math.max(first, last) } : undefined;
}
/** How far down the page the line being written stays. */
const height = 0.42;

/**
 * Focus mode: its keys, the faded paragraphs, and the steady line. The line is only moved after a key was pressed, so
 * that a click or a scroll never makes the page jump. Answers whether the pointer moved a moment ago.
 */
export function useFocus({
  doc,
  holder,
  scroller,
  focus,
  setFocus,
  look,
  busy,
}: {
  doc: Editor | null;
  holder: RefObject<HTMLElement | null>;
  scroller: RefObject<HTMLElement | null>;
  focus: boolean;
  setFocus: (focus: boolean) => void;
  look: Look;
  /** A dialog is open, which Escape closes first. */
  busy: boolean;
}) {
  const [moved, setMoved] = useState(false);
  const typing = useRef(false);
  const now = useRef({ focus, busy });
  now.current = { focus, busy };
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      typing.current = true;
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && !e.altKey && e.key.toLowerCase() === "f") {
        e.preventDefault();
        if (!e.repeat && !now.current.busy) setFocus(!now.current.focus);
      } else if (e.key === "Escape" && now.current.focus && !now.current.busy) setFocus(false);
    };
    const pointer = () => {
      typing.current = false;
    };
    window.addEventListener("keydown", key);
    window.addEventListener("pointerdown", pointer, true);
    window.addEventListener("wheel", pointer, { capture: true, passive: true });
    return () => {
      window.removeEventListener("keydown", key);
      window.removeEventListener("pointerdown", pointer, true);
      window.removeEventListener("wheel", pointer, true);
    };
  }, []);
  useEffect(() => {
    if (!focus) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const show = () => {
      setMoved(true);
      clearTimeout(timer);
      timer = setTimeout(() => setMoved(false), 1600);
    };
    show();
    window.addEventListener("pointermove", show);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("pointermove", show);
      setMoved(false);
    };
  }, [focus]);
  // Entering or leaving keeps the place, and the writer can go on typing.
  useLayoutEffect(() => {
    if (!doc) return;
    if (focus) doc.wg.focus();
    const frame = requestAnimationFrame(() => {
      const head = doc.wg.state.selection?.head;
      const view = scroller.current;
      if (head === undefined || !view) return;
      const line = doc.wg.coordsAtPos(head);
      const box = view.getBoundingClientRect();
      view.scrollTop += line.top - box.top - box.height * height;
    });
    return () => cancelAnimationFrame(frame);
  }, [focus]);

  const range = focus && look.dim && doc ? blocksAt(doc) : undefined;
  const first = range?.first,
    last = range?.last;
  useLayoutEffect(() => {
    const root = holder.current?.shadowRoot;
    if (!root || first === undefined) return;
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(
      `:host wg-content>*{transition:opacity .18s}:host wg-content>:not(:nth-child(n+${first}):nth-child(-n+${last})){opacity:.3}`,
    );
    root.adoptedStyleSheets.push(sheet);
    return () => {
      root.adoptedStyleSheets = root.adoptedStyleSheets.filter((s) => s !== sheet);
    };
  }, [first, last, doc]);

  const head = doc?.wg.state.selection?.head;
  const text = doc?.wg.state.doc;
  useLayoutEffect(() => {
    const view = scroller.current;
    if (!focus || !look.steady || !typing.current || !doc || !view || head === undefined) return;
    const line = doc.wg.coordsAtPos(head);
    const box = view.getBoundingClientRect();
    const by = line.top - box.top - box.height * height;
    if (Math.abs(by) > 2) view.scrollTop += by;
  }, [head, text, focus, look.steady]);
  return moved;
}
