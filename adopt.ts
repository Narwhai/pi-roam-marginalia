import { diffArrays } from "diff";
import { type Schema, type Slice, Token } from "wordgard/doc";
import type { Rich } from "./markdown.ts";

type Tokens = Slice["content"];
type Unit = { key: string; size: number; tokens: Token.JSON[] };
/** A block as units small enough to keep what surrounds an edit: its tags, its breaks, and each word of its text. */
function unitsOf(node: Rich): Unit[] {
  if (node.type === "Text")
    return (String(node.param).match(/\s+|[\p{L}\p{N}]+|[^\s\p{L}\p{N}]/gu) ?? []).map((word) => {
      const token = { ...node, param: word };
      return { key: JSON.stringify(token), size: word.length, tokens: [token] };
    });
  if (
    !node.content &&
    !/^(Paragraph|Heading|CodeBlock|Blockquote|BulletList|OrderedList|ListItem)$/.test(node.type)
  )
    return [{ key: JSON.stringify(node), size: 1, tokens: [node] }];
  const { content = [], ...tag } = node;
  return [
    { key: JSON.stringify(tag), size: 1, tokens: [tag as Token.JSON] },
    ...content.flatMap(unitsOf),
    { key: ".", size: 1, tokens: ["."] },
  ];
}
const sizeOf = (units: Unit[]) => units.reduce((n, u) => n + u.size, 0);
/** The changes that turn one document into another, as small as is quick to find. */
export function changesBetween(schema: Schema, before: Rich, after: Rich) {
  const changes: { from: number; to: number; insert: Tokens }[] = [];
  let at = 0;
  const change = (removed: Unit[], added: Unit[]) => {
    const to = at + sizeOf(removed);
    const tokens = added.flatMap((u) => u.tokens).map((t) => Token.fromJSON(schema, t)) as unknown as Tokens;
    changes.push({ from: at, to, insert: tokens });
    at = to;
  };
  const refine = (removed: Unit[], added: Unit[]) => {
    const parts = diffArrays(removed, added, { comparator: (a, b) => a.key === b.key, maxEditLength: 3000 });
    if (!parts) return change(removed, added);
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      if (!part.added && !part.removed) {
        at += sizeOf(part.value);
        continue;
      }
      const next = parts[i + 1];
      const pair = next && (next.added || next.removed) ? next : undefined;
      if (pair) i++;
      const gone = part.removed ? part : pair?.removed ? pair : undefined;
      const come = part.added ? part : pair?.added ? pair : undefined;
      change(gone?.value ?? [], come?.value ?? []);
    }
  };
  const blocks = (doc: Rich) => (doc.content ?? []).map((node) => ({ key: JSON.stringify(node), node }));
  const parts = diffArrays(blocks(before), blocks(after), { comparator: (a, b) => a.key === b.key });
  const units = (list: { node: Rich }[] = []) => list.flatMap(({ node }) => unitsOf(node));
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    if (!part.added && !part.removed) {
      at += sizeOf(units(part.value));
      continue;
    }
    const next = parts[i + 1];
    const pair = next && (next.added || next.removed) ? next : undefined;
    if (pair) i++;
    refine(
      units((part.removed ? part : pair?.removed ? pair : undefined)?.value),
      units((part.added ? part : pair?.added ? pair : undefined)?.value),
    );
  }
  return changes;
}

/** Where `words` stand in the document, if in one place only. */
export function onlyPlace(doc: Rich, words: string) {
  const places: { from: number; to: number }[] = [];
  let at = 0;
  const visit = (node: Rich) => {
    if (node.type === "Text") return void (at += String(node.param).length);
    if (node.type === "LineBreak") return void at++;
    if (node.type !== "Doc") at++;
    const start = at;
    const children = node.content ?? [];
    const text = children.every((n) => n.type === "Text" || n.type === "LineBreak")
      ? children.map((n) => (n.type === "Text" ? String(n.param) : "\n")).join("")
      : "";
    for (let i = text.indexOf(words); i >= 0; i = text.indexOf(words, i + 1))
      places.push({ from: start + i, to: start + i + words.length });
    for (const child of children) visit(child);
    if (node.type !== "Doc") at++;
  };
  visit(doc);
  return places.length === 1 ? places[0] : undefined;
}
