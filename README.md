# Radar

A local-first desktop app that searches job boards, company career pages and student programs for internships and jobs abroad, scores the results with plain rules, and shows deadlines when they exist. Everything runs on your machine; data lives in one SQLite file.

Radar is built for internships first. On the first launch it asks what you are looking for (internships, jobs or both), your field, where you live, where you want to go and when you are free; it then reads about 720 company boards and feeds and keeps only what fits. Everything it asks can be changed in Settings. It lives in the system tray.

UI work follows [DESIGN.md](DESIGN.md).

## Requirements

- Node.js 22 or newer
- npm

## Install

```sh
npm install
```

## Install on Windows

```sh
npm run dist
```

builds `release/Radar-Setup-<version>.exe`. Run it to install Radar for your user (no administrator
rights), with a desktop and a Start menu shortcut. The installer is not signed, so Windows
SmartScreen may warn the first time: **More info**, then **Run anyway**.

- The installed app uses the same data as `npm run dev` (`%APPDATA%\radar`), so nothing has to be
  set up again. Only one of the two can run at a time.
- To update, quit Radar from the tray and run a newer installer.
- **Settings → Launch at login** opens Radar when you sign in to Windows. Its data is locked until
  you enter your password, so scans start after that.
- Uninstalling keeps your data; delete `%APPDATA%\radar` yourself to remove it.

## Run from the source

```sh
npm run dev
```

Closing the window keeps Radar running in the tray. Use the tray menu's **Open** to bring it back and **Quit** to exit.

## Your search

The first launch asks a few short questions, and **Settings → Search** changes the answers later:

- **Internships, jobs or both.** Looking for internships, regular jobs are not stored at all.
- **Experience** (for jobs): up to 2 years, up to 5, or any. A posting above it (senior, staff,
  "5+ years") is never stored or scored.
- **Field, home country, regions, workplace, and when you are free and for how long.**

After a change Radar re-scores what it has, removes stored postings that no longer fit and scans
again. Anything you starred, dismissed, reviewed or put in the pipeline is kept. Before the first
such cleanup it writes a full copy of the database, `radar-before-cleanup.db`, to the backup folder;
that copy is never deleted by Radar.

## Password and encryption

Radar has no account and no server: everything stays on this computer. Its database is encrypted
on disk with the password you choose at the first launch, which also shows a **recovery key** once:
save it somewhere safe. If you forget your password the recovery key opens the data and lets you
choose a new one; without either, the data cannot be opened. A database from an earlier version is
encrypted at that moment; the unencrypted file is deleted only after the encrypted copy has been
checked. If you used Radar when it had accounts, your last password (or recovery key) still opens
your data.

**Lock** (the padlock in the toolbar, or the tray menu) closes the database and stops everything:
no scans, reminders or backups run until you unlock again. Backups are encrypted with the same key
and open with the same password. The key file is `keys.json` next to `radar.db`
(`%APPDATA%\radar` on Windows); without it the data cannot be opened, so back it up with the
database.

In development, an empty Opportunities page offers **Load sample data** so the page can be tried before any source exists. Sample rows are labeled as such and can be removed from the same page.

## Test and check

```sh
npm test           # unit tests (run under plain Node, no Electron)
npm run typecheck
npm run lint
npm run shot       # screenshots of the app next to the design, saved to shots/
npm run icons      # redraw the app, tray and page icons from scripts/make-icons.mjs
npm run dist       # Windows installer in release/ (electron-builder.yml)
```

## Sources and scanning

Configured sources live in [seeds/sources.json](seeds/sources.json): about 700 company boards on
Greenhouse, Ashby, Lever and Recruitee, from startups to big tech, each checked live and picked
because it lists internships or several jobs in Europe; **InternRadar** (student tech roles in 16
European countries, an open file rebuilt nightly); **Himalayas** (remote roles open to the country
you live in); and Arbeitnow. Research notes: [docs/source-spike.md](docs/source-spike.md).

The platforms are read side by side, one request a second each, so a full scan takes several minutes in
the background. A board that had nothing for you is read once a day instead of at every scan.

In the app, **Scan now** (bottom of the sidebar, or Ctrl+R) fetches every enabled source and stores
new postings; postings that disappear from a source are marked closed. The same scan runs headless,
for example from Windows Task Scheduler or cron, into the app's own database:

```sh
npm run scan                                   # every enabled source
npm run scan -- --source "Mistral AI"          # only some sources
npm run scan -- --db ./scratch.db              # another database file (keys.json must sit next to it)
```

The CLI asks for your password. Under a scheduler, where nobody can type it, set `RADAR_PASSWORD`
(or `RADAR_RECOVERY_KEY`) in that task's environment; add `--recovery-key` to type the recovery key
instead of the password.

Fetch one source live and print what Radar would store, without writing anything:

```sh
npm run scan:dry -- --source "Mistral AI"
npm run scan:dry -- --source "Arbeitnow internships" --json --limit 5
```

Requests identify Radar in the User-Agent, respect robots.txt, and wait at least one second between
calls to the same host.

### Job search APIs (your own free keys)

