// Folders and files on disk, in a disposable Pi whose home is a temporary folder. No model is called.
import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { chromium } from "playwright";
import assert from "node:assert/strict";
import { readable } from "./contrast.mjs";
const dir = realpathSync(mkdtempSync(join(tmpdir(), "files-pi-"))),
  root = join(dir, "plugin"),
  home = join(dir, "home"),
  vault = join(home, "Vault");
const pi = (...args) =>
  execFileSync("pi-roam", ["--dir", join(dir, "pi"), ...args], {
    encoding: "utf8",
    env: { ...process.env, HOME: home },
  });
const at = (f) => join(vault, f),
  read = (f) => readFileSync(at(f), "utf8");
const b = await chromium.launch();
const p = await (await b.newContext({ viewport: { width: 1320, height: 900 } })).newPage();
p.setDefaultTimeout(8000);
const errors = [];
p.on("pageerror", (e) => errors.push(e.message));
const button = (name) => p.getByRole("button", { name, exact: true });
const click = (name) => button(name).click();
const wg = p.locator("wg-content"),
  dialog = p.getByRole("dialog"),
  side = p.locator('nav[aria-label="Manuscript library"]');
const file = (name) => side.locator("button[title]").filter({ hasText: name }).first();
const look = () => p.evaluate(() => window.dispatchEvent(new Event("focus")));
const type = async (line, text) => {
  await wg.getByText(line).click();
  await p.keyboard.press("End");
  await p.keyboard.type(text);
};
const post =
  "---\ntitle: A post\ndraft: true\n---\n\nThe __first__ line.\n\nEveryone likes it.\n\n![[picture.png]]\n\n* one\n* two\n";
