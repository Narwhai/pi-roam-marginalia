// Conversations and the writing brief, in a disposable Pi with a scripted editor. No model is called.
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
const dir = mkdtempSync(join(tmpdir(), "talk-pi-")),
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
const called = async (n) => {
  for (let i = 0; i < 100 && calls().length < n; i++) await p.waitForTimeout(50);
  assert.equal(calls().length, n);
};
const wg = p.locator("wg-content"),
  card = p.locator("article[data-card]").first();
const editorSays = card.locator('[data-by="editor"]');
const ask = async (text) => {
  await p.getByLabel("Message to the editor").fill(text);
  await click("Ask editor");
};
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
const last=input.conversation?.at(-1)?.text ?? '';
const reply=input.proposed ? (last==='veto' ? ['Answer to'] : []) : input.manuscript ? [] : {reply:'Answer to: '+last};
const msg={role:'assistant',provider:arg('--provider'),model:arg('--model'),stopReason:'stop',usage:{input:1000,output:50,cacheRead:200,cacheWrite:0,cost:{total:0.002}},content:[{type:'text',text:JSON.stringify(reply)}]};
setTimeout(()=>console.log(JSON.stringify({type:'message_end',message:msg})),last.startsWith('slow')?1500:0);`,
    { mode: 0o700 },
  );
  const url = pi("start", "--port", "0").match(/https?:\/\/\S+/)?.[0];
  pi("plugin", "install", root, "--yes");
  await p.goto(url);
  await p.waitForFunction(() => !location.hash);
  await p.goto(new URL("/?app=roman.marginalia.app", url).href);
  const source = "First line here.\n\nThe light was on.\n\nUse `PRIVATE` here.\n\nLast line here.";
  await p
    .locator("input[type=file]")
    .first()
    .setInputFiles({ name: "Talk.md", mimeType: "text/markdown", buffer: Buffer.from(source) });
  await click("Create");
  await button("Talk").waitFor();

  await click("Brief");
  await p.getByLabel("Who is this for?").fill("Night walkers");
  await readable(p, "talk-brief", "/tmp/talk-brief");
  await click("Save brief");
  await wg.getByText("The light was on.").click();
  await p.keyboard.press("Home");
  await p.keyboard.press("Shift+End");
  await click("＋ Note");
  await p.locator("textarea[name=body]").fill("Is this too plain?");
  await click("Add note");
  await p.getByLabel("Message to the editor").fill("half a question");
  await click("Private notes");
  await p.getByLabel("Private note", { exact: true }).fill("PRIVATE thought");
  await click("Save note");
  await button("Private notes · 1").waitFor();
  await readable(p, "talk-private", "/tmp/talk-private");
  await click("Conversation");
  assert.equal(await p.getByText("PRIVATE thought").count(), 0, "Private notes stay out of the conversation");
  // Clicking the manuscript closes the card; what was typed is still there on return.
  await wg.getByText("Last line here.").click();
  await wg.locator("[data-thread]").first().click();
  await click("Conversation");
  assert.equal(await p.getByLabel("Message to the editor").inputValue(), "half a question");
  await p.getByText("Saved to Pi").waitFor();
  assert.equal(calls().length, 0, "Nothing is sent before asking");

  await ask("I meant it to be plain.");
  await editorSays.getByText("Answer to: I meant it to be plain.").waitFor();
  assert.equal(calls().length, 2);
  assert.deepEqual(calls()[0], {
    brief: { audience: "Night walkers" },
    title: "Talk",
    passage: "The light was on.",
    note: { from: "writer", text: "Is this too plain?" },
    conversation: [{ from: "writer", text: "I meant it to be plain." }],
    background: {
      blocks: [
        { block: "paragraph", passages: ["First line here."] },
        { block: "paragraph", passages: ["The light was on."], here: true },
        { omitted: "paragraph with inline code" },
        { block: "paragraph", passages: ["Last line here."] },
      ],
    },
  });
  assert.deepEqual(calls()[1].background, calls()[0].background);
  await card.getByText("the whole piece as background", { exact: false }).waitFor();
  await ask("And now?");
  await editorSays.getByText("Answer to: And now?").waitFor();
  assert.equal(calls()[2].conversation.length, 3);
  // Turned off for this manuscript, only what is near goes out, also after a reload.
  await click("Brief");
  await p.getByLabel(/^Let the editor read the whole piece/).uncheck();
  await click("Save brief");
  await p.getByText("Saved to Pi").waitFor();
  await p.reload();
  await button("Talk").waitFor();
  await wg.locator("[data-thread]").first().click();
  await card.getByText("nearby text", { exact: false }).waitFor();
  assert.equal(await button("Check again").count(), 0);
  await readable(p, "talk-thread", "/tmp/talk-thread");
  console.log("Brief, private notes, exact request and multi-turn history OK");

  await ask("veto");
  await card.getByText("withheld", { exact: false }).waitFor();
  const off = calls()[4];
  assert(!off.background);
  assert.deepEqual([off.before, off.after], [["First line here."], ["Last line here."]]);
  assert.equal(await editorSays.count(), 2);
  assert(!(await card.innerText()).includes("Answer to: veto"));
  await ask("slow stop");
  await called(7);
  await click("Stop");
  await card.getByText("No answer yet.").waitFor();
  await p.waitForTimeout(2000);
  await called(7);
  assert.equal(await editorSays.count(), 2);
  console.log("Withheld answer and stop OK");

  // Reload with a question still waiting: nothing is sent again until asked, then Try again answers it.
  await p.getByText("Saved to Pi").waitFor();
  await p.reload();
  await button("Talk").waitFor();
  await wg.locator("[data-thread]").first().click();
  await card.getByText("No answer yet.").waitFor();
  await called(7);
  // The stopped question still counts, as a call that reported nothing.
  await click("Model & usage");
  await p.getByText("1 stopped or failed call reported no usage", { exact: false }).waitFor();
  await click("Close");
  await click("Try again");
  // Writing continues while the editor answers.
  await called(8);
  await wg.getByText("The light was on.").click();
  await p.keyboard.press("Home");
  await p.keyboard.press("ArrowRight");
  await p.keyboard.type("xx");
  await editorSays.getByText("Answer to: slow stop").waitFor();
  assert.equal(await editorSays.count(), 3);
  assert.match(await wg.innerText(), /Txxhe light was on\./);
  assert.equal(await editorSays.last().getByText("About an earlier version of this passage").count(), 1);
  assert.equal(await p.getByText("PRIVATE thought").count(), 0);
  await click("Private notes · 1");
  assert.equal(await p.getByText("PRIVATE thought").count(), 1);
  assert.equal(await editorSays.count(), 0);
  await click("Conversation · 7");
  console.log("Reload, retry and writing during an answer OK");

  await p.getByText("Saved to Pi").waitFor();
  await click("Review");
  await p.getByLabel(/^Follow up on/).uncheck();
  await p.getByText("Writing brief included").click();
  await p.getByRole("dialog").getByText("Night walkers").waitFor();
  await click("Start review");
  await p.getByText("No issues flagged", { exact: false }).waitFor();
  assert.deepEqual(calls().at(-1).brief, { audience: "Night walkers" });
  assert(!JSON.stringify(calls()).includes("PRIVATE"));

  await click("Export .md ↓");
  const exported = await p.getByRole("dialog").innerText();
  assert(!/Night walkers|Answer to|plain/.test(exported));
  await click("Close");

  await p.goto("about:blank");
  pi("stop");
  const after = pi("start", "--port", "0").match(/https?:\/\/\S+/)?.[0];
  await p.goto(after);
  await p.waitForFunction(() => !location.hash);
  await p.goto(new URL("/?app=roman.marginalia.app", after).href);
  await button("Talk").waitFor();
  await wg.locator("[data-thread]").first().click();
  assert.equal(await editorSays.count(), 3);
  await click("Brief");
  assert.equal(await p.getByLabel("Who is this for?").inputValue(), "Night walkers");
  await click("Cancel");
  await p.setViewportSize({ width: 390, height: 800 });
  assert(await p.evaluate(() => document.documentElement.scrollWidth <= 390));
  await p.getByLabel("Message to the editor").scrollIntoViewIfNeeded();
  await p.screenshot({ path: "/tmp/talk-mobile.png" });
  console.log("Brief in reviews, clean export, restart and narrow layout OK");
  assert.deepEqual(errors, []);
} catch (e) {
  console.log((await p.locator("body").innerText()).slice(0, 1200), calls().length);
  await p.screenshot({ path: "/tmp/talk-error.png" });
  throw e;
} finally {
  await b.close();
  try {
    pi("stop");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
