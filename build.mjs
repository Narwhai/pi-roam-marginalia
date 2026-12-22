import { build } from "esbuild";
import { mkdirSync, writeFileSync } from "node:fs";
const result = await build({
  entryPoints: ["preview.tsx"],
  outdir: "dist",
  bundle: true,
  minify: true,
  write: false,
  loader: { ".module.css": "local-css" },
  define: { "process.env.NODE_ENV": '"production"' },
});
const get = (ext) => result.outputFiles.find((f) => f.path.endsWith(ext)).text;
mkdirSync("dist", { recursive: true });
writeFileSync(
  "dist/index.html",
  `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Marginalia · Wordgard prototype</title><style>body{margin:0}#app{height:100dvh}${get(".css")}</style><div id="app"></div><script>${get(".js").replace(/<\/script/gi, "<\\/script")}</script></html>`,
);
