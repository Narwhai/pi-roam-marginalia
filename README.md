# Marginalia

A personal writing library for Pi Roam. Open **Switch app → Marginalia** (`roman.marginalia.app`). The registered library lives in Global and requires Editor or above. Only signed-in people can use its methods. The authenticated person's ID partitions the table on Pi; it is not supplied by the page. Manuscripts are rows in this personal library, not shared workspace documents. Nothing runs automatically while you write. The model never has a manuscript write operation.

## On-demand editorial review

**Review** opens a dialog; nothing is sent to a model until **Start review**. Select some text first for a targeted review, or choose the entire manuscript. Pick the focus areas, optionally describe your intention or ask a question, and expand **Preview text to send** to check the scope. The first release reviews up to 24,000 characters / 400 passages per request. The English sentence splitter uses original Wordgard positions. The writing brief is included. Frontmatter, link destinations, private notes aren't. Code blocks, literal/unsupported blocks and paragraphs containing inline code are skipped. Visible prose and your question may still contain private information.

- For Pi owners only: uses the local `~/.local/bin/pi` CLI on the Pi server and its sign-ins, **not** a Pi Roam chat session. Check readiness with `pi auth check --provider <provider> --model <model>`. The adapter starts in an empty temporary directory, with no tools, MCP, context files, extensions, skills or saved session. `--offline` disables startup network checks; the actual requests go to the chosen model's provider, subject to account usage limits and provider policies.
- The model gets the title, focus, question, brief and the manuscript as blocks in order: headings, paragraphs, list items and quotes with their numbered sentences. The title is the frontmatter's `title`, else the file's or manuscript's name; nothing else of the frontmatter is sent. Code, embeds, tables, callouts and paragraphs with inline code are left out, and only their kind is named in their place. A review of a selection is told it sees only part. If there are proposed comments, a second fresh request lists any wording they supply for the manuscript; a comment is withheld unless that wording is already the writer's. The server checks format and passage IDs and drops unapproved output. This reduces risk but model judgments may be wrong. The reviewer can explain mechanical corrections, not write or choose expressions for you. There is no auto-apply. Technical feedback isn't external fact-checking.
- Up to six approved notes appear in the margin. They save with the manuscript, never in exported Markdown. Editing, changing manuscripts or **Stop review** discards pending feedback. Cancellation cannot retract text already sent. Changes from another tab are protected by revision checks. There is no background re-review.

## Model and usage

**Model & usage** in the sidebar, and the Review dialog, offer every model the local Pi CLI is signed in for, searchable by model or provider. The choice is kept per person and applies to reviews, questions and checks alike, so text goes to one provider only. The page sends the model it showed with each request. `openai-codex/gpt-6-luna` is the default and the one the rules were tuned on; other models may judge differently or be withheld more often.

Each review, question and check records its model, calls, tokens and the CLI's estimated price at list price, never its text. Failed and stopped ones count too; a stopped call reports no usage. Subscriptions such as Codex or Copilot are not billed per call, so there the price only shows relative use. Counting started with v0.6.

## Text and focus

**Aa** sets the font, text size, line width and line spacing for all manuscripts on this device. **Colours** follow Pi, or stay light or dark. The four fonts come with the plugin (`fonts/`, open licences beside them) and are served by Pi, so they look the same everywhere. A width is a number of characters: about 56, 66 or 80 in any font.

**Focus** (Ctrl/Cmd+Shift+F) leaves only the page. It fades all but the current paragraph and keeps the line being written at one height; each can be turned off. Escape leaves.

**What is typed is what is kept.** Marginalia never turns straight quotes into curly ones, hyphens into dashes, or any typed characters into others, and must never offer to. This is a rule of the project, not a missing feature: `look-pi-test.mjs` holds it to that. Letters are drawn without ligatures too.

## Folders and files

**＋ Open folder** picks a folder on this device, such as an Obsidian vault or a blog's content, and lists its Markdown files in the sidebar. Hidden folders, `node_modules` and links are left out. For Pi owners only; Marginalia reads and writes only inside folders that are open, and closing one deletes nothing.

