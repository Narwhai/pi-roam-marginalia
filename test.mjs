import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { chromium } from "playwright";
const browser = await chromium.launch();
const p = await browser.newPage({ viewport: { width: 1280, height: 800 } });
p.setDefaultTimeout(3000);
const errors = [];
p.on("pageerror", (err) => {
  errors.push(err);
  console.error(err);
});
p.on("dialog", (d) => d.accept());
const go = async () => p.goto("file://" + process.cwd() + "/dist/index.html");
const button = (name) => p.getByRole("button", { name, exact: true });
const key = (k) => p.keyboard.press(k);
const upload = async (raw) => {
  await p
    .locator("input[type=file]")
    .setInputFiles({ name: "obsidian.md", mimeType: "text/markdown", buffer: Buffer.from(raw) });
  await p.getByText("obsidian.md", { exact: true }).waitFor({ state: "attached" });
  await p.waitForTimeout(100);
};
async function download() {
  await button("Export .md ↓").click();
  const promise = p.waitForEvent("download");
  await button("Download copy ↓").click();
  const download = await promise;
  const out = readFileSync(await download.path(), "utf8");
  await button("Close").click();
  return out;
}
try {
  await go();
  const wg = p.locator("wg-content");
  const first = p.locator('[data-thread="1"]');
  await first.click();
  await p.getByPlaceholder("Write a reply…").fill("Is this too abrupt?");
  await button("Send reply").click();
  await wg.click();
  await key("Control+Home");
  await p.keyboard.type("Test ");
  await p.waitForTimeout(100);
  assert.equal(await first.textContent(), "the light was on");
  await first.click();
  await p.keyboard.type("soft ");
  await p.waitForTimeout(150);
  assert.match(await first.textContent(), /soft/);
  await p.reload();
  await first.click();
  assert.match(await first.textContent(), /soft/);
  await p.getByText("Original passage").waitFor();
  await p.getByText("Is this too abrupt?", { exact: false }).waitFor();
  await p.locator('[data-card="1"]').getByText("Resolve").click();
  await button("Resolved · 1").click();
  await button("Reopen").click();
  await button("Notes · 3").click();
  await wg.click();
  await key("Control+Home");
  await key("Shift+End");
  await button("＋ Note").click();
  await p.locator("textarea").fill("My own comment");
  await button("Add note").click();
  await p.getByText("My own comment").waitFor();
  assert.match(await p.locator('[data-thread="4"]').innerText(), /^Test /);
  const sample = await download();
  assert.match(sample, /^# Test /);
  assert(!sample.includes("My own comment"));
  console.log("Threads, edits, position shifts, resolution, selection, reload and clean export OK");
  const fixture =
    '\ufeff---\ntags: [draft]\n---\n\n# Title\n\nOriginal prose.\n\nA __bold__ word and *italics*.\n\nA [[Wiki link|label]] and ![[screenshot.png]]\n\n> [!NOTE] On callouts\n> Text.\n\n- [x] Task\n\n```ts\nconsole.log("example");\n```\n\n{{< figure src="x" >}}\n\n| A | B |\n|---|---|\n| a | b |\n\nFootnote.[^1]\n\n[^1]: Hello\n\n- normal\n- list\n\n1. numbered\n2. list\n\n[Link](https://example.org)\n\n![](https://example.org/image.png)\n\n<div>literal</div>\n'.replaceAll(
      "\n",
      "\r\n",
    );
  await upload(fixture);
  assert.equal(await download(), fixture);
  await wg.getByText("Original prose.").click();
  await key("Home");
  await p.keyboard.type("New ");
  await p.waitForTimeout(100);
  assert.equal(await download(), fixture.replace("Original prose.", "New Original prose."));
  console.log("Obsidian/Hugo fixture unchanged round trip and single-paragraph edit byte comparisons OK");
  await upload("One __bold__ example.\n\nAnother __bold__ example.\n");
  await wg.getByText("One", { exact: false }).first().click();
  await key("Home");
  await p.keyboard.type("New ");
  await p.waitForTimeout(100);
  assert.equal(await download(), "New One __bold__ example.\n\nAnother __bold__ example.\n");
  console.log("Same-paragraph __bold__ syntax retained");
  const whitespaceFixture = "A __bold__ word.\n\nHard break  \nkept.\n\n```txt\n&#x20;\n```\n";
  await upload(whitespaceFixture);
  await wg.getByText("A bold word.").first().click();
  await key("End");
  await p.keyboard.type(" ");
  const spaced = whitespaceFixture.replace("word.", "word. ");
  assert.equal(await download(), spaced);
  await upload(spaced);
  assert.equal(await wg.locator("p").first().textContent(), "A bold word. ");
  await button("New").click();
  await wg.click();
  await p.keyboard.type("Trailing spaces  ");
  await button("Export .md ↓").click();
  assert.equal(await p.getByRole("alert").count(), 0);
  await button("Close").click();
  assert.equal(await download(), "Trailing spaces  \n");
  console.log("Literal trailing spaces on edit, export and re-import OK");
  await button("New").click();
  await wg.click();
  await p.keyboard.type("Chapter");
  assert.equal(
    await p.locator("wordgard-editor").evaluate((el) => getComputedStyle(el).outlineStyle),
    "none",
  );
  const style = p.getByLabel("Paragraph style");
  await style.selectOption({ label: "Heading 2" });
  assert.equal(await wg.locator("h2").innerText(), "Chapter");
  await key("Control+Alt+1");
  await wg.locator("h1").waitFor();
  await style.locator('option[value="1"]:checked').waitFor({ state: "attached" });
  assert.equal(await download(), "# Chapter\n");
  await wg.locator("h1").click();
  await key("Control+Alt+0");
  await wg.locator("p").waitFor();
  await key("End");
  await key("Shift+Home");
  for (const [label, tag, shortcut] of [
    ["Bold", "strong", "Control+b"],
    ["Italic", "em", "Control+i"],
    ["Strikethrough", "s", "Control+Shift+x"],
    ["Inline code", "code", "Control+Backquote"],
    ["Bulleted list", "ul", "Control+Shift+8"],
    ["Numbered list", "ol", "Control+Shift+7"],
    ["Block quote", "blockquote", "Control+Shift+9"],
  ]) {
    await button(label).click();
    await wg.locator(tag).waitFor();
    await p.getByRole("button", { name: label, exact: true, pressed: true }).waitFor();
    await key(shortcut);
    await wg.locator(tag).waitFor({ state: "detached" });
  }
  await button("Keyboard shortcuts").click();
  await p.getByRole("dialog", { name: "Keyboard shortcuts" }).waitFor();
  await key("Escape");
  console.log("Focus style, block styles, Markdown heading export, toolbar and shortcuts OK");
  await p.setViewportSize({ width: 375, height: 780 });
  await button("Example").click();
  await first.click();
  await p.getByPlaceholder("Write a reply…").waitFor();
  assert(await p.evaluate(() => document.documentElement.scrollWidth <= 375));
  await button("New").click();
  await wg.click();
  await p.keyboard.type("A new page.");
  await p.waitForTimeout(120);
  assert.equal((await download()).trim(), "A new page.");
  assert.deepEqual(errors, []);
  console.log("Narrow layout OK");
} catch (e) {
  console.error((await p.locator("body").innerText()).slice(0, 600));
  await p.screenshot({ path: "/tmp/merr.png" });
  throw e;
} finally {
  await browser.close();
}
