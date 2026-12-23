// Revise, check, re-review, compare and restore, in a disposable Pi with a scripted editor. No model is called.
import { execFileSync } from "node:child_process";
import {
  mkdtempSync,
  rmSync,
  readFileSync,
  writeFileSync,
  readdirSync,
  copyFileSync,
  mkdirSync,
  cpSync,
  existsSync,
} from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { chromium } from "playwright";
import assert from "node:assert/strict";
import { readable } from "./contrast.mjs";
const dir = mkdtempSync(join(tmpdir(), "revision-pi-")),
  root = join(dir, "plugin"),
  log = join(dir, "requests");
const pi = (...args) => execFileSync("pi-roam", ["--dir", join(dir, "pi"), ...args], { encoding: "utf8" });
const b = await chromium.launch();
const p = await (await b.newContext({ viewport: { width: 1320, height: 900 } })).newPage();
p.setDefaultTimeout(8000);
const errors = [];
p.on("pageerror", (e) => errors.push(e.message));
const button = (name) => p.getByRole("button", { name, exact: true });
const click = (name) => button(name).click();
const calls = () =>
  existsSync(log)
    ? readFileSync(log, "utf8")
        .trim()
        .split("\n")
        .map((l) => JSON.parse(l))
    : [];
const wg = p.locator("wg-content"),
  card = p.locator("article[data-card]").first();
const dialog = p.getByRole("dialog"),
  status = p.locator("[role=status]").filter({ has: button("Dismiss") });