- **A file changes only on Save to file or Ctrl/Cmd+S.** Opening a file makes a draft of it on Pi, where typing, notes and reviews are saved as for any manuscript. ● marks a draft with edits the file doesn't have. **Changes** shows exactly what a save would write.
- A save replaces the file in one step, keeps its permissions, and only goes ahead while the file still says what the draft was made from. Unedited blocks keep their exact Markdown, edited ones usually change only in their words. If the result would read back differently, it is shown first. The file as opened, every save, and any text replaced on a conflict are kept in History.
- **Changes from other programs** are noticed when the page gets focus and every few seconds. A draft without edits of its own takes them over, notes included. Otherwise nothing is touched and you choose: compare, use the file's text (your draft goes to History), or replace the file (its text goes to History). There is no merging.
- A file **renamed or moved** within the folder keeps its draft and notes. A deleted one can be saved again or kept only in the library.
- **Save as file…** makes a new file of a library manuscript, never over one that is there.
- UTF-8 files up to 300 KB. Files with mixed line endings, hard links or a read-only mode are not written. Extended attributes and ACLs are not kept.

## Writing brief

**Brief** holds up to four short answers per manuscript: audience, purpose, what must survive editing, and what is deliberate about the voice. It is saved with the manuscript, included in every review and conversation, and never exported.

## What the editor reads

A review of the entire manuscript reads all of it. Questions, revision checks and reviews of a selection send their passage plus **the whole piece as background**, marked as such: the editor may use it to understand, and comments only on the passage. Above 24,000 characters it gets what surrounds the passages within their section, and every heading. The check that follows gets the same, to tell what the piece says from what the editor made up. Turn it off per manuscript under **Brief**, or in the Review dialog for a selection; then only the section heading and up to about 1,500 characters either side are sent. No request remembers another: everything the editor knows is sent each time.

## Conversations

Open any note, the editor's or your own. It has two branches: **Conversation** with the editor, and **Private notes** to yourself.

- **Ask editor** saves the question, then sends the note, its current passage (and the original if it changed), the whole piece as background, the brief and the thread's sent messages. The server builds this from the saved manuscript. Very long threads send only the latest messages, about 12,000 characters. A second call lists any wording the answer supplies for the manuscript; the server withholds the answer unless every listed phrase is already in the writer's own text. Like any model check, it can miss things.
- **Private notes** are listed apart from the conversation and never sent. Every reply written before v0.4 is private.
- You can keep writing while the editor answers. An answer about wording that has since changed is marked. **Stop**, an error, a withheld answer or a restart leaves the question in place with **Try again**; nothing is re-sent on its own.
- One review or question runs at a time. Resolve a note to end its conversation; reopen it to continue.
- Reviews read these threads, so the editor doesn't raise a settled point again.

## Revising

- **Check again**, on an open note whose passage you left alone, asks whether something elsewhere in the piece answers it now.
- **Check my revision** appears in a note once its passage differs from the wording the editor last spoke about. The editor compares the two and answers in the thread with a verdict: *Settled*, *Better*, *Still open* or *New problem*. It never resolves a note; that stays yours. A settled note and its passage turn green until the passage changes again.
- **Check N revisions**, above the notes, does the same for every changed note at once, up to 20 in one request, and looks for nothing new. It leaves out notes you never asked about. **Resolve N settled** puts away every settled note; they can be reopened together.
- **Review** can follow up on up to 20 open notes at once and compare the whole manuscript with an earlier version. The overview says whether it reads better and whether the intention survived, judged against the brief, and what the earlier version did better. Uncheck every focus to follow up without looking for new issues. A note still open about unchanged words is counted but adds nothing to its thread.
- A review reads the editor's notes and those you have asked about, open and resolved, up to 40 notes and about 24,000 characters. Notes you never asked about and private notes are not sent. The dialog lists everything that is.
- Finding issues and judging the revision are separate requests, each followed by a check: usually up to four calls. If either cannot be read, nothing is added.

## History

- Each finished review stores the text and brief it read, with what it said. **Save this version** stores one without a review. An imported file is the first version. They are kept in two tables on Pi, per person and manuscript, and are never changed or deleted by the app, nor exported.
- History shows the words changed since any version. **Open as a new manuscript** copies a version, without notes, and leaves the current one alone.


## Library

