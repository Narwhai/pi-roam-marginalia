// A live plugin update leaves an older Wordgard on the page, so the next one names its element differently.
import assert from "node:assert/strict";
import { chromium } from "playwright";
const b = await chromium.launch();
try {
  const p = await b.newPage();
  await p.addInitScript(() => customElements.define("wordgard-editor", class extends HTMLElement {}));
  await p.goto("file://" + process.cwd() + "/dist/index.html");
  const editor = p.locator("wordgard-editor-1");
  await p.locator("wg-content").click();
  const { borderTopWidth, outlineStyle, padding } = await editor.evaluate((el) => {
    const { borderTopWidth, outlineStyle, padding } = getComputedStyle(el);
    return { borderTopWidth, outlineStyle, padding };
  });
  assert.deepEqual(
    { borderTopWidth, outlineStyle, padding },
    { borderTopWidth: "0px", outlineStyle: "none", padding: "0px" },
  );
  console.log("No frame after a live update OK");
} finally {
  await b.close();
}