Two sources search by keyword instead of reading one company's board, and each needs a free key of
your own, entered in **Settings → Job search APIs**. Until a key is set its source is simply not
scanned (it is not counted as broken).

- **Adzuna** ("stage machine learning" in France, "praktikum" in Germany, …): create an account at
  <https://developer.adzuna.com>, copy the Application ID and Application Key. The free quota is 25
  calls a minute, 250 a day, 1000 a week and 2500 a month; Radar makes one call per search (16 in
  the seed) at most once a day. Descriptions are short snippets, so skills are scored on little
  text. Adzuna asks to be credited: each posting opens on adzuna.
- **France Travail** (stage offers in France): create an application at <https://francetravail.io>,
  subscribe it to **Offres d'emploi v2**, copy the client ID and secret. Read at most twice a day.
  Internships are a small part of what it lists.

The searches themselves are in [seeds/sources.json](seeds/sources.json) (`searches`). Both API hosts
publish a robots.txt that disallows crawlers. A call made with your own key under the provider's
terms is not crawling, so these two adapters (and only keyed adapters) do not consult it; the rate
limits, backoff and timeouts still apply. Keys stay on this computer: they are stored in the
encrypted database, never exported, and masked in every error message and log line.

For a dry run, which opens no database, pass the key in the environment:

```sh
ADZUNA_APP_ID=... ADZUNA_APP_KEY=... npm run scan:dry -- --source "Adzuna internship searches"
FRANCE_TRAVAIL_CLIENT_ID=... FRANCE_TRAVAIL_CLIENT_SECRET=... npm run scan:dry -- --source "France Travail stage searches"
```

Neither adapter could be checked against the live API when it was written (no key at hand): the
fixtures are hand-written from the documented response shapes. Run the dry runs above once with
your keys before relying on them.

## Scoring

Two steps. **First, hard filters**: a posting that is not what you search (a regular job while you
look for internships, too senior, another field, a region or workplace you did not choose, a
language you do not work in, "US persons only", "sponsorship is not offered", dates already over)
is out, with one reason and no score. **Then one score out of 100**, and the label comes straight
from it, so the two never disagree: **Strong** from 70, **Possible** from 45, the rest is under
**Hidden**. The parts: role 30, can you work there 25, dates 12 and length 8 (for jobs: experience
20), skills 15 (the share of the tools it names that are yours), extras 10 (your watchlist, visa
help, pay). Something you must check first (unclear work authorization, a hard country, dates or a
length that do not match, a GPA, a posting over a year old) keeps the score just under Strong and
says what to check. The detail drawer shows every part's points.

The country table, keyword lists and Strictness can be edited in **Settings → Advanced**,
which re-scores a live preview of your own postings as you edit and re-scores everything when you
save; **Reset to defaults** goes back to [seeds/rules.json](seeds/rules.json). Postings are re-scored at startup, after every scan and
when a scoring setting changes, in small batches in the background so the window stays responsive
with tens of thousands of postings. To re-score from the command line (it uses your edited rules too):

```sh
npm run rescore                                # re-score the app database
npm run rescore -- --db ./scratch.db           # another database file
```

## New-match alerts

After each scan (Scan now or the background schedule), Radar sends one Windows notification for
the new postings worth a look, for example "3 new strong matches" with the best three and their
scores. Clicking it opens Opportunities showing exactly those postings. If Radar's window is in
front, a short message with **Show** appears instead. **Settings → Notifications → New-match
alerts** chooses Strong only (the default), Strong and Possible, a daily summary at 09:00, or off.

Each posting is considered once: closed, dismissed, already-in-pipeline and program postings never
alert, and a later re-score or another source finding the same posting does not alert again.
Quiet hours hold alerts until they end. Alerts need Radar running (it keeps running in the tray
when you close the window; turn on **Launch at login** to have it always on).

## Deadlines, programs and reminders

After every scan, Radar reads each posting's deadline from its text (English and French:
"apply by March 31, 2027", "date limite : 31 mars 2027", "candidatures jusqu'au 15/11",
"rolling basis"). A date stated in the posting is **confirmed**; "rolling" and "until filled" are
**rolling**; a date it cannot read with confidence (03/04 in English text, a day/month without a
year that has just passed) stays **unknown** with its sentence kept and a "check the deadline"
note. Dates without a year use the posting date: the next occurrence, unless it passed 1–60 days
before (then flagged). A deadline means the end of that day in your Settings time zone.

The Programs watchlist lives in [seeds/programs.json](seeds/programs.json) (IAESTE Tunisia,
MBZUAI UGRIP, KAUST VSRP, Google Summer of Code, Erasmus+ via your school, InstaDeep PFE,
Hugging Face, Entrelacs). Their windows are copied from the last cycle and marked **expected**
("from last cycle, unverified"), never confirmed. Programs are not scored. Program pages with a
known URL are fetched about once a day; the first fetch is a baseline, and a later change in the
page text (timestamps, scripts, navigation and cookie banners ignored) creates a "page changed,
review" alert with a short diff.