- Create a manuscript, or import a UTF-8 `.md` file up to 300 KB. Type an optional collection name to group manuscripts. Use the title or the ••• menu to rename, change collection or archive. Find archived drafts under Archive and restore them there. The star toggles a favourite; search matches titles and collections.
- A sidebar button collapses the library and the top bar brings it back. On phones the library opens over the editor. The last manuscript and collapse preference are kept on this device.
- Select text, press **＋ Note**, then click a highlight to reply. The original quote stays in the thread if you change the passage. Resolve and reopen from the Resolved tab. **Hide notes** hides annotations while writing. Deleting the entire passage can detach a thread. Moves and undo after deletion do not guarantee reattachment.
- Changes to the manuscript and notes autosave to Pi, or press Ctrl/Cmd+S. Wait for **Saved to Pi** before closing. A local page slot holds pending edits for recovery. Concurrent changes aren't merged: a stale save is rejected. Save your version as a new manuscript or reload Pi’s copy. The storage limit is 2,097,152 characters per serialized draft including the original Markdown, rich text and notes.
- **Export .md** previews changes against the imported source; **Download copy** downloads just the manuscript. Imports are copies; open a folder to work on files directly. Markdown downloads do not back up the threads.

## Standalone preview

`dist/index.html` remains a separate single-draft development preview with a sample essay and simulated notes. It uses browser local storage only. There is no automated migration: export Markdown and import it in Pi to copy your text. The preview and Pi do not share data.

## Editing

Use the block picker for paragraphs, headings 1–6 and code blocks. Ctrl+Alt+1 through 6 applies headings, Ctrl+Alt+0 restores paragraph text and Ctrl+Alt+7 applies a code block. Ctrl+Shift+7, 8 and 9 toggle numbered lists, bullets and block quotes, respectively. On macOS use Command for Ctrl and Option for Alt. The keyboard button lists the shortcuts. At the start of a paragraph Wordgard also supports Markdown prefixes followed by a space, such as `##`, `-`, `1.` and `>`.

## Markdown experiment

`markdown.ts` parses Markdown and GFM. Standard prose, headings, basic marks, simple links, quotes and lists become rich text. Frontmatter is retained outside the editor. Unsupported blocks such as fenced code, tables, task lists, raw HTML, Obsidian callouts and paragraphs with wikilinks are handled as literal text rather than rendered or evaluated. Opening a file does not load referenced images. This is not an Obsidian renderer.

An unmodified document returns the original source. On edits the exporter reuses unchanged blocks. For qualifying prose edits it patches unique text leaves and reparses to verify the result; otherwise the modified block is serialized. Formatting, escaping, spacing and breaks can change, particularly after structural edits, repeated blocks, nested marks or list changes. Re-import checks flag some structural changes but are not proof of losslessness. Inspect the preview before using an export. Notes and highlighting are separate from the manuscript.

## Development

`npm ci --ignore-scripts` then `npm run build` bundles a standalone HTML file. Serve only `dist/` on loopback, e.g. `python3 -m http.server 4178 --bind 127.0.0.1 --directory dist`. `npm test` runs standalone tests with Playwright Chromium installed. `npm run test:pi` uses the Pi CLI to install in a temporary separate Pi, test typing and persistence, then stop and remove that temporary Pi. `npm run check` requires the Pi Roam SDK (here a local link under `node_modules/@earendil-works/pi-roam` to the running release). The plugin checker may warn that the SDK is not a dev dependency. The App ID is `roman.marginalia.app`.

`npm run test:look` runs fonts, text settings, focus mode and exact typing. `npm run test:files` runs folders and saving against temporary files in a disposable Pi whose home is a temporary folder. `npm run test:reviews` runs the disposable end-to-end review suite with a fake CLI. `node review-pi-test.mjs --live-synthetic` explicitly opts into real model use on a synthetic fixture (up to two calls; run only with permission).

`node --experimental-strip-types talk-live.mjs --live-synthetic [case…]` checks the conversation policy against the real model (`MODEL=provider/id` tries another) on synthetic threads (two calls per case; run only with permission). `revision-live.mjs` does the same for judging revisions.

Colours live in `theme.module.css`, each with a light and a dark value, under names starting with `--mg-`. `contrast.mjs` measures all visible text in both modes during the browser tests; text below 4.5:1 fails them.
