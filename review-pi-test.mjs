// This test installs an isolated source copy into a disposable Pi. Never launch the real CLI by default.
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
const live = process.argv[2] === "--live-synthetic";
const dir = mkdtempSync(join(tmpdir(), "review-pi-")),
  root = join(dir, "plugin"),
  log = join(dir, "requests");
const pi = (...args) => execFileSync("pi-roam", ["--dir", join(dir, "pi"), ...args], { encoding: "utf8" });
const b = await chromium.launch();
const p = await (await b.newContext({ viewport: { width: 1320, height: 900 } })).newPage();
p.setDefaultTimeout(live ? 90000 : 8000);
const errors = [];
p.on("pageerror", (e) => errors.push(e.message));
p.on("console", (m) => {
  if (m.type() === "error") console.log(m.text().slice(0, 250));
});
const button = (name) => p.getByRole("button", { name, exact: true });
const click = (name) => button(name).click();
const wait = (text) => p.getByText(text, { exact: false }).first().waitFor();
const wg = p.locator("wg-content");
const calls = () =>
  existsSync(log)
    ? readFileSync(log, "utf8")
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line))
    : [];
const sample = "The box of spare keys are under the counter.";
try {
  mkdirSync(root);
  for (const f of readdirSync(".").filter((f) => /\.(ts|tsx|json|css)$/.test(f)))
    copyFileSync(f, join(root, f));
  cpSync(join(process.cwd(), "node_modules"), join(root, "node_modules"), { recursive: true });
  cpSync("fonts", join(root, "fonts"), { recursive: true });
  if (!live) {
    const path = join(root, "model-cli.ts"),
      code = readFileSync(path, "utf8");
    const fake = join(dir, "mock");
    const mock = code.replace(/const exe\s*=\s*join\(home,[^;]+;/, `const exe=${JSON.stringify(fake)};`);
    assert.notEqual(mock, code);
    writeFileSync(path, mock);
    writeFileSync(
      fake,
      `#!/usr/bin/env node
const fs=require('node:fs');
const arg=(name)=>process.argv[process.argv.indexOf(name)+1];
if(process.argv.includes('--list-models')){console.log('provider model context\\nopenai-codex gpt-6-luna 272K\\nopencode-go deepseek-v4.1-flash 1M');process.exit()}
const input=JSON.parse(fs.readFileSync(0,'utf8'));
fs.appendFileSync(${JSON.stringify(log)},JSON.stringify(input)+'\\n');
let reply=input.proposed ? (input.question==='veto' ? ['check agreement'] : []) : [{passage:1,comment:'Review fixture: check agreement.'}];
if(input.question==='empty')reply=[];
if(input.question==='invalid')reply=[{passage:888,comment:'Wrong anchor'}];
const msg={role:'assistant',provider:arg('--provider'),model:arg('--model'),stopReason:'stop',usage:{input:1000,output:50,cacheRead:200,cacheWrite:0,cost:{total:0.002}},content:[{type:'text',text:JSON.stringify(reply)}]};
setTimeout(()=>console.log(JSON.stringify({type:'message_end',message:msg})),input.question==='slow'?1500:0);`,
      { mode: 0o700 },
    );
  }
  const url = pi("start", "--port", "0").match(/https?:\/\/\S+/)?.[0];
  console.log(pi("plugin", "install", root, "--yes"));
  await p.goto(url);
  await p.waitForFunction(() => !location.hash);
  await p.goto(new URL("/?app=roman.marginalia.app", url).href);
  await p
    .locator("input[type=file]")
    .first()
    .setInputFiles({
      name: "Fixture.md",
      mimeType: "text/markdown",
      buffer: Buffer.from("---\nsecret: PRIVATE\n---\n" + sample + "\n\nOnly the second paragraph."),
    });
  await click("Create");
  await button("Fixture").waitFor();
  await wg.click();
  await p.keyboard.press("Control+Home");
  await p.keyboard.press("Shift+End");
  await click("Review");
  await p.getByText("Preview text to send", { exact: false }).click();
  await p.getByRole("dialog").getByText(sample, { exact: true }).waitFor();
  assert.equal(await p.getByRole("dialog").locator("li").count(), 1);
  await p.getByLabel("Voice", { exact: true }).uncheck();
  await p
    .getByPlaceholder("Audience, intent, or a specific question…")
    .fill("Formal English. Check agreement.");
  await p.screenshot({ path: "/tmp/review-dialog.png" });
  assert.equal(calls().length, 0);
  await click("Start review");
  const status = p.locator("[role=status]").filter({ has: button("Dismiss") });
  await status.waitFor();
  console.log("Review:", await status.innerText());
  assert.match(await status.innerText(), /review note(s)? added/);
  await wait("Saved to Pi");
  await p.reload();
  await button("Fixture").waitFor();
  assert.equal(await wg.locator("[data-thread]").first().textContent(), sample);
  const card = p.locator("article[data-card]").first();
  console.log("Persisted:", (await card.innerText()).slice(0, 300));
  assert.equal(await wg.innerText(), sample + "\n\nOnly the second paragraph.");
  await click("Export .md ↓");
  await wait("Exact match");
  await click("Close");
  if (!live) {
    assert.equal(calls().length, 2);
    assert.equal(calls()[0].title, "Fixture");
    assert.equal(calls()[0].scope, "a selection from a longer manuscript");
    assert.deepEqual(calls()[0].manuscript, [{ block: "paragraph", passages: [{ id: 1, text: sample }] }]);
    assert.deepEqual(calls()[0].background, {
      blocks: [
        { block: "paragraph", passages: [sample], here: true },
        { block: "paragraph", passages: ["Only the second paragraph."] },
      ],
    });
    assert.deepEqual(calls()[1].background, calls()[0].background);
    assert(!calls()[0].focus.includes("Voice"));
    async function begin(q) {
      await click("Review");
      await p.getByLabel("Entire manuscript").check();
      await p.getByLabel(/^Follow up on/).uncheck();
      await p.getByLabel("Compare with").selectOption({ label: "Nothing" });
      await p.getByPlaceholder("Audience, intent, or a specific question…").fill(q);
      await click("Start review");
    }
    await card.getByRole("button", { name: "Reply" }).click();
    await click("Private notes");
    await p.getByLabel("Private note", { exact: true }).fill("PRIVATE reply");
    await click("Save note");
    await wait("Saved to Pi");
    assert.equal(calls().length, 2);
    for (const [q, expected] of [
      ["same", "already attached"],
      ["veto", "withheld"],
      ["empty", "No issues flagged"],
      ["invalid", "invalid response"],
    ]) {
      await begin(q);
      await status.waitFor();
      assert((await status.innerText()).includes(expected), await status.innerText());
      await click("Dismiss");
    }
    const before = calls().length;
    await begin("slow");
    for (let i = 0; i < 60 && calls().length === before; i++) await p.waitForTimeout(50);
    assert.equal(calls().length, before + 1);
    await click("Stop review");
    await wait("Review stopped");
    await click("Dismiss");
    await p.waitForTimeout(1950);
    assert.equal(calls().length, before + 1, "Cancellation must prevent validation request");
    await begin("slow");
    await button("Stop review").waitFor();
    await wg.click();
    await p.keyboard.press("Control+End");
    await p.keyboard.type(" New sentence.");
    await status.waitFor();
    assert((await status.innerText()).includes("manuscript changed"), await status.innerText());
    assert(calls().length >= before + 1);
    assert.equal(await p.locator("article[data-card]").count(), 1);
    await wait("Saved to Pi");
    await click("Dismiss");
    const other = await p.context().newPage();
    await other.goto(p.url());
    await other.getByRole("button", { name: "Fixture", exact: true }).waitFor();
    const prior = calls().length;
    await begin("slow");
    for (let i = 0; i < 60 && calls().length === prior; i++) await p.waitForTimeout(50);
    assert.equal(calls().length, prior + 1);
    await other.locator("wg-content").click();
    await other.keyboard.press("Control+End");
    await other.keyboard.type(" From another tab.");
    await other.getByText("Saved to Pi").waitFor();
    await status.waitFor();
    assert((await status.innerText()).includes("manuscript changed"), await status.innerText());
    assert.equal(await p.locator("article[data-card]").count(), 1);
    assert.equal(calls().length, prior + 1, "A superseded review must not be sent for validation");
    await other.close();
    assert(!JSON.stringify(calls()).includes("PRIVATE"));
    await p.setViewportSize({ width: 390, height: 800 });
    await click("Review");
    await p.getByRole("dialog").waitFor();
    await p.screenshot({ path: "/tmp/review-mobile.png" });
    assert(await p.evaluate(() => document.documentElement.scrollWidth <= 390));
    await click("Cancel");
    console.log(
      "Scope, focus, veto, empty, invalid, cancellation, stale result, metadata, mobile and clean export OK",
    );
  }
  assert.deepEqual(errors, []);
} catch (e) {
  console.log((await p.locator("body").innerText()).slice(0, 1000));
  await p.screenshot({ path: "/tmp/review-error.png" });
  throw e;
} finally {
  await b.close();
  try {
    pi("stop");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
