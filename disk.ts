import { randomUUID } from "node:crypto";
import { type BigIntStats, constants } from "node:fs";
import { access, lstat, open, readdir, realpath, rename, unlink } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, sep } from "node:path";

/** Why a file could not be read or written, in words for the person. */
export class DiskError extends Error {}
/** The file isn't there. */
export class MissingFile extends DiskError {}

export const fileLimit = 300_000;
const markdown = /\.(md|markdown)$/i;
const encodingProblem = (text: string) =>
  text.includes("\0") || !text.isWellFormed()
    ? "Only UTF-8 text files can be opened."
    : /\r(?!\n)/.test(text) || (text.includes("\r") && /(?<!\r)\n/.test(text))
      ? "This file mixes line endings, which can't be kept exactly. Convert it to one kind first."
      : "";
const tooLarge = "Files up to 300 KB can be edited here.";

// A version of a file's content, and the file itself however it is named: a rename keeps the second.
const stampOf = (s: BigIntStats) => [s.dev, s.ino, s.size, s.mtimeNs, s.ctimeNs].join(":");
const identOf = (s: BigIntStats) => [s.dev, s.ino, s.birthtimeNs].join(":");
export type OnDisk = { text: string; stamp: string; ident: string };

async function told<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (e) {
    if (e instanceof DiskError) throw e;
    const code = (e as NodeJS.ErrnoException).code;
    if (code === "ENOENT" || code === "ENOTDIR") throw new MissingFile("The file is no longer there.");
    if (code === "EACCES" || code === "EPERM")
      throw new DiskError("You don't have permission for this file.");
    if (code === "EROFS") throw new DiskError("This disk is read-only.");
    if (code === "ENOSPC") throw new DiskError("The disk is full.");
    if (code === "ELOOP") throw new DiskError("Links to files can't be edited. Open the file itself.");
    throw new DiskError("The file could not be read or written.");
  }
}
const statOf = async (path: string) => {
  const s = await lstat(path, { bigint: true });
  if (!s.isFile()) throw new DiskError("This is not an ordinary file.");
  return s;
};
export const stampNow = (path: string) => told(async () => stampOf(await statOf(path)));

export const isInside = (root: string, path: string) => {
  const rel = relative(root, path);
  return rel !== "" && rel !== ".." && !rel.startsWith(".." + sep) && !isAbsolute(rel);
};
/** `file` in `root` as a full path, refused when it, or a link on the way, leads out of the folder. */
export const resolveIn = (root: string, file: string) =>
  told(async () => {
    const path = join(root, file);
    if (!markdown.test(path)) throw new DiskError("Only Markdown files (.md) can be opened.");
    if (!isInside(root, path) || (await realpath(dirname(path))) !== dirname(path))
      throw new DiskError("This file is outside the folder.");
    return path;
  });
export const folderAt = (path: string) =>
  told(async () => {
    if (!isAbsolute(path)) throw new DiskError("Choose a folder.");
    const real = await realpath(path);
    if (!(await lstat(real)).isDirectory()) throw new DiskError("Choose a folder.");
    if (real === dirname(real)) throw new DiskError("Choose a folder inside this disk, not all of it.");
    return real;
  });

export const readText = (path: string): Promise<OnDisk> =>
  told(async () => {
    const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const s = await file.stat({ bigint: true });
      if (!s.isFile()) throw new DiskError("This is not an ordinary file.");
      if (s.size > BigInt(fileLimit)) throw new DiskError(tooLarge);
      const bytes = await file.readFile();
      if (stampOf(await statOf(path)) !== stampOf(s) || bytes.length !== Number(s.size))
        throw new DiskError("The file changed while it was read. Try again.");
      let text: string;
      try {
        text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
      } catch {
        throw new DiskError("Only UTF-8 text files can be opened.");
      }
      const problem = encodingProblem(text);
      if (problem) throw new DiskError(problem);
      return { text, stamp: stampOf(s), ident: identOf(s) };
    } finally {
      await file.close();
    }
  });

const checkText = (text: string) => {
  if (Buffer.byteLength(text) > fileLimit) throw new DiskError(tooLarge);
  const problem = encodingProblem(text);
  if (problem) throw new DiskError(problem);
};
const written = (path: string) =>
  told(async () => {
    const s = await statOf(path);
    return { stamp: stampOf(s), ident: identOf(s) };
  });