try {
  for (const d of [root, vault, at("posts/2026"), at(".obsidian")]) mkdirSync(d, { recursive: true });
  writeFileSync(at("posts/2026/hello.md"), post);
  writeFileSync(at("idea.md"), "One idea.\n");
  writeFileSync(at(".obsidian/hidden.md"), "No");
  for (const f of readdirSync(".").filter((f) => /\.(ts|tsx|json|css)$/.test(f)))
    copyFileSync(f, join(root, f));
  cpSync("node_modules", join(root, "node_modules"), { recursive: true });
  cpSync("fonts", join(root, "fonts"), { recursive: true });
  const url = pi("start", "--port", "0").match(/https?:\/\/\S+/)?.[0];
  pi("plugin", "install", root, "--yes");
  await p.goto(url);
  await p.waitForFunction(() => !location.hash);
  await p.goto(new URL("/?app=roman.marginalia.app", url).href);

  // Pick the folder with Pi's own picker, and find a file in its tree.
  await click("＋ Open folder");
  await p.getByRole("button", { name: /Vault/ }).last().click();
  await p.getByText(/^Use .*Vault/).waitFor();
  await p.screenshot({ path: "/tmp/files-picker.png" });
  await p.getByText(/^Use .*Vault/).click();
  await file("idea").waitFor();
  assert.equal(await side.getByText("hidden").count(), 0);
  await side.getByText("▸ posts").click();
  await side.getByText("▸ 2026").click();
  await file("hello").click();
  await button("hello").waitFor();
  assert.equal(await wg.locator("strong").innerText(), "first");
  assert.equal(read("posts/2026/hello.md"), post);
  await button("✓ In file").waitFor();
  console.log("Folder picker, tree and opening OK");

  // A review says what it would send: the post's own title, its blocks, and what is left out.
  await click("Review");
  await dialog.getByText("sends the title “A post”", { exact: false }).waitFor();
  await dialog.getByText("Preview text to send", { exact: false }).click();
  await dialog.getByText("Left out: image or embed").waitFor();
  await readable(p, "review-preview", "/tmp/review-preview");
  await click("Cancel");
  // Editing reaches Pi, never the file, until saved. Then only the edited block differs.
  await type("Everyone likes it.", " Really.");
  await p.getByText("Saved to Pi · Not in the file yet").waitFor();
  await side.locator('i[title="Edits not saved to the file"]').waitFor();
  await p.waitForTimeout(700);
  assert.equal(read("posts/2026/hello.md"), post, "Typing never touches the file");
  await p.reload();
  await button("Save to file").waitFor();
  assert.match(await wg.innerText(), /Everyone likes it\. Really\./);
  assert.equal(read("posts/2026/hello.md"), post, "Nor does reloading");
  await click("Changes");
  await dialog.locator('[data-diff="add"]').getByText("Really.").waitFor();
  await click("Close");
  await wg.click();
  await p.keyboard.press("Control+s");
  await p.getByText("Saved to file.").waitFor();
  const saved = post.replace("likes it.", "likes it. Really.");
  assert.equal(read("posts/2026/hello.md"), saved);
  await button("✓ In file").waitFor();
  await p.getByText("Saved to Pi · File up to date").waitFor();
  await readable(p, "files-saved", "/tmp/files-saved");
  assert.deepEqual(readdirSync(at("posts/2026")), ["hello.md"]);
  console.log("Drafts apart from the file, exact save and Ctrl+S OK");

  // A note, then another program edits the file around and in its passage: the note follows.
  await wg.getByText("Everyone likes it. Really.").click();
  await p.keyboard.press("Home");
  await p.keyboard.press("Shift+End");
  await click("＋ Note");
  await p.locator("textarea[name=body]").fill("Who is everyone?");
  await click("Add note");
  await p.getByText("Saved to Pi · File up to date").waitFor();
  const outside = saved
    .replace("The __first__", "New top.\n\nThe __first__")
    .replace("Everyone likes it", "Nearly everyone likes it");
  writeFileSync(at("posts/2026/hello.md"), outside);
  await look();
  await p.getByText("The file changed outside Marginalia.", { exact: false }).waitFor();
  assert.match(await wg.locator("[data-thread]").first().innerText(), /everyone likes it\. Really\.$/i);
  assert.match(await wg.innerText(), /^New top\./);
  await button("✓ In file").waitFor();
  await click("Dismiss");
  // Moved whole to another place, too.
  const moved =
    outside.replace("Nearly everyone likes it. Really.\n\n", "") + "\nNearly everyone likes it. Really.\n";
  writeFileSync(at("posts/2026/hello.md"), moved);
  await look();
  await p.getByText("The file changed outside Marginalia.", { exact: false }).waitFor();
  assert.match(await wg.locator("[data-thread]").first().innerText(), /everyone likes it\. Really\.$/i);
  await click("Dismiss");
  console.log("Outside edits taken over with notes kept OK");

  // Both changed: nothing is lost either way.
  await type("New top.", " Mine.");
  await p.getByText("Saved to Pi · Not in the file yet").waitFor();
  const theirs = moved.replace("* two", "* two\n* three");
  writeFileSync(at("posts/2026/hello.md"), theirs);
  await click("Save to file");
  await p.getByText("changed outside Marginalia, and your draft", { exact: false }).waitFor();
  assert.equal(read("posts/2026/hello.md"), theirs, "A conflict writes nothing");
  await readable(p, "files-conflict", "/tmp/files-conflict");
  await click("Compare");
  await dialog.locator('[data-diff="remove"]').getByText("three").waitFor();
  await dialog.locator('[data-diff="add"]').getByText("Mine.").waitFor();
  await readable(p, "files-compare", "/tmp/files-compare");
  await click("Close");
  await click("Replace the file with my draft");
  await p.getByText("Saved to file.").waitFor();
  assert.equal(read("posts/2026/hello.md"), moved.replace("New top.", "New top. Mine."));
  await click("History");
  await dialog.getByText("File before you replaced it", { exact: false }).click();
  await dialog.locator('[data-diff="remove"]').getByText("three").waitFor();
  await dialog.getByText("File as opened", { exact: false }).waitFor();
  await click("Close");
  // The other way round.
  await type("New top. Mine.", " Again.");
  await p.getByText("Saved to Pi · Not in the file yet").waitFor();
  writeFileSync(at("posts/2026/hello.md"), theirs);
  await look();
  await click("Use the file's text");
  await p.getByText("Your draft is in History.", { exact: false }).waitFor();
  assert(!(await wg.innerText()).includes("Again."));
  assert.match(await wg.innerText(), /three/);
  assert.equal(read("posts/2026/hello.md"), theirs);
  await click("History");
  await dialog.locator("ul li").first().getByRole("button").click();
  await dialog.locator('[data-diff="remove"]').getByText("Again.").waitFor();
  await click("Close");
  console.log("Conflicts: compare, replace, take over and both kept in History OK");

  // Renamed and moved elsewhere in the folder: draft, notes and name follow.
  renameSync(at("posts/2026/hello.md"), at("posts/welcome.md"));
  await look();
  await button("welcome").waitFor();
  await wg.locator("[data-thread]").first().waitFor();
  assert.equal(await wg.locator("[data-thread]").count(), 1);
  await type("New top.", " Moved.");
  await p.getByText("Saved to Pi · Not in the file yet").waitFor();
  await click("Save to file");
  await p.getByText("Saved to file.").waitFor();
  assert.match(read("posts/welcome.md"), /New top\. Moved\./);
  assert(!existsSync(at("posts/2026/hello.md")));
  // Renamed while another manuscript is open: opening it under the new name finds the same draft.
  await file("idea").click();
  await button("idea").waitFor();
  renameSync(at("posts/welcome.md"), at("welcome2.md"));
  await look();
  await file("welcome2").click();
  await button("welcome2").waitFor();
  await wg.locator("[data-thread]").first().waitFor();
  assert.equal(await wg.locator("[data-thread]").count(), 1);
  // Deleted: the draft stays, and can be saved again.
  unlinkSync(at("welcome2.md"));
  await look();
  await p.getByText("The file is no longer there.", { exact: false }).waitFor();
  assert(!existsSync(at("welcome2.md")));
  await click("Save it there again");
  await p.getByText("Saved to file.").waitFor();
  assert.match(read("welcome2.md"), /New top\. Moved\./);
  console.log("Renames, moves and deletion OK");

  // A manuscript of the library made a file, never over one that is there.
  await click("＋ New manuscript");
  await p.getByLabel("Title", { exact: true }).fill("Fresh");
  await click("Create");
  await button("Fresh").waitFor();
  await wg.click();
  await p.keyboard.type("Brand new.");
  await click("Save as file…");
  await dialog.locator("input[name=name]").fill("idea");
  await dialog.getByRole("button", { name: "Save as file" }).click();
  await dialog.getByText("already there", { exact: false }).waitFor();
  assert.equal(read("idea.md"), "One idea.\n");
  await dialog.locator("input[name=name]").fill("posts/fresh");
  await dialog.getByRole("button", { name: "Save as file" }).click();
  await button("✓ In file").waitFor();
  assert.equal(read("posts/fresh.md").trim(), "Brand new.");
  // A closed folder is out of reach, its drafts are not.
  await click("Close folder Vault");
  await side.getByText("Open a folder of Markdown files", { exact: false }).waitFor();
  await type("Brand new.", " Later.");
  await look();
  await p.getByText("This file's folder isn't open", { exact: false }).waitFor();
  assert.equal(read("posts/fresh.md").trim(), "Brand new.");
  await side.locator("strong").filter({ hasText: "welcome2" }).waitFor();
  await p.setViewportSize({ width: 390, height: 800 });
  assert(await p.evaluate(() => document.documentElement.scrollWidth <= 390));
  await p.screenshot({ path: "/tmp/files-mobile.png" });
  console.log("New files, closed folders and narrow layout OK");
  assert.deepEqual(errors, []);
} catch (e) {
  console.log((await p.locator("body").innerText()).slice(0, 1500), errors);
  await p.screenshot({ path: "/tmp/files-error.png" });
  throw e;
} finally {
  await b.close();
  try {
    pi("stop");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
