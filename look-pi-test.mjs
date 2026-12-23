// Fonts, text settings and focus mode, in a disposable Pi. No model is called.
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright";
import assert from "node:assert/strict";
import { readable } from "./contrast.mjs";
const dir = mkdtempSync(join(tmpdir(), "look-pi-"));
const pi = (...args) => execFileSync("pi-roam", ["--dir", join(dir, "pi"), ...args], { encoding: "utf8" });
const b = await chromium.launch();
const p = await (await b.newContext({ viewport: { width: 1720, height: 960 } })).newPage();
p.setDefaultTimeout(8000);
const errors = [];
p.on("pageerror", (e) => errors.push(e.message));
p.on("console", (m) => m.type() === "error" && errors.push(m.text()));
const fetched = [];
p.on("response", (r) => r.url().includes("/fonts/") && fetched.push([r.url().split("/").at(-1), r.status()]));
const button = (name) => p.getByRole("button", { name, exact: true });
const click = (name) => button(name).click();
const wg = p.locator("wg-content");
/** Characters on each full line of the longest paragraph, and the text's own looks. */
const measure = () =>
  wg.evaluate((el) => {
    const block = [...el.querySelectorAll("p")].sort(
      (a, b) => b.textContent.length - a.textContent.length,
    )[0];
    const lines = [];
    const range = document.createRange();
    const walk = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
    let top,
      n = 0;
    for (let t; (t = walk.nextNode()); )
      for (let i = 0; i < t.length; i++) {
        range.setStart(t, i);
        range.setEnd(t, i + 1);
        const y = range.getBoundingClientRect().top;
        if (top !== undefined && y - top > 8) {
          lines.push(n);
          n = 0;
        }
        top = y;
        n++;
      }
    const { fontFamily, fontSize, lineHeight } = getComputedStyle(block);
    return {
      line: Math.round(lines.reduce((a, b) => a + b, 0) / lines.length),
      fontFamily,
      fontSize,
      ratio: parseFloat(lineHeight) / parseFloat(fontSize),
    };
  });
const caret = () =>
  p.evaluate(() => {
    const host = [...document.querySelectorAll("*")].find((e) => e.shadowRoot?.querySelector("wg-content"));
    const s = host.shadowRoot.getSelection?.() ?? document.getSelection();
    const r = s.getRangeAt(0).cloneRange();
    const box =
      r.getClientRects()[0] ??
      (r.startContainer.childNodes[r.startOffset] ?? r.startContainer).getBoundingClientRect();
    return box.top;
  });
const prose =
  "The owner had a system that made sense only to him, and a field guide to British moths sat next to a biography of somebody I had never heard of. "
    .repeat(4)
    .trim();
const source =
  [
    "# A heading",
    prose,
    "## Second",
    "- one\n- two",
    "> A quote.",
    ...Array.from({ length: 14 }, (_, i) => `Paragraph ${i}. ${prose}`),
  ].join("\n\n") + "\n";