const saved = () => p.getByText("Saved to Pi").waitFor();
try {
  mkdirSync(root);
  for (const f of readdirSync(".").filter((f) => /\.(ts|tsx|json|css)$/.test(f)))
    copyFileSync(f, join(root, f));
  cpSync("node_modules", join(root, "node_modules"), { recursive: true });
  cpSync("fonts", join(root, "fonts"), { recursive: true });
  const fake = join(dir, "mock"),
    code = readFileSync(join(root, "model-cli.ts"), "utf8");
  const mock = code.replace(/const exe\s*=\s*join\(home,[^;]+;/, `const exe=${JSON.stringify(fake)};`);
  assert.notEqual(mock, code);
  writeFileSync(join(root, "model-cli.ts"), mock);
  writeFileSync(
    fake,
    `#!/usr/bin/env node
const fs=require('node:fs');
const arg=(name)=>process.argv[process.argv.indexOf(name)+1];
if(process.argv.includes('--list-models')){console.log('provider model context\\nopenai-codex gpt-6-luna 272K\\nopencode-go deepseek-v4.1-flash 1M');process.exit()}
const input=JSON.parse(fs.readFileSync(0,'utf8'));
fs.appendFileSync(${JSON.stringify(log)},JSON.stringify(input)+'\\n');
let reply;
if(input.proposed) reply=[];
else if(input.revised) reply={notes:input.revised.map((n)=>({id:n.id,verdict:/slow/.test(n.passage)?'better':'settled',comment:'Bulk '+n.id}))};
else if(input.openNotes) reply={notes:input.openNotes.map((n)=>n.passageUnchanged?{id:n.id,verdict:'same',comment:'Nothing moved.'}:{id:n.id,verdict:'better',comment:'Narrower, one step left.'}),overall:input.previous?{improved:'yes',intention:'kept',text:'The claim now fits its evidence.'}:null};
else if(input.manuscript) reply=input.earlierNotes?[]:[{passage:1,comment:'Who is everyone?'},{passage:2,comment:'Abrupt?'}];
else if(input.conversation.at(-1)?.from==='writer') reply={reply:'Answered by '+arg('--model')};
else reply={verdict:'settled',reply:'That answers it.'};
const msg={role:'assistant',provider:arg('--provider'),model:arg('--model'),stopReason:'stop',usage:{input:1000,output:50,cacheRead:200,cacheWrite:0,cost:{total:0.002}},content:[{type:'text',text:JSON.stringify(reply)}]};
console.log(JSON.stringify({type:'message_end',message:msg}));`,
    { mode: 0o700 },
  );
  const url = pi("start", "--port", "0").match(/https?:\/\/\S+/)?.[0];
  pi("plugin", "install", root, "--yes");
  await p.goto(url);
  await p.waitForFunction(() => !location.hash);
  await p.goto(new URL("/?app=roman.marginalia.app", url).href);
  const source = "Everyone likes it.\n\nIt ended.\n\nA __quiet__ last line.\n";
  await p
    .locator("input[type=file]")
    .first()
    .setInputFiles({ name: "Draft.md", mimeType: "text/markdown", buffer: Buffer.from(source) });
  await click("Create");
  await button("Draft").waitFor();

  // First review: nothing to follow up, but the imported file can already be compared with.
  await click("Review");
  await dialog.getByText("No open notes to follow up").waitFor();
  await p.getByLabel("Compare with").selectOption({ label: "As imported" });
  await dialog.getByText("nothing to compare", { exact: false }).waitFor();
  await p.getByLabel("Compare with").selectOption({ label: "Nothing" });
  await click("Start review");
  await status.getByText("2 review notes added.").waitFor();
  assert.equal(calls().length, 2);
  await click("Dismiss");
  await saved();

  // Revise one passage: its note offers a check, the other doesn't.
  const revise = async (from, text) => {
    await wg.getByText(from).click();
    await p.keyboard.press("Home");
    await p.keyboard.press("Shift+End");
    await p.keyboard.type(text);
  };
  await wg.getByText("It ended.").click();
  assert.equal(await button("Check my revision").count(), 0);
  await button("Check again").waitFor();
  await wg.getByText("Everyone likes it.").click();
  await p.keyboard.press("Home");
  for (let i = 0; i < 8; i++) await p.keyboard.press("Shift+ArrowRight");
  await p.keyboard.type("My club");
  await wg.getByText("My club likes it.").click();
  await click("Check my revision");
  await card.getByText("That answers it.").waitFor();
  await card.locator("small[data-verdict=settled]").waitFor();
  await p.locator('article[data-standing="settled"]').waitFor();
  await wg.locator('[data-standing="settled"]').waitFor();
  assert.equal(await button("Check my revision").count(), 0);
  assert.equal(await button("Check again").count(), 0, "Settled has nothing left to look for");
  const check = calls()[2];
  assert.equal(check.passageWhenNoted, "Everyone likes it.");
  assert.match(check.passage, /club likes it\./);
  await readable(p, "revision-check", "/tmp/revision-check");
  console.log("First review, revision check and verdict OK");

  // Revise again and re-review everything against the last review.
  await wg.getByText("My club likes it.").click();
  await p.keyboard.press("End");
  await p.keyboard.press("ArrowLeft");
  await p.keyboard.type(" a lot");
  await saved();
  await click("Review");
  await dialog.getByLabel("Follow up on 2 open notes").waitFor();
  await dialog.getByText("Earlier version to send", { exact: false }).waitFor();
  assert.match(await p.getByLabel("Compare with").locator("option:checked").innerText(), /^Reviewed/);
  await readable(p, "revision-dialog", "/tmp/revision-dialog");
  await click("Start review");
  await status.getByText("Your open notes: 1 better, 1 still open. No new issues flagged.").waitFor();
  assert.equal(calls().length, 7, "Two readings, one check: an empty reading needs none");
  const judged = calls().find((c) => c.openNotes && !c.proposed);
  assert.deepEqual(
    judged.previous,
    ["Everyone likes it.", "It ended.", "A quiet last line."].map((text) => ({
      block: "paragraph",
      passages: [text],
    })),
  );
  assert.equal(await wg.innerText(), "My club likes it a lot.\n\nIt ended.\n\nA quiet last line.");
  await click("Read the overview");
  await dialog.getByText("The claim now fits its evidence.").waitFor();
  await dialog.getByText("Reads better").waitFor();
  await readable(p, "revision-history", "/tmp/revision-history");
  console.log("Re-review, follow-ups, comparison and overview OK");

  // The history: the first review's copy still has the old words, and opens as a manuscript of its own.
  assert.equal(await dialog.locator("ul li").count(), 3);
  await dialog.locator("ul li").nth(1).getByRole("button").click();
  await dialog.locator("[data-diff=remove]").filter({ hasText: "Everyone" }).waitFor();
  await click("Save this version");
  await dialog.getByText("No changes to the text.").waitFor();
  assert.equal(await dialog.locator("ul li").count(), 4);
  await dialog.locator("ul li").nth(2).getByRole("button").click();
  await dialog.locator("[data-diff=remove]").filter({ hasText: "Everyone" }).waitFor();
  await click("Open as a new manuscript");
  await p
    .getByRole("button", { name: /^Draft \(Reviewed/ })
    .first()
    .waitFor();
  assert.equal(await wg.innerText(), "Everyone likes it.\n\nIt ended.\n\nA quiet last line.");
  await p.getByText("Notes · 0").waitFor();
  await click("Export .md ↓");
  await dialog.getByText("Exact match", { exact: false }).waitFor();
  await click("Close");
  await p
    .locator('nav[aria-label="Manuscript library"] strong')
    .filter({ hasText: /^Draft$/ })
    .click();
  await button("Draft").waitFor();
  assert.match(await wg.innerText(), /^My club likes it a lot\./);
  console.log("History, comparison, saved version and opening an old version OK");

  // Another manuscript has its own history, and all of it survives a restart.
  await p.goto("about:blank");
  pi("stop");
  const after = pi("start", "--port", "0").match(/https?:\/\/\S+/)?.[0];
  await p.goto(after);
  await p.waitForFunction(() => !location.hash);
  await p.goto(new URL("/?app=roman.marginalia.app", after).href);
  await p
    .locator('nav[aria-label="Manuscript library"] strong')
    .filter({ hasText: /^Draft$/ })
    .click();
  await button("Draft").waitFor();
  await click("History");
  await dialog.locator("ul li").nth(3).waitFor();
  await p.setViewportSize({ width: 390, height: 800 });
  assert(await p.evaluate(() => document.documentElement.scrollWidth <= 390));
  await p.screenshot({ path: "/tmp/revision-mobile.png" });
  await click("Close");
  await p.locator('[data-card] [data-verdict="better"]').first().waitFor();
  console.log("Restart and narrow layout OK");
  await p.setViewportSize({ width: 1320, height: 900 });

  // Usage counts every action, a stopped one too, and another model takes over everywhere.
  await click("Model & usage");
  await dialog.locator("[data-total]").getByText("3 requests", { exact: false }).waitFor();
  await dialog.getByText("$0.014", { exact: true }).first().waitFor();
  await dialog.getByRole("row", { name: /^Reviews 2× .* \$0\.010$/ }).waitFor();
  // The picker finds a model by words in any order, by keyboard alone, and Escape closes only the list.
  const picker = dialog.getByRole("button", { name: /^Model / });
  await picker.click();
  const box = dialog.getByRole("combobox", { name: "Search models" });
  assert.equal(await dialog.getByRole("listbox", { name: "Models" }).getByRole("option").count(), 2);
  await box.fill("nothing like this");
  await dialog.getByText("No model matches", { exact: false }).waitFor();
  await box.press("Escape");
  assert.equal(await box.count(), 0);
  await picker.click();
  await readable(p, "engine-picker", "/tmp/engine-picker");
  await box.fill("go deep");
  assert.equal(await dialog.getByRole("listbox", { name: "Models" }).getByRole("option").count(), 1);
  await box.press("Enter");
  await dialog.getByRole("button", { name: "Model DeepSeek V4.1 Flash OpenCode Go" }).waitFor();
  await readable(p, "engine-panel", "/tmp/engine-panel");
  await click("Close");
  await p.reload();
  await button("Draft").waitFor();
  await wg.locator("[data-thread]").first().click();
  await card.getByText("DeepSeek V4.1 Flash at OpenCode Go", { exact: false }).waitFor();
  await p.getByLabel("Message to the editor").fill("Now?");
  await click("Ask editor");
  await card.locator('[data-by="editor"]').getByText("Answered by deepseek-v4.1-flash").waitFor();
  await saved();
  await click("Review");
  await dialog.getByText("DeepSeek V4.1 Flash at OpenCode Go").waitFor();
  await readable(p, "engine-dialog", "/tmp/engine-dialog");
  await click("Start review");
  await status.getByText("Cost about $0.006", { exact: false }).waitFor();
  await click("Model & usage");
  await dialog.getByRole("row", { name: /^DeepSeek V4\.1 Flash · OpenCode Go 2× / }).waitFor();
  await dialog.getByRole("row", { name: /^Conversations 1× / }).waitFor();
  await click("Close");
  console.log("Model choice, search, disclosure and usage OK");

  // Every revision checked at once: only the changed notes are sent, and writing goes on meanwhile.
  await wg.getByText("It ended.").click();
  await p.keyboard.press("Home");
  await p.keyboard.press("ArrowRight");
  await p.keyboard.type("so ");
  await button("Check 1 revision").waitFor();
  await wg.getByText("My club likes it a lot.").click();
  await p.keyboard.press("End");
  await p.keyboard.press("ArrowLeft");
  await p.keyboard.type(" slowly");
  await button("Check 2 revisions").waitFor();
  await readable(p, "revision-bulk", "/tmp/revision-bulk");
  const priorCalls = calls().length;
  await click("Check 2 revisions");
  await p.getByText("1 settled, 1 better.").waitFor();
  assert.equal(calls().length, priorCalls + 2);
  const sent = calls()[priorCalls];
  assert.deepEqual(sent.revised.map((n) => n.passage).sort(), [
    "Iso t ended.",
    "My club likes it a lot slowly.",
  ]);
  assert(!("current" in sent));
  assert.deepEqual(
    sent.background.blocks.map((b) => !!b.notes),
    [true, true, false],
  );
  assert.equal(await p.getByRole("button", { name: /^Check \d/ }).count(), 0);
  // Still in reach far down a long rail.
  await p.locator("article[data-card]").last().scrollIntoViewIfNeeded();
  const { y } = await button("✓ Resolve 1 settled").boundingBox();
  assert(y > 0 && y < 420, `Bulk actions stay visible: ${y}`);
  await p.screenshot({ path: "/tmp/revision-bulk-scrolled.png" });
  await click("✓ Resolve 1 settled");
  await p.getByText("1 note resolved.").waitFor();
  await p.getByText("Resolved · 1").waitFor();
  await click("Reopen it");
  await p.getByText("Resolved · 0").waitFor();
  await p.locator('article[data-standing="settled"]').waitFor();
  await readable(p, "revision-bulk-done", "/tmp/revision-bulk-done");
  await saved();
  await p.reload();
  await p.getByRole("button", { name: "✓ Resolve 1 settled" }).waitFor();
  console.log("Checking and resolving in bulk, reopening OK");
  assert.deepEqual(errors, []);
} catch (e) {
  console.log((await p.locator("body").innerText()).slice(0, 1500), calls().length, errors);
  await p.screenshot({ path: "/tmp/revision-error.png" });
  throw e;
} finally {
  await b.close();
  try {
    pi("stop");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
