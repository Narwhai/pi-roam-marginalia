import assert from "node:assert/strict";
import {
  chmodSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  unlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createText,
  DiskError,
  findMoved,
  folderAt,
  listMarkdown,
  MissingFile,
  readText,
  replaceText,
  resolveIn,
  stampNow,
} from "./disk.ts";
const base = realpathSync(mkdtempSync(join(tmpdir(), "marginalia-disk-")));
const root = join(base, "vault"),
  at = (f) => join(root, f),
  read = (f) => readFileSync(at(f), "utf8");
const refuses = (work, what = DiskError) => assert.rejects(work, what);
try {
  mkdirSync(at("notes/deep"), { recursive: true });
  for (const d of [".obsidian", "node_modules"]) mkdirSync(at(d));
  writeFileSync(at("a.md"), "\ufeffOne\r\n");
  writeFileSync(at("notes/deep/b.markdown"), "Two");
  for (const f of [".obsidian/x.md", "node_modules/y.md", "c.txt"]) writeFileSync(at(f), "No");
  writeFileSync(join(base, "outside.md"), "Outside");
  symlinkSync(join(base, "outside.md"), at("link.md"));
  symlinkSync(base, at("out"));
  assert.deepEqual(await listMarkdown(root), { files: ["a.md", "notes/deep/b.markdown"], more: false });
  assert((await listMarkdown(root, 1)).more);

  // Nothing outside the folder, through dots or links, and nothing but Markdown.
  for (const f of ["../outside.md", "out/outside.md", "/etc/x.md", "c.txt", "notes/../../outside.md"])
    await refuses(resolveIn(root, f));
  await refuses(readText(await resolveIn(root, "link.md")));
  await refuses(folderAt("/"));
  await refuses(folderAt(at("a.md")));
  assert.equal(await folderAt(join(root, "out", "vault")), root);

  // The exact bytes in and out, with the file's own mode; no temporary file stays.
  chmodSync(at("a.md"), 0o640);
  const first = await readText(at("a.md"));
  assert.equal(first.text, "\ufeffOne\r\n");
  const saved = await replaceText(at("a.md"), first.text, "\ufeffOne more\r\n");
  assert.equal(saved.kind, "saved");
  assert.equal(read("a.md"), "\ufeffOne more\r\n");
  assert.equal(statSync(at("a.md")).mode & 0o777, 0o640);
  assert.equal(saved.stamp, await stampNow(at("a.md")));

  // A file that says something else is never replaced; one only touched is.
  writeFileSync(at("a.md"), "From Obsidian");
  const conflict = await replaceText(at("a.md"), "\ufeffOne more\r\n", "Mine");
  assert.deepEqual(
    [conflict.kind, conflict.disk.text, read("a.md")],
    ["conflict", "From Obsidian", "From Obsidian"],
  );
  utimesSync(at("a.md"), new Date(), new Date(0));
  assert.equal((await replaceText(at("a.md"), "From Obsidian", "Mine")).kind, "saved");
  const both = await Promise.all([
    replaceText(at("a.md"), "Mine", "X"),
    replaceText(at("a.md"), "Mine", "Y"),
  ]);
  assert.deepEqual(
    both.map((r) => r.kind),
    ["saved", "conflict"],
  );
  assert.equal(read("a.md"), "X");
  assert.equal((await createText(at("a.md"), "New")).kind, "conflict");
  assert.equal(read("a.md"), "X");
  assert.equal((await createText(at("notes/new.md"), "New")).kind, "saved");
  await refuses(createText(at("nowhere/new.md"), "New"));

  // What can't be kept exactly is refused, not changed.
  for (const [name, bytes] of [
    ["mixed", "a\r\nb\n"],
    ["binary", "a\0b"],
    ["latin", Buffer.from([0xe9, 0x20])],
    ["large", "x".repeat(300_001)],
  ]) {
    writeFileSync(at(`${name}.md`), bytes);
    await refuses(readText(at(`${name}.md`)));
    unlinkSync(at(`${name}.md`));
  }
  await refuses(replaceText(at("a.md"), "X", "x".repeat(300_001)));
  linkSync(at("a.md"), at("twin.md"));
  await refuses(replaceText(at("a.md"), "X", "Z"));
  unlinkSync(at("twin.md"));
  chmodSync(at("a.md"), 0o444);
  await refuses(replaceText(at("a.md"), "X", "Z"));
  chmodSync(at("a.md"), 0o644);
  assert.equal(read("a.md"), "X");

  // Renamed and edited is still the same file. Replaced under a new name is found by its text, if only one has it.
  const { ident } = await readText(at("a.md"));
  renameSync(at("a.md"), at("notes/renamed.md"));
  writeFileSync(at("notes/renamed.md"), "Edited too");
  await refuses(readText(at("a.md")), MissingFile);
  assert.equal(await findMoved(root, ident, "X"), at("notes/renamed.md"));
  assert.equal(await findMoved(root, "gone", "New"), at("notes/new.md"));
  writeFileSync(at("copy.md"), "New");
  assert.equal(await findMoved(root, "gone", "New"), undefined);
  assert.equal(await findMoved(root, "gone", "Never"), undefined);
  assert(!readdirSync(root).some((f) => f.includes(".tmp")));
  console.log("Files: listing, boundaries, exact bytes, conflicts, refusals and moves OK");
} finally {
  rmSync(base, { recursive: true, force: true });
}
