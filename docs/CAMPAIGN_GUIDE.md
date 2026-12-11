# Campaign guide

How to bring your own book or video course into My Journey v0.2.0.

A **campaign** is one JSON file in the format `myjourney.campaign.v1`. It describes the structure of your learning material and the tasks that prove you worked through it. You write it by hand. My Journey does not generate campaigns from a book or a playlist.

- [Quick start](#quick-start)
- [File structure](#file-structure)
- [Identifiers](#identifiers)
- [Books and pages](#books-and-pages)
- [Parts, chapters and units](#parts-chapters-and-units)
- [Video lessons](#video-lessons)
- [Tasks](#tasks)
- [XP and ranks](#xp-and-ranks)
- [Validate, import, export](#validate-import-export)
- [Updating a campaign](#updating-a-campaign)
- [Walk-through: a book](#walk-through-a-book)
- [Walk-through: a video course](#walk-through-a-video-course)
- [Troubleshooting](#troubleshooting)

The exact schema is [schemas/campaign.v1.schema.json](../schemas/campaign.v1.schema.json). The app's validator is stricter than the schema in places; this guide describes what the app does.

## Quick start

1. In Journey OS open **Campaign Editor**.
2. Press **Import from file…** and choose [examples/template/campaign.json](../examples/template/campaign.json). It appears in the Library.
3. In the editor, choose it under **Load installed…**.
4. Change the `id`, titles, pages and tasks.
5. Press **Validate**, then **Import**.

Changing the `id` creates a second campaign and leaves `my-campaign` installed (v0.2.0 cannot delete campaigns). To avoid that, copy the template file, edit it in any text editor first, and import your own version only.

## File structure

```jsonc
{
  "schema": "myjourney.campaign.v1",   // required, exactly this
  "id": "my-campaign",                 // required, permanent
  "version": 1,                        // required, 1 or higher
  "title": "My campaign",              // required
  "description": "",                   // optional
  "book": { },                         // required
  "levels": [ ],                       // required
  "parts": [ ],                        // required
  "chapters": [ ],                     // required
  "tasks": [ ],                        // required
  "lessons": [ ],                      // optional
  "playlistAudit": { }                 // optional
}
```

The comments above are for explanation. **A real file must be plain JSON without comments.** Unknown fields are rejected.

Limits: 2 MiB per file, 2000 tasks, 500 lessons, titles up to 300 characters.

`playlistAudit` is an optional note about a playlist you listed by hand: `{ "reported": 20, "listed": 18, "checkedOn": "2026-01-15" }`. If present, `listed` must equal the number of lessons.

## Identifiers

Ids use lowercase letters, digits and hyphens, up to 80 characters.

Your progress is stored against these ids, not against titles or positions:

| Record | Stored against |
|---|---|
| Task completion, XP, attempts, code workspace | campaign `id` + task `id` |
| Chapter marked read | campaign `id` + chapter `id` |
| Lesson watched | campaign `id` + lesson `id` |
| Linked PDF | campaign `id` |

So you can rename, reorder and add things freely. **Changing an id disconnects its earlier progress**, and the new id counts as new work.

## Books and pages

```json
"book": { "title": "Console Basics", "edition": "demo", "pdfPages": 7, "pageOffset": 1 }
```

| Field | Meaning |
|---|---|
| `title` | Shown in the Library and Reader |
| `edition` | Optional |
| `pdfPages` | Total pages in your PDF file (1 to 5000) |
| `pageOffset` | PDF page = printed page + `pageOffset` (-1000 to 1000) |

To find the offset, open your PDF in any viewer, go to the page that is printed as page 1, and note the file's page number. Offset = that number minus 1.

The campaign holds no book content and no file path. Each user links their own PDF in **Library**, **Choose PDF…**. If their edition numbers pages differently, adjust `pageOffset`.

## Parts, chapters and units

```json
"parts": [ { "id": "part-1", "title": "First programs" } ],
"chapters": [
  { "id": "ch-hello", "partId": "part-1", "number": "1", "title": "Input and output",
    "printedStart": 1, "printedEnd": 3, "skill": "Console input and output" }
]
```

| Chapter field | Meaning |
|---|---|
| `id`, `partId`, `title` | Required |
| `number` | Label shown to the user, 1 to 8 characters |
| `printedStart`, `printedEnd` | Printed page range. Ranges must not overlap, and must fit inside the PDF after the offset |
| `endDerived` | Optional `true` if you guessed the end page from the next chapter |
| `skill` | Optional. Names the skill shown in the Skill Tree; chapters may share one |

**A chapter is one learning unit.** It is complete when:

1. you marked it read,
2. its required video lessons are ticked watched, and
3. its required, gradable tasks are done.

The suggested next step is the earliest unfinished one in the order of the `chapters` array.

## Video lessons

```json
"lessons": [
  { "id": "lec-1", "chapterIds": ["unit-computation"], "title": "1. What is Computation?",
    "videoId": "nykOeWgQcHM", "titleVerified": false, "mapping": "verified", "role": "required" }
]
```

| Field | Required | Meaning |
|---|---|---|
| `id`, `title` | yes | |
| `chapterIds` | yes | The chapters the lesson supports. It is listed under the earliest one and shown as review in the others |
| `videoId` | yes | The 11 characters after `v=` in a YouTube watch address. Not a URL |
| `titleVerified` | yes | `true` if you checked the title against the video |
| `mapping` | yes | How sure you are the lesson belongs there: `verified`, `inferred` or `unverified` |
| `role` | no | `required` (default) or `supplementary` |
| `availability` | no | `available` (default) or `deferred` for a video you could not check; deferred lessons are never counted |
| `durationText`, `durationSeconds`, `playlistId`, `playlistPosition`, `rationale` | no | Information only |

A `videoId` or `playlistPosition` may appear only once.

**There is no playlist import.** Add each video as its own entry. To get the ids, open each video and copy the 11 characters after `v=` (or after `youtu.be/`).

Required lessons are part of finishing a chapter. Supplementary lessons never block anything; they are offered when you reach the end of a part. Nobody measures playback: the user ticks **watched** in Video Academy or Quest Log.

Embedding needs the internet and the video owner's permission. When **Watch here** shows an error, **Open in browser** still works.

## Tasks

```json
{ "id": "greet", "chapterId": "ch-hello", "title": "Greet by name", "kind": "challenge",
  "printedPage": 3, "bookXp": 50, "verification": "verified",
  "assessment": { "adapter": "console-io", "params": { } } }
```

| Field | Meaning |
|---|---|
| `id`, `chapterId`, `title` | Required |
| `kind` | `knowledge-check`, `challenge`, `boss`, `core-game` or `expansion` |
| `printedPage` | Page where the task is introduced; must lie inside its chapter |
| `bookXp` | Whole number, or `null` if unknown |
| `required` | Default `true`. Set `false` for bonus tasks |
| `prerequisites` | Task ids to suggest first. This orders suggestions; it does **not** lock the task. No cycles |
| `verification` | `verified`, `inferred` or `unverified` |
| `assessment` | How the task is judged |
| `note` | Optional |

**Only `verification: "verified"` tasks with a supported adapter can be completed.** Use `inferred` or `unverified` to list something you have not checked yet; it is shown but pays nothing. A task with `bookXp: null` cannot be `verified`.

### Verified versus self-assessed completion

| Adapter | Who decides | Notes |
|---|---|---|
| `knowledge` | The app | All answers must be right |
| `setup` | The app | Checks the user's tools |
| `console-io`, `source-check` | The app | C# only; needs the .NET 10 SDK |
| `manual-rubric`, `free-form` | The user | Recorded and labelled as self-assessed |
| `unit-test`, `unmapped` | Nobody | Cannot be completed in v0.2.0 |

Here `verification` describes how sure the *campaign author* is about the task. It is separate from who decides that the user passed.

All adapters accept `params.summary` (the instructions shown to the user).

### Safety rules for `params`

Text anywhere inside `params` may not look like a path or address: no value starting with `\`, `/` or `~`, containing `://`, starting like `C:`, containing a `..` path part or a `%VARIABLE%`. The keys `command`, `cmd`, `script`, `exec`, `shell`, `powershell`, `path`, `file`, `url` and `import` are refused.

### Knowledge checks

```json
"assessment": { "adapter": "knowledge", "params": { "questions": [
  { "id": "q1", "type": "true-false", "prompt": "A while loop checks its condition first.", "answer": true },
  { "id": "q2", "type": "choice", "prompt": "Which one loops?", "options": ["if", "while"], "correct": 1 },
  { "id": "q3", "type": "short", "prompt": "Which keyword leaves a loop?", "accepted": ["break"] }
] } }
```

`correct` is the position in `options`, counting from 0. Answers are plain text in the file, so a determined user can read them.

### Self-assessed tasks

```json
"assessment": { "adapter": "manual-rubric", "params": {
  "summary": "Explain one idea from this chapter to someone.",
  "reflection": { "prompt": "What was hardest to explain?" } } }
```

### Setup check

```json
"assessment": { "adapter": "setup", "params": {
  "checks": ["dotnet-sdk-detected", "console-project-builds-and-runs"] } }
```

The third available check is `code-editor-or-ide-detected` (Visual Studio or VS Code).

### C# console tasks

The user's program is built, then run once per test case with `input` typed into it.

```json
"assessment": { "adapter": "console-io", "params": {
  "summary": "Read a name and print Hello, NAME!",
  "cases": [
    { "name": "A name", "input": "Sam\n", "expected": "Hello, Sam!" },
    { "name": "Another", "input": "Priya\n", "expected": "Hello, Priya!", "hidden": true }
  ],
  "rules": [ { "kind": "invocation-count", "target": "Console.WriteLine", "min": 1, "max": 1 } ],
  "hints": [ "Console.ReadLine() returns the typed line." ]
} }
```

A task needs at least one case or rule, and at most 40 of each.

**Case fields:** `name`, `input`, `expected` (required), `matcher`, `tolerance` (for numbers), `hidden`, `forbidden` (words that must not appear).

| `matcher` | Passes when |
|---|---|
| `normalized-whitespace` (default) | Same text, ignoring differences in spacing |
| `exact` | Same lines, ignoring trailing spaces and blank lines |
| `case-insensitive` | As the default, ignoring letter case |
| `ordered-contains` | Each text in `expected` (text or list) appears, in order |
| `contains-all` | Each text in `expected` appears, in any order |
| `regex` | The output matches the pattern |
| `numeric` | The numbers printed equal the expected numbers, in order |
| `numeric-last` | The last number printed equals the expected one |
| `numeric-contains` | Every expected number appears somewhere |

**Rules** check output or source code:

| `kind` | Fields |
|---|---|
| `stdout-nonempty`, `no-stderr`, `recursive-method` | none |
| `stdout-contains`, `stdout-differs-from` | `value` |
| `stdout-lines` | `min` |
| `exit-code` | `equals` |
| `invocation-count` | `target`, `min`, `max` |
| `comment-count` | `min`, `style` (`line`, `block` or `any`) |
| `identifier-present`, `identifier-absent` | `name` or `names` |
| `identifier-count` | `name`, `min` |
| `assignment-count` | `min` |
| `token-sequence` | `seq` or `alts`, `show`, `absent` |

`source-check` takes the same parameters; use it when the rules matter more than the output.

Optional flags: `interactive` (the program clears the screen or waits for keys), `noRun` (build and check the source only), `endless` (a program that loops until input runs out).

### Hints and reference notes

`params.hints` is a list. The first hint is available at once; each further one needs one more attempt. `params.reference` is a note shown only after three failed attempts and a spoiler confirmation. For `boss` tasks, three failed attempts also offer an assisted mode.

## XP and ranks

- `bookXp` is paid once, the first time a task is completed. Global XP rises by the same amount and the user gets one coin per 5 XP.
- `levels` defines the book's own ranks:

```json
"levels": [ { "rank": 1, "cumulativeXp": 0 }, { "rank": 2, "cumulativeXp": 75 } ]
```

Ranks must be consecutive from 1, rank 1 must be at 0, and `cumulativeXp` must increase.

Reading, videos and study time earn no XP.

A completion certificate appears when every required task of a campaign is verified and done.

## Validate, import, export

In **Campaign Editor**:

| Button | Does |
|---|---|
| **New from template** | Puts a skeleton in the editor |
| **Validate** | Checks the text and reports the first problem, or a summary such as "Valid: 3 chapters, 3 tasks, 200 book XP printed, 0 not yet verified." |
| **Import** | Installs or updates the campaign |
| **Import from file…** | Imports a `.json` file |
| **Load installed…** | Opens an installed campaign for editing |
| **Export to file…** | Writes an installed campaign to a file you can share |

When several campaigns are installed, switch between them with the **Campaign** list in the Library.

**Sharing:** share the JSON file, never the book. Write task descriptions in your own words; do not copy exercises, solutions or text from a copyrighted book into a campaign you distribute.

## Updating a campaign

1. Keep the campaign `id` and all existing task, chapter and lesson ids.
2. Increase `version`.
3. Import it.

Completed tasks stay completed and are not paid again, reading and watched marks remain, and the PDF link is kept. The highest version wins: importing an older version later does not replace the newer one.

Removing a task hides it; XP already earned stays.

## Walk-through: a book

This uses [examples/book-based/campaign.json](../examples/book-based/campaign.json) and `demo-console-basics.pdf` from the demo ZIP (or build the PDF with `examples/make_demo_pdfs.py`). It needs the .NET 10 SDK.

1. **Campaign Editor**, **Import from file…**, choose `book-based/campaign.json`.
2. **Library**: select *Demo: C# Console Basics* in the **Campaign** list, press **Choose PDF…**, pick `demo-console-basics.pdf`.
3. Open the **Reader**. Printed page 1 is PDF page 2 because `pageOffset` is 1. Read chapter 1 and press **Mark chapter read**.
4. In **Code Studio** open *Check your setup* and run the check (+25 XP).
5. Open *Greet by name*, write the program, press **Run** to try it and **Check my work** to be graded (+50 XP).

To build your own from it: replace `book` with your book's title, page count and offset; replace `chapters` with its table of contents; write one or two tasks per chapter in your own words. Start small and add chapters in later versions.

## Walk-through: a video course

Video-only campaigns work, with one workaround: the format **requires** a `book` and a page range for every chapter even when there is no book. Use placeholders:

```json
"book": { "title": "No book: video course", "pdfPages": 10, "pageOffset": 0 },
"chapters": [
  { "id": "unit-computation", "partId": "part-1", "number": "1", "title": "What is computation",
    "printedStart": 1, "printedEnd": 1 },
  { "id": "unit-branching", "partId": "part-1", "number": "2", "title": "Branching and iteration",
    "printedStart": 2, "printedEnd": 2 }
]
```

- Give each chapter its own page number (1, 2, 3…) and set `pdfPages` at least as high as the last one.
- Set each task's `printedPage` to its chapter's placeholder page.
- Link no PDF.
- The app still asks you to **Mark read** each unit before it counts as complete, and the quest bar and Reader still speak of reading. Treat "read" as "I have gone through my notes".

Then:

1. **Campaign Editor**, **Import from file…**, choose [examples/video-based/campaign.json](../examples/video-based/campaign.json).
2. Open **Video Academy**. Press **Watch here**, then tick **watched**.
3. Press **Mark read** for the unit.
4. Complete its task in **Code Studio**.

The example links to MIT OpenCourseWare lectures on YouTube and stores only their ids.

## Troubleshooting

| Message or symptom | Cause and fix |
|---|---|
| `invalid JSON or unknown field: unknown field ...` | A typo in a field name, a comment, or a trailing comma |
| `id must be lowercase letters, digits and hyphens` | Fix the id |
| `task X page 40 is outside chapter ch-1 (1-10)` | Move `printedPage` inside the chapter, or widen the chapter |
| `chapters ch-1 and ch-2 overlap` | Page ranges may not share pages |
| `chapter ch-1 falls outside the book's page range` | `printedEnd + pageOffset` is larger than `pdfPages` |
| `task X has unknown XP and cannot be marked verified` | Give `bookXp` a number or change `verification` |
| `lesson l1 has a malformed video id` | Use the 11-character id, not the URL |
| `...: paths, URLs and environment references are not allowed` | Reword the text in `params`; a value may not begin with `/`, so a reference note cannot start with `//` |
| A task is listed but cannot be completed | It is not `verified`, its adapter is `unmapped` or `unit-test`, or a knowledge check has no questions |
| The Reader opens the wrong page | Adjust `pageOffset` and import with a higher `version` |
| Changes do not appear after import | The installed version is higher than the one you imported; raise `version` |
| My progress vanished after an edit | An id changed. Restore the old ids and import with a higher `version` |
| C# checks fail with "The .NET SDK was not found" | Install the .NET 10 SDK, then check again |
