# My Journey

A personal learning RPG for Windows. You study from your own books and video lessons inside a small engineering studio, and the work you actually finish earns XP, achievements and a better-equipped room.

**Status:** v0.2.0, early access. Windows x64 only. Private distribution for invited testers.

![The studio room at the start](docs/screenshots/room-early.webp)

## About

Self-study from a book or a playlist is easy to abandon: nothing shows what you have done, what comes next, or whether you can really do it. My Journey turns a book or course into a **campaign** with chapters, lessons and tasks, and keeps an honest record of your progress through it.

The room is your personal engineering workspace. Its computer opens **Journey OS**, a desktop with the reader, the code studio, notes, a timer and reports. Progress comes only from completed tasks: reading, watching and study time are tracked but earn no XP.

You bring the content. A campaign is a JSON file you write (or adapt from an example), and the PDF it refers to stays on your own computer. My Journey ships no books and no course material beyond small original demos.

## Screenshots

All screenshots use the demo campaigns in [examples/](examples/).

| | |
|---|---|
| ![Journey OS desktop](docs/screenshots/journey-os.webp) Journey OS with *The Last Light* wallpaper | ![Reader](docs/screenshots/reader.webp) Reader |
| ![Video Academy](docs/screenshots/video-academy.webp) Video Academy | ![Code Studio](docs/screenshots/code-studio.webp) Code Studio |
| ![Reward card](docs/screenshots/reward.webp) Reward after a passed check | ![Preview of the Advanced room](docs/screenshots/room-advanced-preview.webp) **Preview only:** the Advanced room stage is locked in v0.2.0 and cannot be reached yet |

## Features

Working in v0.2.0:

- An isometric studio room with day and night lighting, rain, music and ambience. It changes at 200 global XP.
- Journey OS with: Continue, Reader, Code Studio, Quest Log, Video Academy, Library, Roadmap, Skill Tree (a list), Achievements, Mentor, Calendar, Notes, Study Timer, Research browser, Terminal, My Story, Reports, Campaign Editor, Profile, Shop and Settings.
- Importable campaigns: parts, chapters, tasks, video lessons, ranks and XP.
- A PDF reader with bookmarks and per-page notes.
- Task types: knowledge checks (true/false, multiple choice, short answer), self-assessed exercises, and automatically graded **C#** console tasks.
- XP, ranks, coins, achievements, trophies and a not-accredited completion certificate.
- Local save export and import.

Present but limited:

- **Shop:** purchases are paused in v0.2.0. Coins are still counted.
- **Design Previews:** an app of labelled samples that shows future directions. Nothing in it works as a feature.
- **Mentor:** fixed rules written into the app. It is not an AI and cannot read your code or notes.
- **Roadmap:** ships with the author's 24-week C# plan. You can export it and import your own.

Specific to C#: automatic code grading, the setup check, the code studio's build and run, the built-in roadmap and the suggested research links. Books, videos, knowledge checks, self-assessed tasks, notes and the timer work for any subject.

## Download and install

