// Wordgard names its element wordgard-editor-1 and so on when another copy of it is already on the page, as after a
// live update of this plugin: match it by its place, never by that name.
export const paperCSS = `
:host .mount>*,:host wg-scroller{background:transparent;color:inherit;border:none;outline:none;overflow:visible;height:auto;display:block;box-shadow:none}
:host .mount>.wg-focused,:host wg-content:focus{outline:none}
:host wg-content{outline:none;min-height:50vh;display:block;padding:0;white-space:pre-wrap;font-family:var(--mg-type-font);font-size:var(--mg-type-size);line-height:var(--mg-type-lines);font-kerning:normal;font-variant-ligatures:none;text-rendering:optimizeLegibility;color:var(--mg-ink);caret-color:var(--mg-green);overflow-wrap:anywhere}
:host wg-content p{margin:0 0 1em}
:host wg-content :is(h1,h2,h3,h4,h5,h6){font-family:inherit;font-weight:600;color:var(--mg-ink);letter-spacing:-.012em;line-height:1.25;margin:1.7em 0 .5em;text-wrap:balance}:host wg-content h1{font-size:1.9em;letter-spacing:-.02em;margin-bottom:.7em}:host wg-content h2{font-size:1.42em}:host wg-content h3{font-size:1.18em}:host wg-content h4{font-size:1em}:host wg-content h5{font-size:1em;font-style:italic}:host wg-content h6{font-size:.88em;letter-spacing:.02em}
:host wg-content :is(h1,h2,h3,h4,h5,h6)+:is(h1,h2,h3,h4,h5,h6){margin-top:.6em}
:host wg-content>:first-child{margin-top:0}
:host wg-content :is(ol,ul){padding-left:1.4em;margin:0 0 1em;list-style:revert}:host wg-content li{margin:.25em 0}:host wg-content li p{margin:0 0 .25em}:host wg-content li :is(ol,ul){margin:.25em 0}:host wg-content strong{font-weight:700}:host wg-content em{font-style:italic}:host wg-content a{color:var(--mg-green);text-decoration:underline;text-decoration-thickness:1px;text-underline-offset:.16em}:host wg-content pre,:host wg-content code{font:.8em/1.6 ui-monospace,monospace;background:var(--mg-code);border-radius:6px;white-space:pre-wrap;overflow-wrap:anywhere}:host wg-content code{padding:.1em .25em}:host wg-content pre{padding:15px;margin:0 0 1.25em}
:host blockquote{border-left:3px solid var(--mg-edge-strong);padding:0 0 0 1em;margin:0 0 1em;color:var(--mg-quote)}:host blockquote>:last-child{margin-bottom:0}
:host [data-kind]{--mg-accent:var(--mg-note);--mg-wash:var(--mg-note-wash)}:host [data-kind=Voice]{--mg-accent:var(--mg-voice);--mg-wash:var(--mg-voice-wash)}:host [data-kind=Flow]{--mg-accent:var(--mg-flow);--mg-wash:var(--mg-flow-wash)}
:host [data-standing=settled]{--mg-accent:var(--mg-settled);--mg-wash:var(--mg-settled-wash)}
:host [data-thread]{background:var(--mg-wash);box-shadow:inset 0 -1px color-mix(in srgb,var(--mg-accent) 55%,transparent);border-radius:2px;cursor:pointer}:host [data-thread]:hover{box-shadow:inset 0 -2px var(--mg-accent)}
:host {user-select:text;-webkit-user-select:text} :host([data-hidden=true]) [data-thread]{background:none;box-shadow:none;cursor:text}`;
