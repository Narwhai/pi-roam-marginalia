import { fromMarkdown } from "mdast-util-from-markdown";
import { gfmFromMarkdown, gfmToMarkdown } from "mdast-util-gfm";
import { defaultHandlers, toMarkdown } from "mdast-util-to-markdown";
import { gfm } from "micromark-extension-gfm";
import type { Nodes, RootContent, PhrasingContent, BlockContent, ListItem } from "mdast";
import type { Node } from "wordgard/doc";
export type Rich = Node.JSON;
const literal = "marginalia-literal";
const text = (param: string, marks: Rich["marks"] = {}): Rich => ({
  type: "Text",
  param,
  ...(Object.keys(marks).length ? { marks } : {}),
});
function lines(raw: string, marks?: Rich["marks"]): Rich[] {
  return raw
    .split(/\r?\n/)
    .flatMap((line, i) => [...(i ? [{ type: "LineBreak" }] : []), ...(line ? [text(line, marks)] : [])]);
}
function source(raw: string): Rich {
  return { type: "CodeBlock", marks: { CodeBlockLanguage: literal }, content: lines(raw) };
}
// Unsupported syntax falls back as a whole block, never to rendered HTML or a network image.
function convert(n: Nodes, marks: Rich["marks"] = {}): Rich[] {
  const children = (m = marks) => ("children" in n ? n.children.flatMap((c) => convert(c, m)) : []);
  switch (n.type) {
    case "heading":
      return [{ type: "Heading", param: n.depth, content: children() }];
    case "paragraph":
      return [{ type: "Paragraph", content: children() }];
    case "text":
      return lines(n.value, marks);
    case "break":
      return [{ type: "LineBreak" }];
    case "strong":
      return children({ ...marks, Strong: null });
    case "emphasis":
      return children({ ...marks, Emphasis: null });
    case "delete":
      return children({ ...marks, Strikethrough: null });
    case "inlineCode":
      return [text(n.value, { ...marks, Code: null })];
    case "link":
      if (!n.title && /^(?:https?:\/\/|mailto:|#)/i.test(n.url)) return children({ ...marks, Link: n.url });
      break;
    case "blockquote": {
      const content = children();
      return [{ type: "Blockquote", content: content.length ? content : [{ type: "Paragraph" }] }];
    }
    case "list":
      if (
        n.children.every((c) => c.checked == null && c.children.length) &&
        (!n.ordered || Number(n.start) > 0)
      )
        return [
          {
            type: n.ordered ? "OrderedList" : "BulletList",
            ...(n.ordered ? { param: n.start ?? 1 } : {}),
            content: children(),
          },
        ];
      break;
    case "listItem":
      return [{ type: "ListItem", content: children() }];
  }
  throw new Error("Source block");
}
function block(n: Nodes, raw: string) {
  if (/\[\[|\{\{[<%]|^>\s*\[!|==|%%|\[\^|^\$\$/m.test(raw)) return source(raw);
  try {
    return convert(n)[0];
  } catch {
    return source(raw);
  }
}
// CommonMark drops spaces after the final inline token. Recover only those
// spaces from the source, not heading delimiters or in-paragraph hard breaks.
function restoreEndSpaces(node: Nodes, raw: string) {
  if (node.type === "heading" || node.type === "paragraph") {
    const last = node.children.at(-1);
    if (!last) return;
    const tail = raw.slice(last.position!.end.offset, node.position!.end.offset);
    if (!/^ +$/.test(tail)) return;
    if (last.type === "text") last.value += tail;
    else node.children.push({ type: "text", value: tail });
  } else if ("children" in node) {
    for (const child of node.children) restoreEndSpaces(child, raw);
  }
}
export function parse(sourceText: string) {
  const eol = sourceText.includes("\r\n") ? "\r\n" : "\n";
  const bom = sourceText.startsWith("\ufeff") ? "\ufeff" : "";
  const body = sourceText.slice(bom.length);
  const front = /^(---|\+\+\+)[ \t]*\r?\n[\s\S]*?^\1[ \t]*(?:\r?\n|$)/m.exec(body);
  const prefix = bom + (front?.index === 0 ? front[0] : "");
  const raw = sourceText.slice(prefix.length);
  const tree = fromMarkdown(raw, { extensions: [gfm()], mdastExtensions: [gfmFromMarkdown()] });
  restoreEndSpaces(tree, raw);
  const blocks = tree.children.map((node, i) => {
    const start = node.position!.start.offset!,
      end = node.position!.end.offset!;
    const value = raw.slice(start, end);
    return {
      value,
      rich: block(node, value),
      gap: raw.slice(end, tree.children[i + 1]?.position!.start.offset),
    };
  });
  const lead = prefix + raw.slice(0, tree.children[0]?.position!.start.offset ?? raw.length);
  const doc: Rich = {
    type: "Doc",
    content: blocks.length ? blocks.map((b) => b.rich) : [{ type: "Paragraph" }],
  };
  return { sourceText, blocks, lead, doc, eol, frontMatter: prefix !== bom };
}
export type Parsed = ReturnType<typeof parse>;
function inline(n: Rich): PhrasingContent {
  if (n.type === "LineBreak") return { type: "break" };
  const m = n.marks ?? {};
  let el: PhrasingContent = { type: "Code" in m ? "inlineCode" : "text", value: n.param };
  if ("Emphasis" in m) el = { type: "emphasis", children: [el] };
  if ("Strong" in m) el = { type: "strong", children: [el] };
  if ("Strikethrough" in m) el = { type: "delete", children: [el] };
  if ("Link" in m) el = { type: "link", url: m.Link, children: [el] };
  return el;
}
function md(n: Rich): RootContent {
  const kids = n.content ?? [];
  switch (n.type) {
    case "Heading":
      return { type: "heading", depth: n.param ?? 1, children: kids.map(inline) };
    case "Paragraph":
      return { type: "paragraph", children: kids.map(inline) };
    case "Blockquote":
      return { type: "blockquote", children: kids.map(md) as BlockContent[] };
    case "OrderedList":
    case "BulletList":
      return {
        type: "list",
        ordered: n.type === "OrderedList",
        start: n.param ?? 1,
        spread: false,
        children: kids.map(md) as ListItem[],
      };
    case "ListItem":
      return { type: "listItem", spread: false, children: kids.map(md) as BlockContent[] };
    case "CodeBlock":
      return { type: "code", value: kids.map((c) => (c.type === "LineBreak" ? "\n" : c.param)).join("") };
    default:
      throw Error(`Cannot export ${n.type}`);
  }
}
function render(n: Rich) {
  if (n.type === "CodeBlock" && n.marks?.CodeBlockLanguage === literal)
    return (n.content ?? []).map((c) => (c.type === "LineBreak" ? "\n" : c.param)).join("");
  return toMarkdown(md(n), {
    extensions: [gfmToMarkdown()],
    bullet: "-",
    fences: true,
    handlers: {
      text(node, parent, state, info) {
        // Keep final prose spaces outside the serializer's entity escaping.
        if ((parent?.type === "paragraph" || parent?.type === "heading") && parent.children.at(-1) === node) {
          const spaces = / +$/.exec(node.value)?.[0];
          if (spaces) {
            const value = node.value.slice(0, -spaces.length);
            return defaultHandlers.text({ ...node, value }, parent, state, info) + spaces;
          }
        }
        return defaultHandlers.text(node, parent, state, info);
      },
    },
  }).replace(/\n$/, "");
}
// Patch individual prose leaves without touching formatting delimiters. Discard the
// candidate unless parsing and normalizing it yields exactly the intended rich block.
function patch(before: Rich, after: Rich, value: string, normalize: (n: Rich) => Rich) {
  // The same structure with other words in it: a paragraph, or a list or quote with all of its items.
  const texts = (n: Rich): Rich[] => (n.type === "Text" ? [n] : (n.content ?? []).flatMap(texts));
  const shape = (n: Rich) => JSON.stringify(n, (key, v) => (v?.type === "Text" ? { ...v, param: "" } : v));
  if (before.type === "CodeBlock" || shape(before) !== shape(after)) return;
  const left = texts(before),
    right = texts(after);
  const edits: { at: number; end: number; value: string }[] = [];
  for (const [i, c] of left.entries()) {
    if (c.param === right[i].param) continue;
    const at = value.indexOf(c.param);
    if (at < 0 || value.lastIndexOf(c.param) !== at) return;
    edits.push({ at, end: at + c.param.length, value: right[i].param });
  }
  edits.sort((a, b) => a.at - b.at);
  if (!edits.length) return;
  for (const edit of edits.reverse()) value = value.slice(0, edit.at) + edit.value + value.slice(edit.end);
  try {
    const check = parse(value);
    if (
      check.blocks.length === 1 &&
      !check.lead &&
      JSON.stringify(normalize(check.doc).content?.[0]) === JSON.stringify(after)
    )
      return value;
  } catch {
    /* Not a representable single block. Use the serializer. */
  }
}
// Pair the original Wordgard-normalised nodes with the exact slices they came from.
// New and modified blocks alone go through the Markdown serializer.
export function exportFile(base: Parsed, initial: Rich, doc: Rich, normalize: (n: Rich) => Rich) {
  const unchanged = JSON.stringify(initial) === JSON.stringify(doc);
  if (unchanged) return base.sourceText;
  const known = new Map<string, number[]>();
  initial.content?.forEach((n, i) => {
    const key = JSON.stringify(n);
    const indexes = known.get(key) ?? [];
    indexes.push(i);
    known.set(key, indexes);
  });
  const kids = doc.content ?? [];
  const sameLength = kids.length === base.blocks.length;
  const refs = kids.map((n, i) => {
    const indexes = known.get(JSON.stringify(n));
    // Keep identical-looking paragraphs with different delimiters distinct.
    if (sameLength) return indexes?.includes(i) ? i : undefined;
    return indexes?.shift();
  });
  return (
    base.lead +
    kids
      .map((n, i) => {
        const ref = refs[i];
        const raw = ref === undefined ? undefined : base.blocks[ref];
        const candidate =
          !raw && sameLength && initial.content?.[i]
            ? patch(initial.content[i], n, base.blocks[i].value, normalize)
            : undefined;
        const value = raw?.value ?? candidate ?? render(n).replace(/\n/g, base.eol);
        const gap = sameLength
          ? base.blocks[i].gap
          : i === kids.length - 1
            ? (base.blocks.at(-1)?.gap ?? base.eol)
            : raw?.gap && ref! + 1 === refs[i + 1]
              ? raw.gap
              : base.eol.repeat(2);
        return value + gap;
      })
      .join("")
  );
}
