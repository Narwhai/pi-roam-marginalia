import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright";
import assert from "node:assert/strict";
const dir = mkdtempSync(join(tmpdir(), "marginalia-test-"));
const pi = (...args) => execFileSync("pi-roam", ["--dir", join(dir, "pi"), ...args], { encoding: "utf8" });
const b = await chromium.launch();
const p = await (await b.newContext({ viewport: { width: 1380, height: 920 } })).newPage();
p.setDefaultTimeout(5500);
const errors = [];
p.on("console", (m) => {
  if (m.type() === "error") {
    console.log(m.text().slice(0, 420));
    errors.push(m.text());
  }
});
p.on("pageerror", (err) => {
  errors.push(err.message);
  console.log(err.message);
});
const button = (name, page = p) => page.getByRole("button", { name, exact: true });
const click = (name) => button(name).click();
const write = async (name, group) => {
  await click("＋ New manuscript");
  await p.getByLabel("Title", { exact: true }).fill(name);
  if (group) await p.getByLabel("Collection", { exact: true }).fill(group);
  await click("Create");
  await button(name).waitFor();
};
const wg = p.locator("wg-content");
try {
  const url = pi("start", "--port", "0").match(/https?:\/\/\S+/)?.[0];
  console.log(pi("plugin", "install", process.cwd(), "--yes"));
  await p.goto(url);
  await p.waitForFunction(() => !location.hash);
  const home = new URL("/?app=roman.marginalia.app", url).href;
  await p.goto(home);
  await write("First", "Essays");
  await wg.click();
  await p.keyboard.type("Words on paper");
  await p.keyboard.press("Control+Alt+2");
  await wg.locator("h2").waitFor();
  await p.keyboard.press("Shift+Home");
  await click("＋ Note");
  await p.locator("textarea").fill("My comment");
  await click("Add note");
  await p.getByText("My comment").waitFor();
  await click("Private notes");
  await p.getByLabel("Private note", { exact: true }).fill("My reply");
  await click("Save note");
  await p.getByText("Saved to Pi").waitFor();
  await p.screenshot({ path: "/tmp/marginalia-library.png" });
  console.log("Saved manuscript and comments");
  await click("Add to favourites");
  await button("Remove from favourites").waitFor();
  await click("First");
  await p.getByLabel("Title", { exact: true }).fill("A new title");
  await click("Save changes");
  await button("A new title").waitFor();
  await write("Second");
  await wg.click();
  await p.keyboard.type("Another page");
  await click("Favourites");
  await p.locator('nav[aria-label="Manuscript library"] strong').filter({ hasText: "A new title" }).click();
  await wg.locator("h2").waitFor();
  await p.locator("[data-thread]").first().click();
  await p.getByText(/My reply/).waitFor();
  await click("Library");
  await click("Manage Second");
  await p.getByRole("dialog").getByRole("button", { name: "Archive" }).click();
  await click("Archive (1)");
  await click("Restore Second");
  await button("Second").waitFor();
  assert.equal(await wg.innerText(), "Another page");
  await click("Collapse library");
  await p.reload();
  await button("Second").waitFor();
  assert.equal(await wg.innerText(), "Another page");
  await click("Toggle library");
  console.log("Rename, collection, switching, favourite, archive and restore passed");
  const other = await p.context().newPage();
  other.setDefaultTimeout(5500);
  await other.goto(home);
  await button("Second", other).waitFor();
  await wg.click();
  await p.keyboard.press("Control+End");
  await p.keyboard.type(" on main");
  await p.getByText("Saved to Pi").waitFor();
  await other.getByText("A newer revision is available.", { exact: false }).first().waitFor();
  await other.locator("wg-content").click();
  await other.keyboard.press("Control+End");
  await other.keyboard.type(" in tab");
  await other.getByText("Another copy changed.", { exact: false }).first().waitFor();
  await button("Save as new", other).click();
  await button("Second (copy)", other).waitFor();
  assert.equal(await other.locator("wg-content").innerText(), "Another page in tab");
  await other.close();
  assert.equal(await wg.innerText(), "Another page on main");
  console.log("Two tabs: stale write rejected and saved separately");
  await p.goto("about:blank");
  pi("stop");
  const after = pi("start", "--port", "0").match(/https?:\/\/\S+/)?.[0];
  await p.goto(after);
  await p.waitForFunction(() => !location.hash);
  await p.goto(new URL("/?app=roman.marginalia.app", after).href);
  await p.locator('nav[aria-label="Manuscript library"] strong').filter({ hasText: "A new title" }).click();
  await button("A new title").waitFor();
  assert.equal(await wg.innerText(), "Words on paper");
  await p.locator("[data-thread]").first().click();
  await p.getByText(/My reply/).waitFor();

  await p
    .locator('nav[aria-label="Manuscript library"] strong')
    .filter({ hasText: /^Second$/ })
    .click();
  await button("Second").waitFor();
  assert.equal(await wg.innerText(), "Another page on main");
  console.log("Restarted Pi on fresh origin: manuscript, notes and replies survived");
  await p
    .locator("input[type=file]")
    .first()
    .setInputFiles({
      name: "Test.md",
      mimeType: "text/markdown",
      buffer: Buffer.from("# Title\n\n__Word__ test."),
    });
  await click("Create");
  await button("Test").waitFor();
  assert.equal(await wg.locator("strong").innerText(), "Word");
  await p.setViewportSize({ width: 390, height: 800 });
  await click("Toggle library");
  await click("Manage Second");
  await click("Cancel");
  await click("Collapse library");
  assert(await p.evaluate(() => document.documentElement.scrollWidth <= 390));
  console.log("Markdown import and mobile navigation passed");
  assert.deepEqual(errors, []);
} catch (e) {
  console.log((await p.locator("body").innerText()).slice(0, 800));
  await p.screenshot({ path: "/tmp/mliberror.png" });
  throw e;
} finally {
  await b.close();
  pi("stop");
  rmSync(dir, { recursive: true, force: true });
}
