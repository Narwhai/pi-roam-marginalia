// Measures every piece of visible text against what is behind it, in light and in dark.
import assert from "node:assert/strict";
const audit = () => {
  const canvas = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  const rgba = (css) => {
    canvas.clearRect(0, 0, 1, 1);
    canvas.fillStyle = "#000";
    canvas.fillStyle = css;
    canvas.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = canvas.getImageData(0, 0, 1, 1).data;
    return [r, g, b, a / 255];
  };
  const over = (top, under) =>
    top
      .slice(0, 3)
      .map((c, i) => c * top[3] + under[i] * (1 - top[3]))
      .concat(1);
  const light = ([r, g, b]) =>
    [r, g, b]
      .map((c) => ((c /= 255) <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
      .reduce((n, c, i) => n + c * [0.2126, 0.7152, 0.0722][i], 0);
  const up = (e) => e.parentElement ?? e.getRootNode().host;
  const all = [];
  const walk = (root) => {
    for (const e of root.querySelectorAll("*")) {
      all.push(e);
      if (e.shadowRoot) walk(e.shadowRoot);
    }
  };
  const modal = [...document.querySelectorAll("dialog[open]")].at(-1);
  walk(modal ?? document.querySelector("[data-closed]"));
  const bad = [];
  let count = 0;
  for (const e of all) {
    const text = [...e.childNodes]
      .filter((n) => n.nodeType === 3 && n.data.trim())
      .map((n) => n.data.trim())
      .join(" ");
    const box = e.getBoundingClientRect();
    if (!text || box.width < 2 || box.height < 2 || box.bottom < 0 || box.top > innerHeight) continue;
    const style = getComputedStyle(e);
    if (style.visibility !== "visible") continue;
    let disabled = false,
      opacity = 1;
    const layers = [];
    for (let at = e; at; at = up(at)) {
      const c = getComputedStyle(at);
      opacity *= Number(c.opacity);
      if (at.disabled || at.inert) disabled = true;
      layers.push(rgba(c.backgroundColor));
      if (layers.at(-1)[3] === 1) break;
    }
    if (disabled || opacity < 0.99) continue;
    const back = layers.reverse().reduce((under, layer) => over(layer, under), [255, 255, 255, 1]);
    const front = over(rgba(style.color), back);
    const [a, b] = [light(front), light(back)].sort((x, y) => y - x);
    const ratio = (a + 0.05) / (b + 0.05);
    const large = parseFloat(style.fontSize) >= 24;
    count++;
    if (ratio < (large ? 3 : 4.5))
      bad.push(
        `${ratio.toFixed(2)} ${style.color} on ${back.slice(0, 3).map(Math.round)} "${text.slice(0, 40)}"`,
      );
  }
  return { bad: [...new Set(bad)], count };
};
/** Fails with every text that is too faint; `shot` keeps a picture of each mode. */
export async function readable(p, what, shot) {
  for (const colorScheme of ["light", "dark"]) {
    await p.emulateMedia({ colorScheme });
    await p.waitForTimeout(260);
    const { bad, count } = await p.evaluate(audit);
    if (shot) await p.screenshot({ path: `${shot}-${colorScheme}.png` });
    assert(count > 0, `${what}: nothing to read`);
    assert.deepEqual(bad, [], `${what}, ${colorScheme}`);
  }
  await p.emulateMedia({ colorScheme: "light" });
}