export type Written = { kind: "saved"; stamp: string; ident: string } | { kind: "conflict"; disk: OnDisk };

// Saves here take turns per file. Other programs don't, so the file is looked at again right before it is replaced.
const turns = new Map<string, Promise<unknown>>();
async function inTurn<T>(path: string, work: () => Promise<T>): Promise<T> {
  const before = turns.get(path);
  const mine = (async () => {
    await before?.catch(() => {});
    return work();
  })();
  turns.set(path, mine);
  try {
    return await mine;
  } finally {
    if (turns.get(path) === mine) turns.delete(path);
  }
}
/** Replaces the file with `text` in one step, only while it still says `expected`. */
export const replaceText = (path: string, expected: string, text: string): Promise<Written> =>
  inTurn(path, () =>
    told(async () => {
      checkText(text);
      const disk = await readText(path);
      if (disk.text !== expected) return { kind: "conflict", disk };
      const s = await statOf(path);
      if (s.nlink !== 1n)
        throw new DiskError("This file has several names (hard links), so it can't be replaced safely.");
      if ((s.mode & 0o222n) === 0n) throw new DiskError("This file is read-only.");
      await access(path, constants.W_OK);
      const temp = join(dirname(path), `.marginalia-${randomUUID()}.tmp`);
      const file = await open(temp, "wx", 0o600);
      let landed = false;
      try {
        const own = await file.stat({ bigint: true });
        if (own.uid !== s.uid || own.gid !== s.gid) await file.chown(Number(s.uid), Number(s.gid));
        await file.writeFile(text);
        await file.chmod(Number(s.mode & 0o777n));
        await file.sync();
        if (stampOf(await statOf(path)) !== disk.stamp)
          return { kind: "conflict", disk: await readText(path) };
        await rename(temp, path);
        landed = true;
      } finally {
        await file.close();
        if (!landed) await unlink(temp).catch(() => {});
      }
      return { kind: "saved", ...(await written(path)) };
    }),
  );
/** Makes a new file. One that is already there is never replaced. */
export const createText = (path: string, text: string): Promise<Written> =>
  inTurn(path, () =>
    told(async () => {
      checkText(text);
      let file;
      try {
        file = await open(path, "wx", 0o644);
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code === "EEXIST")
          return { kind: "conflict", disk: await readText(path) };
        if ((e as NodeJS.ErrnoException).code === "ENOENT")
          throw new DiskError("Its folder is no longer there.");
        throw e;
      }
      try {
        await file.writeFile(text);
        await file.sync();
      } finally {
        await file.close();
      }
      return { kind: "saved", ...(await written(path)) };
    }),
  );

const entryLimit = 60_000;
/** The Markdown files below a folder, as paths in it. Hidden folders, links and node_modules are left out. */
export async function listMarkdown(root: string, fileMax = 8000) {
  const files: string[] = [];
  let seen = 0,
    more = false;
  const queue = [""];
  while (queue.length) {
    const folder = queue.shift()!;
    let entries;
    try {
      entries = await readdir(join(root, folder), { withFileTypes: true });
    } catch (e) {
      if (!folder) return told(() => Promise.reject(e));
      continue; // one unreadable folder doesn't hide the others
    }
    for (const entry of entries) {
      if (++seen > entryLimit || files.length >= fileMax) {
        more = true;
        queue.length = 0;
        break;
      }
      if (entry.name.startsWith(".") || entry.name === "node_modules") continue;
      const path = folder ? `${folder}/${entry.name}` : entry.name;
      if (entry.isDirectory()) queue.push(path);
      else if (entry.isFile() && markdown.test(entry.name)) files.push(path);
    }
  }
  return { files, more };
}
/** Where a file went that was renamed or moved in `root`: the same file, or else the only one with the same text. */
export async function findMoved(root: string, ident: string, text: string) {
  const { files } = await listMarkdown(root);
  const size = BigInt(Buffer.byteLength(text));
  const alike: string[] = [];
  for (const file of files) {
    const path = join(root, file);
    try {
      const s = await lstat(path, { bigint: true });
      if (identOf(s) === ident) return path;
      if (text.trim() && s.size === size && (await readText(path)).text === text) alike.push(path);
    } catch {
      /* gone or unreadable meanwhile */
    }
  }
  return alike.length === 1 ? alike[0] : undefined;
}
export const stemOf = (path: string) => basename(path).replace(markdown, "");