try {
  const url = pi("start", "--port", "0").match(/https?:\/\/\S+/)?.[0];
  pi("plugin", "install", process.cwd(), "--yes");
  await p.goto(url);
  await p.waitForFunction(() => !location.hash);
  await p.goto(new URL("/?app=roman.marginalia.app", url).href);
  await p
    .locator("input[type=file]")
    .first()
    .setInputFiles({ name: "Type.md", mimeType: "text/markdown", buffer: Buffer.from(source) });
  await click("Create");
  await button("Type").waitFor();

  // The font the text asks for is the one it gets, from Pi itself, and only the files needed.
  await p.waitForFunction(() =>
    [...document.fonts].some((f) => f.family.includes("Literata") && f.status === "loaded"),
  );
  assert(fetched.length && fetched.every(([, status]) => status === 200), JSON.stringify(fetched));
  assert(!fetched.some(([f]) => /quattro|atkinson|latin-ext/.test(f)), "Unused fonts are not fetched");
  let now = await measure();
  assert.match(now.fontFamily, /^"?Marginalia Literata/);
  assert(now.line >= 60 && now.line <= 70, `A comfortable line: ${now.line}`);
  await readable(p, "look-page", "/tmp/look-page");
  const missing = await p.request.get(new URL("/roman.marginalia/fonts/1/..%2Fserver.ts", url).href);
  assert(missing.status() >= 400);

  // Each font holds about as many characters; every setting shows at once and is kept.
  await click("Text and focus");
  const panel = p.getByRole("dialog", { name: "Text and focus" });
  for (const font of ["Source Serif", "iA Writer Quattro", "Atkinson Hyperlegible"]) {
    await panel.getByRole("button", { name: new RegExp(font) }).click();
    await p.evaluate(() => document.fonts.ready);
    await p.waitForTimeout(150);
    now = await measure();
    assert(now.line >= 59 && now.line <= 71, `${font}: ${now.line}`);
  }
  await readable(p, "look-panel", "/tmp/look-panel");
  // Pi registers names of its own for the page: a clash would drop a colour, which contrast alone doesn't show.
  const lost = await p.evaluate(() => {
    const app = document.querySelector("[data-closed]");
    const probe = app.appendChild(document.createElement("i"));
    const names = [...document.styleSheets, ...document.adoptedStyleSheets]
      .flatMap((sheet) => [...sheet.cssRules])
      .flatMap((rule) => (rule.style ? [...rule.style] : []))
      .filter((name) => name.startsWith("--mg-") && name !== "--mg-serif");
    const lost = [...new Set(names)].filter((name) => {
      if (!getComputedStyle(app).getPropertyValue(name).trim())
        return !/accent|wash|type|measure|sheet/.test(name);
      if (!/light-dark|#|rgb/.test(getComputedStyle(app).getPropertyValue(name))) return false;
      probe.style.backgroundColor = `var(${name})`;
      return getComputedStyle(probe).backgroundColor === "rgba(0, 0, 0, 0)";
    });
    probe.remove();
    return { lost, names: names.length };
  });
  assert(lost.names > 30, String(lost.names));
  assert.deepEqual(lost.lost, []);
  assert.notEqual(
    await p.locator('[data-picked="true"]').evaluate((el) => getComputedStyle(el).backgroundColor),
    "rgba(0, 0, 0, 0)",
    "The open manuscript stands out",
  );
  // Dark follows Pi, unless chosen here; the whole app goes along.
  const page = () => wg.evaluate((el) => getComputedStyle(el).color);
  const ink = await page();
  await p.emulateMedia({ colorScheme: "dark" });
  await p.waitForTimeout(150);
  const inkDark = await page();
  assert.notEqual(inkDark, ink);
  await panel.getByRole("button", { name: "Light", exact: true }).click();
  assert.equal(await page(), ink);
  await p.emulateMedia({ colorScheme: "light" });
  await panel.getByRole("button", { name: "Dark", exact: true }).click();
  assert.equal(await page(), inkDark);
  await panel.getByRole("button", { name: "Same as Pi" }).click();
  assert.equal(await page(), ink);
  await panel.getByRole("button", { name: "Larger text" }).click();
  await panel.getByRole("button", { name: "Larger text" }).click();
  await panel.getByRole("button", { name: "Narrow" }).click();
  await panel.getByRole("button", { name: "Airy" }).click();
  now = await measure();
  assert.equal(now.fontSize, "22px");
  assert(now.line >= 49 && now.line <= 61, `Narrow: ${now.line}`);
  assert(Math.abs(now.ratio - 1.9) < 0.02);
  await p.keyboard.press("Escape");
  assert.equal(await panel.count(), 0);
  await p.reload();
  await button("Type").waitFor();
  await p.waitForFunction(() =>
    [...document.fonts].some((f) => f.family.includes("Atkinson") && f.status === "loaded"),
  );
  assert.equal((await measure()).fontSize, "22px");
  await click("Text and focus");
  await panel.getByRole("button", { name: "Reset" }).click();
  await wg.locator("p").first().click();
  assert.equal(await panel.count(), 0, "Clicking the page closes it");
  assert.equal((await measure()).fontSize, "20px");
  await click("Export .md ↓");
  await p.getByRole("dialog").getByText("Exact match", { exact: false }).waitFor();
  await click("Close");
  console.log("Fonts, line length, settings kept and Markdown untouched OK");

  // Focus mode covers everything, Pi's bar too. Other paragraphs fade, and the line being written stays put.
  await wg.getByText("Paragraph 6.").click();
  await p.keyboard.press("Control+Shift+f");
  await p.waitForTimeout(350);
  for (const name of ["Review", "Bold", "＋ New manuscript"])
    assert.equal(await button(name).isVisible(), false, name);
  const covered = await p.evaluate(() => !!document.elementFromPoint(20, 10)?.closest('[data-focus="true"]'));
  assert(covered, "Pi's bar is covered");
  const fades = () =>
    wg.evaluate((el) => [...el.children].map((c) => Math.round(getComputedStyle(c).opacity * 10) / 10));
  let shown = await fades();
  assert.equal(shown.length, 19);
  assert.deepEqual(
    shown.flatMap((o, i) => (o === 1 ? [i] : [])),
    [11],
  );
  await p.keyboard.press("End");
  const heights = [];
  for (let i = 0; i < 5; i++) {
    await p.keyboard.type(
      " and it went on like this for some time until the line had to turn over once more",
    );
    await p.waitForTimeout(60);
    heights.push(await caret());
  }
  await p.keyboard.press("Enter");
  await p.keyboard.type("New one.");
  await p.waitForTimeout(260);
  heights.push(await caret());
  assert(Math.max(...heights) - Math.min(...heights) < 6, `Steady: ${heights}`);
  assert.deepEqual(
    (await fades()).flatMap((o, i) => (o === 1 ? [i] : [])),
    [12],
  );
  await readable(p, "look-focus", "/tmp/look-focus");
  // A click elsewhere moves the light, not the page.
  const before = await p.evaluate(
    () =>
      document.querySelector("[data-steady]").querySelector(":scope > div:nth-of-type(2)")?.scrollTop ?? 0,
  );
  await wg.getByText("Paragraph 7.").click({ position: { x: 40, y: 10 } });
  await p.waitForTimeout(250);
  assert.equal(
    await p.evaluate(
      () =>
        document.querySelector("[data-steady]").querySelector(":scope > div:nth-of-type(2)")?.scrollTop ?? 0,
    ),
    before,
  );
  await p.keyboard.press("Escape");
  await button("Review").waitFor();
  assert((await fades()).every((o) => o === 1));
  // Dialogs still take their own Escape, and both effects can be off.
  await click("Text and focus");
  await panel.getByLabel("Dim all but the current paragraph").uncheck();
  await panel.getByLabel("Keep the line I'm writing at one height").uncheck();
  await panel.getByRole("button", { name: "Start focus mode" }).click();
  await p.waitForTimeout(250);
  assert((await fades()).every((o) => o === 1));
  await p.mouse.move(700, 300);
  await click("Leave focus (Esc)");
  await button("Review").waitFor();
  console.log("Focus mode: covered, faded, steady, left and both options off OK");

  // What is typed is what is kept: no curly quotes, dashes, ellipses or anything else made of it. Not ever.
  await click("＋ New manuscript");
  await p.getByLabel("Title", { exact: true }).fill("Exact");
  await click("Create");
  await button("Exact").waitFor();
  await wg.click();
  const typed = `"It's" 'so' -- she said --- wait... (c) (tm) 1/2 -> <- => != 5' 6" rock 'n' roll `;
  await p.keyboard.type(typed + "end");
  await p.getByText("Saved to Pi").waitFor();
  assert.equal(await wg.innerText(), typed + "end");
  await p.reload();
  await button("Exact").waitFor();
  assert.equal(await wg.innerText(), typed + "end");
  await click("Export .md ↓");
  const exported = await p.getByRole("dialog").locator("pre").innerText();
  assert(!/[\u2010-\u2027\u2030-\u205e\u00a9\u2122\u00bd\u2190-\u21ff]/.test(exported), exported);
  for (const part of [`"It's" 'so'`, "--", "---", "wait...", `5' 6"`]) assert(exported.includes(part), part);
  await click("Close");
  console.log("Typed punctuation kept exactly OK");
  await p.setViewportSize({ width: 390, height: 800 });
  await click("Text and focus");
  assert(await p.evaluate(() => document.documentElement.scrollWidth <= 390));
  await p.screenshot({ path: "/tmp/look-mobile.png" });
  assert.deepEqual(errors, []);
} catch (e) {
  console.log((await p.locator("body").innerText()).slice(0, 700), errors, fetched);
  await p.screenshot({ path: "/tmp/look-error.png" });
  throw e;
} finally {
  await b.close();
  pi("stop");
  rmSync(dir, { recursive: true, force: true });
}
