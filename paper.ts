// Wordgard names its element wordgard-editor-1 and so on when another copy of it is already on the page, as after a
// live update of this plugin: match it by its place, never by that name.
export const paperCSS = `
:host .mount>*,:host wg-scroller{background:transparent;color:inherit;border:none;outline:none;overflow:visible;height:auto;display:block;box-shadow:none}
:host .mount>.wg-focused,:host wg-content:focus{outline:none}
:host wg-content{outline:none;min-height:50vh;display:block;padding:0;white-space:pre-wrap;font:20px/1.72 Georgia,'Times New Roman',serif;letter-spacing:.01em;color:var(--ink);caret-color:var(--green);overflow-wrap:anywhere}
:host wg-content p{margin:0 0 1.12em}:host wg-content :is(h1,h2,h3,h4,h5,h6){font-family:Georgia,serif;font-weight:500;color:var(--ink);letter-spacing:-.035em;line-height:1.17;margin:1.3em 0 .6em;text-wrap:balance}:host wg-content h1{font-size:clamp(37px,4.5vw,52px);margin-bottom:.64em}:host wg-content h2{font-size:32px}:host wg-content h3{font-size:25px}:host wg-content h4{font-size:22px;font-weight:600}:host wg-content h5{font-size:20px;font-weight:600;font-style:italic}:host wg-content h6{font-size:17px;font-weight:600;letter-spacing:.02em}
:host wg-content>:first-child{margin-top:0}
:host wg-content :is(ol,ul){padding-left:1.5em;list-style:revert}:host wg-content li p{margin-bottom:.3em}:host wg-content strong{font-weight:700}:host wg-content em{font-style:italic}:host wg-content a{color:var(--green);text-decoration:underline}:host wg-content pre,:host wg-content code{font:14px/1.6 ui-monospace,monospace;background:#f0efe9;border-radius:6px;white-space:pre-wrap;overflow-wrap:anywhere}:host wg-content pre{padding:15px}
:host blockquote{border-left:2px solid #cdd6cd;padding:0 0 0 14px;margin:1em 0;color:#61665e}
:host [data-kind]{--accent:#946125;--wash:#f9e9bf}:host [data-kind=Voice]{--accent:#34725b;--wash:#daeade}:host [data-kind=Flow]{--accent:#725691;--wash:#ede5f6}
:host [data-standing=settled]{--accent:#2c7a59;--wash:#cdebd8}
:host [data-thread]{background:var(--wash);box-shadow:inset 0 -1px color-mix(in srgb,var(--accent) 55%,transparent);border-radius:2px;cursor:pointer}:host [data-thread]:hover{box-shadow:inset 0 -2px var(--accent)}
:host {user-select:text;-webkit-user-select:text} :host([data-hidden=true]) [data-thread]{background:none;box-shadow:none;cursor:text}
@media(max-width:820px){:host wg-content{font-size:18px}}`;
