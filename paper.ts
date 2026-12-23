// Wordgard names its element wordgard-editor-1 and so on when another copy of it is already on the page, as after a
// live update of this plugin: match it by its place, never by that name.
export const paperCSS = `
:host .mount>*,:host wg-scroller{background:transparent;color:inherit;border:none;outline:none;overflow:visible;height:auto;display:block;box-shadow:none}
:host .mount>.wg-focused,:host wg-content:focus{outline:none}
:host wg-content{outline:none;min-height:50vh;display:block;padding:0;white-space:pre-wrap;font-family:var(--type-font);font-size:var(--type-size);line-height:var(--type-lines);font-kerning:normal;font-variant-ligatures:none;text-rendering:optimizeLegibility;color:var(--ink);caret-color:var(--green);overflow-wrap:anywhere}
:host wg-content p{margin:0 0 1em}
:host wg-content :is(h1,h2,h3,h4,h5,h6){font-family:inherit;font-weight:600;color:var(--ink);letter-spacing:-.012em;line-height:1.25;margin:1.7em 0 .5em;text-wrap:balance}:host wg-content h1{font-size:1.9em;letter-spacing:-.02em;margin-bottom:.7em}:host wg-content h2{font-size:1.42em}:host wg-content h3{font-size:1.18em}:host wg-content h4{font-size:1em}:host wg-content h5{font-size:1em;font-style:italic}:host wg-content h6{font-size:.88em;letter-spacing:.02em}
:host wg-content :is(h1,h2,h3,h4,h5,h6)+:is(h1,h2,h3,h4,h5,h6){margin-top:.6em}
:host wg-content>:first-child{margin-top:0}
:host wg-content :is(ol,ul){padding-left:1.4em;margin:0 0 1em;list-style:revert}:host wg-content li{margin:.25em 0}:host wg-content li p{margin:0 0 .25em}:host wg-content li :is(ol,ul){margin:.25em 0}:host wg-content strong{font-weight:700}:host wg-content em{font-style:italic}:host wg-content a{color:var(--green);text-decoration:underline;text-decoration-thickness:1px;text-underline-offset:.16em}:host wg-content pre,:host wg-content code{font:.8em/1.6 ui-monospace,monospace;background:#f0efe9;border-radius:6px;white-space:pre-wrap;overflow-wrap:anywhere}:host wg-content code{padding:.1em .25em}:host wg-content pre{padding:15px;margin:0 0 1.25em}
:host blockquote{border-left:3px solid #cdd6cd;padding:0 0 0 1em;margin:0 0 1em;color:#565c55}:host blockquote>:last-child{margin-bottom:0}
:host [data-kind]{--accent:#946125;--wash:#f9e9bf}:host [data-kind=Voice]{--accent:#34725b;--wash:#daeade}:host [data-kind=Flow]{--accent:#725691;--wash:#ede5f6}
:host [data-standing=settled]{--accent:#2c7a59;--wash:#cdebd8}
:host [data-thread]{background:var(--wash);box-shadow:inset 0 -1px color-mix(in srgb,var(--accent) 55%,transparent);border-radius:2px;cursor:pointer}:host [data-thread]:hover{box-shadow:inset 0 -2px var(--accent)}
:host {user-select:text;-webkit-user-select:text} :host([data-hidden=true]) [data-thread]{background:none;box-shadow:none;cursor:text}`;
