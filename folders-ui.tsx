import { useEffect, useMemo, useState } from "react";
import type { FolderView, LinkView } from "./contract.ts";
import s from "./library.module.css";

type Listing = { error: string; files: string[]; more: boolean };
type Tree = { folders: Map<string, Tree>; files: string[] };
const nameOf = (path: string) => path.slice(path.lastIndexOf("/") + 1);
const byName = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" }).compare;
function treeOf(files: string[]) {
  const root: Tree = { folders: new Map(), files: [] };
  for (const file of files) {
    let at = root;
    for (const part of file.split("/").slice(0, -1)) {
      if (!at.folders.has(part)) at.folders.set(part, { folders: new Map(), files: [] });
      at = at.folders.get(part)!;
    }
    at.files.push(file);
  }
  return root;
}
/** One opened folder: its Markdown files as a tree, or those whose path has every word searched for. */
function Folder({
  folder,
  links,
  active,
  query,
  read,
  open,
  close,
}: {
  folder: FolderView;
  links: Map<string, LinkView>;
  active: string | undefined;
  query: string;
  read: (folder: string) => Promise<Listing>;
  open: (folder: string, file: string) => void;
  close: () => void;
}) {
  const [shown, show] = useState(true);
  const [listing, set] = useState<Listing>();
  const [expanded, expand] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => {
    let live = true;
    const load = () =>
      void read(folder.folder).then(
        (listing) => live && set(listing),
        (e) => live && set({ error: e instanceof Error ? e.message : String(e), files: [], more: false }),
      );
    load();
    // Files come and go in other programs.
    window.addEventListener("focus", load);
    return () => {
      live = false;
      window.removeEventListener("focus", load);
    };
  }, [folder.folder, active]);
  const tree = useMemo(() => treeOf(listing?.files ?? []), [listing]);
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const row = (file: string, depth: number, label = nameOf(file)) => {
    const path = `${folder.path}/${file}`;
    return (
      <li key={file}>
        <button
          className={s.file}
          style={{ paddingLeft: 10 + depth * 14 }}
          title={path}
          aria-current={path === active ? "page" : undefined}
          onClick={() => open(folder.folder, file)}
        >
          <span>{label.replace(/\.(md|markdown)$/i, "")}</span>
          {links.get(path)?.unsaved ? (
            <i title="Edits not saved to the file">●</i>
          ) : links.has(path) ? (
            <i title="Has a draft here">○</i>
          ) : null}
        </button>
      </li>
    );
  };
  const branch = (tree: Tree, at: string, depth: number): React.ReactNode => (
    <ul>
      {[...tree.folders]
        .sort(([a], [b]) => byName(a, b))
        .map(([name, inner]) => {
          const path = at ? `${at}/${name}` : name;
          // The way to the open file is always shown.
          const isOpen = expanded.has(path) || !!active?.startsWith(`${folder.path}/${path}/`);
          return (
            <li key={path}>
              <button
                className={s.file}
                style={{ paddingLeft: 10 + depth * 14 }}
                aria-expanded={isOpen}
                onClick={() => {
                  const next = new Set(expanded);
                  if (!next.delete(path)) next.add(path);
                  expand(next);
                }}
              >
                <span>
                  {isOpen ? "▾" : "▸"} {name}
                </span>
              </button>
              {isOpen && branch(inner, path, depth + 1)}
            </li>
          );
        })}
      {[...tree.files].sort(byName).map((file) => row(file, depth))}
    </ul>
  );
  const found = words.length
    ? (listing?.files ?? []).filter((file) => words.every((w) => file.toLowerCase().includes(w)))
    : [];
  if (words.length && !found.length) return null;
  return (
    <div className={s.folder}>
      <div>
        <button className={s.file} aria-expanded={shown} title={folder.path} onClick={() => show(!shown)}>
          <strong>
            {shown ? "▾" : "▸"} {nameOf(folder.path)}
          </strong>
        </button>
        <button
          className={s.more}
          aria-label={`Close folder ${nameOf(folder.path)}`}
          title="Close this folder. Its files and your drafts stay."
          onClick={close}
        >
          ✕
        </button>
      </div>
      {listing?.error && <p role="alert">{listing.error}</p>}
      {words.length ? (
        <ul>{found.slice(0, 100).map((file) => row(file, 0, file))}</ul>
      ) : (
        shown &&
        listing &&
        !listing.error &&
        (listing.files.length ? branch(tree, "", 1) : <p>No Markdown files here.</p>)
      )}
      {listing?.more && <p>This folder is very large: only part of it is listed.</p>}
    </div>
  );
}
export function Folders({
  folders,
  links,
  active,
  query,
  read,
  open,
  add,
  close,
}: {
  folders: readonly FolderView[];
  links: readonly LinkView[];
  active: string | undefined;
  query: string;
  read: (folder: string) => Promise<Listing>;
  open: (folder: string, file: string) => void;
  add: () => void;
  close: (folder: string) => void;
}) {
  const byPath = useMemo(() => new Map(links.map((l) => [l.path, l])), [links]);
  return (
    <section className={s.folders} aria-label="Folders">
      <h3>
        Folders <button onClick={add}>＋ Open folder</button>
      </h3>
      {!folders.length && <p>Open a folder of Markdown files, such as an Obsidian vault or a blog.</p>}
      {[...folders]
        .sort((a, b) => byName(nameOf(a.path), nameOf(b.path)))
        .map((folder) => (
          <Folder
            key={folder.folder}
            folder={folder}
            links={byPath}
            active={active}
            query={query.trim()}
            read={read}
            open={open}
            close={() => close(folder.folder)}
          />
        ))}
    </section>
  );
}