1. Open the [Releases page](https://github.com/omarmeneam/my-journey/releases).
2. Under **v0.2.0**, download `My.Journey_0.2.0_x64-setup.exe` (about 15 MB). The optional `my-journey-demo.zip` holds the example campaigns and their two demo PDFs.
3. Verify the download (below), then run the installer. It installs for your user account only and does not need administrator rights.
4. Start **My Journey** from the Start menu.

### Requirements

| To | You need |
|---|---|
| Launch the app | Windows 11 x64 (the tested system; Windows 10 x64 is untested) and the Microsoft Edge WebView2 Runtime. Windows 11 includes it. If it is missing, the installer downloads it from Microsoft, which needs internet. |
| Run and grade C# tasks | The [.NET 10 SDK](https://dotnet.microsoft.com/download/dotnet/10.0) |
| See code history in Code Studio | [Git for Windows](https://git-scm.com/download/win) (optional) |
| Use "Open in VS Code" | Visual Studio Code (optional) |
| Watch video lessons | An internet connection |

You do **not** need Node.js or Rust to use the app.

### The installer is not signed

Windows SmartScreen may warn that the publisher is unknown. Check the checksum first. If it matches and you trust the person who invited you, you can choose **More info**, then **Run anyway**. Do not turn off SmartScreen, your antivirus or Smart App Control to install it. If your computer's policy blocks it, leave it blocked and tell us in an issue.

### Verify the checksum

In PowerShell, in your download folder:

```powershell
Get-FileHash .\My.Journey_0.2.0_x64-setup.exe -Algorithm SHA256
```

The result must be (letter case does not matter):

```
107e546bd1245b73975c6738d201acbba3d0e345f092688d5d3fa96bdb7800b4
```

## Getting started

On first launch a short story plays (press **Skip** if you like; it was written for the author). You then stand in the studio at rank 1 with 0 XP.

| Control | Action |
|---|---|
| WASD or arrow keys, or click the floor | Move |
| Q | Select the next object |
| E, Enter, Space, or click | Use the selected object |
| F11 | Fullscreen |
| Ctrl+Q | Quit |

Press **Q** until the PC is selected, then **E**, to open Journey OS. Inside it, Ctrl+Tab and Alt+arrows manage windows, and Esc on an empty desktop returns you to the room. In the room, the whiteboard opens the Roadmap, the clock the Study Timer, the trophy wall Achievements, and the Mentor perch the Mentor.

To try the app with the demo ZIP:

1. Open **Campaign Editor**, press **Import from file…** and pick `demo/campaign.json`.
2. Open **Library**, press **Choose PDF…** and pick `demo-learning-skills.pdf`.
3. Press **Continue** and follow the current step.

A study session follows one loop: **Read → Watch → Practise → Verify → Reward.** Read the chapter in the Reader and mark it read. Watch its required lessons, if it has any, and tick them. Do its tasks in Code Studio. The app checks them (or records your self-assessment) and pays the XP once.

## Create your own campaign

A campaign describes one book or course: its chapters, lessons, tasks and XP. In **Campaign Editor**:

1. Press **Import from file…** with [examples/template/campaign.json](examples/template/campaign.json), or press **Load installed…** to start from one you have.
2. Edit the text. Give your campaign its own `id`.
3. Press **Validate** and fix what it reports.
4. Press **Import**.

To update a campaign later, keep its `id`, raise `version`, and import again.

**Keep ids stable.** Progress is stored against the campaign `id` plus task `id`, chapter `id` and lesson `id`. Renaming a title is safe. Changing an id makes the app treat the item as new, and its earlier progress no longer shows. There is no button to delete a campaign in v0.2.0, so settle your campaign `id` before you rely on it.

The editor's **New from template** button produces a skeleton whose task is marked unverified, so it cannot be completed until you set `verification` and an assessment adapter. The file template above is ready to complete.

Full reference and walk-throughs: [docs/CAMPAIGN_GUIDE.md](docs/CAMPAIGN_GUIDE.md).

## Books and PDFs

Use a PDF you obtained legally. My Journey does not distribute books.

- **Link it:** Library, **Choose PDF…**. The app records where the file is and never copies it. If you move the file, press **Re-link PDF…**.
- **Chapters:** each has `printedStart` and `printedEnd`, the page numbers printed in the book.
- **Page numbers:** `book.pageOffset` is the difference between the two numberings: PDF page = printed page + `pageOffset`. If printed page 1 is the 13th page of the file, the offset is 12. `book.pdfPages` is the file's total page count.
- **Reading units:** one chapter is one unit.
- **Record reading:** press **Mark chapter read** on the quest bar in the Reader, or **Mark read** in Quest Log or Video Academy. It is your own statement; the app does not measure reading.

## Video lessons

Lessons are entries in the campaign's `lessons` list, each with an 11-character YouTube `videoId` and the chapters it belongs to.

- **Playlists are not imported.** You add one entry per video by hand; a full playlist or video URL is not accepted.
- `role` is `required` (default) or `supplementary`. Required lessons count toward finishing the chapter. Supplementary ones are optional and are offered at the end of a part.
- A lesson listed for several chapters belongs to the first and appears as review in the others.
- **Watch here** plays the lesson in a small separate window using YouTube's privacy-enhanced player. If it shows an error, use **Open in browser**.
- The app cannot see playback. Tick **watched** yourself. Video progress is the number of ticked lessons out of the total.

## Progression and tracking

| Item | How it works |
|---|---|
| Book XP | The `bookXp` of each completed task. Paid once; retaking pays nothing. |
| Global XP | Mirrors book XP one to one. |
| Global rank | 1 + the square root of (global XP ÷ 50), rounded down. |
| Book rank | Taken from the campaign's `levels` table. |
| Coins | One per 5 XP. |
| Achievements | Unlocked by real completions, for example first program, a boss task, or 500 XP. |
| Room stages | Early at the start, Established at 200 global XP. **Advanced cannot be unlocked in v0.2.0.** |
| Reading | Marked by you, per chapter. No XP. |
| Videos | Ticked by you. Required and supplementary are counted separately. No XP. |
| Tasks | Knowledge checks need every answer right. C# tasks are built and run against the campaign's test cases and rules. Self-assessed tasks are completed by your own declaration and are labelled as such. |
| Notes, timer, reports | Notes and snippets, a study timer with manual entries, and 7 to 90 day reports you can save as Markdown or CSV. Study time earns no XP. |

A chapter is complete when it is marked read, its required videos are ticked and its gradable tasks are done. **Only tasks marked `verification: "verified"` with a supported adapter can be completed.**

## Data, privacy and backups

My Journey has no accounts, telemetry or cloud service. It goes online only for the things you ask for (video lessons, the research browser, anything you type into the terminal) and for the WebView2 runtime download during installation.

| What | Where on your computer |
|---|---|
| Profile and progress (database) | `%APPDATA%\app.myjourney.desktop\` |
| Automatic backups before a database upgrade | `%APPDATA%\app.myjourney.desktop\backups\` |
| Code workspaces, exports, caches | `C:\Journey\My Journey Data\` (a fixed folder in v0.2.0, created by the app) |
| Your PDFs | Wherever you keep them |

- **Back up:** Settings, Saves, **Export a save…**. The file holds progress, settings, notes and your own source files. It holds no book and no PDF.
- **Restore:** **Import a save…**. It replaces the current progress after saving a copy of it. On another computer, link your PDFs again.

Save files contain your notes and code. Treat them as private.

## Security

Code you write in Code Studio **runs on your computer with your user account's permissions**. The runner uses time and resource limits (Windows Job Objects), which are **not a security sandbox**: a program can still read and change your files and use the network. The Terminal is your own PowerShell with the same access.

- Run only code you wrote or have read and trust.
- Import campaigns only from people you trust. Campaign files cannot name commands, paths or URLs for the app to run, but their text and video ids are not vetted by anyone.
- Treat pages opened from the app like any other web page.

## Known limitations and roadmap

In v0.2.0:

- Windows x64 only; unsigned installer; one local profile per Windows account.
- The Advanced room stage is locked.
- The Homelab is not in the new studio. Settings, Display, **Recovery: use the old v0.1 room** (after a restart) shows the old room, which still has it.
- Visual room customisation from the Shop is incomplete and purchases are paused.
- No campaign deletion, no playlist import, no automatic campaign creation from a book.
- Automatic code grading is C# only.
- Workspaces always live under `C:\Journey\My Journey Data\`.
- Correct answers to knowledge checks are plain text inside the campaign file.
- The intro story and the default roadmap are written for the author.

Planned, **not available yet:** a Practical Projects system, completion of Advanced-stage progression, studio Homelab integration, visual Shop customisation, full ORA character integration, an interactive Skill Tree graph, and more learning history and app improvements.

## Build from source

For developers. Players should use the installer.

Prerequisites (versions the project is built with): Node.js 22.14, Rust 1.100.1 (1.92 or newer, MSVC toolchain), Visual Studio 2019 Build Tools or newer with the C++ workload, .NET 10 SDK, WebView2 Runtime.

```powershell
npm ci                # install locked dependencies
npm run tauri dev     # run in development
npm run check         # typecheck, lint, Vitest and cargo tests
npm run tauri build   # build the NSIS installer into src-tauri\target\release\bundle\nsis
npm run clean         # remove the Rust build output
```

`npm run release` runs the checks and the installer build and prints the checksum; it refuses a working tree with uncommitted changes. `npm run e2e` runs the WebDriver suites and additionally needs `tauri-driver` and a matching `msedgedriver.exe` (set `MSEDGEDRIVER` to its path).

Layout: `app/` is the frontend (`app/src/engine/` holds the tested rules), `src-tauri/` the Rust core, `schemas/` the campaign schema, `tools/` the art and audio scripts.

## Feedback

Open a [GitHub issue](https://github.com/omarmeneam/my-journey/issues). Please include:

- the app version (0.2.0) and your Windows version,
- what you did, step by step, what you expected and what happened,
- a screenshot of the app window if it helps.

**Do not attach** database or save files, credentials, or copyrighted books and course material. Check screenshots for private content before posting. Issues are visible to everyone with access to the repository.

## Licensing

No open-source licence has been granted for My Journey's own code and artwork; this is a private early-access distribution. Third-party components keep their own licences: see [THIRD-PARTY-NOTICES.txt](THIRD-PARTY-NOTICES.txt) and [docs/LICENSES.md](docs/LICENSES.md).