Reminders: T-30, T-14, T-7, T-2 and T-0 days (09:00 local) for deadlines of starred or pipeline
opportunities and of programs; "window should open soon" 14 days before an expected opening;
follow-ups 7 and 14 days after a pipeline row is marked Sent, while it is still Sent. The app
checks every hour, at startup and after the computer wakes (and scans if the last good scan is
too old). Reminders missed while it was off come back as one notification per item. During
quiet hours (Settings) notifications wait until the quiet period ends.

See what would fire at a given time, without saving anything:

```sh
npm run remind:dry -- --now 2026-10-19T09:00    # local time in your Settings time zone
npm run remind:dry -- --now 2026-11-17T09:00 --db ./scratch.db
```

## Deadlines

The Deadlines page lists every dated deadline: opportunities that state one, the programs'
expected windows (marked "Expected, unconfirmed") and deadlines you add by hand with **Add
deadline**. Switch between a list and a month calendar. **Due soon** shows what needs attention in
the next 14 days, including follow-ups; **Snooze** brings an item back tomorrow and **Done** stops
its reminders (Undo right after). **Export .ics** saves the upcoming dates as a calendar file you
can import into Google Calendar or a phone calendar; each date has a reminder the day before, and
importing again updates the events instead of duplicating them.

## Programs

The Programs page shows each watched program (IAESTE, UGRIP, KAUST VSRP, GSoC, Erasmus+, InstaDeep,
Hugging Face, Entrelacs, and any you add with **Watch a program**): its typical window, the next
cycle's dates, the last cycle and when its page is checked next. When an official page changes,
the card turns amber and shows what changed; **Update deadline** lets you enter the new dates as
confirmed, **Mark reviewed** dismisses it. **Check now** fetches the page right away. Once you edit
a program, your version is kept even when the seed file changes.

## Sources

The Sources page lists every board, feed and page Radar fetches, grouped by type, with its health
(green healthy, amber nothing found last time, red broken after a failure or 3 empty runs), when it
last worked, how many open postings it lists and the last error. The switch pauses a source (kept
across restarts). **Test fetch** fetches it the way a scan would and shows what came back without
saving anything. **Add source** adds a company's job board on Ashby, Greenhouse, Lever or Recruitee (paste
its link, e.g. jobs.ashbyhq.com/photoroom, job-boards.greenhouse.io/datadog, jobs.lever.co/palantir
or bunq.recruitee.com, and the platform is picked for you) or a web page to watch for changes, with
a preview before adding. All four use the platforms' public job-board APIs, without a key.

The list shows problems first; type a company's name to find it.

## Outreach

The Outreach page drafts emails for the organizations in your Pipeline. Pick a template (an English
first email, a follow-up and a French candidature come with Radar; edit them or add your own under
**Templates**) and fill its [fields]: company, role, the contact's first name, the email and the
sent date come from the Pipeline; "my name" and "my school" are typed once for every organization;
the rest (product, project, ...) per organization. **Copy** puts the draft on the clipboard and
**Open in Mail** opens it in your mail app; Radar never sends email. After opening it, **Mark sent**
records the date and plans the follow-ups.

## Pipeline

The Pipeline page tracks outreach from Not started to Offer. **Add entry** creates a row for any
organization; **Add to pipeline** on an opportunity links the posting. Changing a row's status to
**Sent** fills in today as the sent date and plans follow-up reminders 7 and 14 days later.

**Import CSV** reads your outreach tracker exported from Google Sheets (File → Download → CSV) or
Excel. The first row must name the columns; English and French names work in any order:
Organization (required), Role, Status, Planned send date, Sent, Contact, Email or link, Notes.
Dates are read day-first (19/10/2026, 2026-10-19, Oct 19, 19 octobre). Rows already in the
pipeline (same organization and role) are skipped, so importing again is safe, and every row or
value that could not be read is listed after the import.

## Backups and export

Radar backs up its database once a day (a consistent SQLite copy named `radar-YYYY-MM-DD.db`) and
keeps the last 14. Backups go to a `Backups` folder inside Radar's data folder until you choose
another one in **Settings → Data**, which also has **Back up now** and **Open**. To restore, quit
Radar and copy a backup over `radar.db` in the data folder.

**Export JSON** saves every table in one file; **Export CSV** writes one CSV per table into a new
folder (UTF-8, opens in Excel; cells that would run as spreadsheet formulas are neutralized).

## Security and privacy

- Nothing leaves your machine except requests to the sources you scan. Every request goes through
  one client that sends a Radar User-Agent, checks robots.txt on each redirect hop, waits a second
  between requests to the same host and stops reading a response after 25 MB. The one exception to
  robots.txt is a job search API called with your own key (see Job search APIs above).
- The window is sandboxed with context isolation and a strict Content Security Policy; it cannot
  navigate away, open other windows or request permissions (camera, location, notifications from
  web content), and the main process only answers requests from Radar's own page.
- Text from job boards is treated as untrusted: it is never rendered as HTML, and the text
  processing (HTML to text, deadline parsing, page-change diffs, CSV import) runs in linear time
  on hostile input.

## Build

```sh
npm run build      # outputs to out/
```
