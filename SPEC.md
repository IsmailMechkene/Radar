# OpportunityRadar: build spec

A local desktop app that SEARCHES many sources (big job boards, niche boards, company career pages, program pages) for internships, programs and jobs abroad, scores them with plain rules, and shows a deadline on each result when one exists. Search breadth is the core feature; deadlines and reminders are an attribute of results, not the organizing idea.

Hard constraints (do not break these):
1. 100% free to run: no paid APIs, no paid hosting. (Radar Copilot, below, is the one opt-in exception: it uses the user's own Claude Code subscription.)
2. No LLM in scoring. All scores and verdicts are deterministic rules and keyword lists, and Radar works fully without any LLM. The only exception is **Radar Copilot**, which is off by default: it runs the user's own Claude Code CLI from the main process (never from `src/core`), only on postings the rules already passed, and its output sits beside the rule score, never replacing it.
3. Local-first. Data lives in one SQLite file on the user's machine. Hosting is optional (see M8).
4. The app never sends an application or email on its own. The human sends everything.
5. Respect each site's ToS and robots.txt. Use public APIs, public ATS feeds, RSS and plain public pages. Sites that forbid scraping and block bots (Indeed, LinkedIn, Glassdoor) are covered through the user's own email job alerts (see section 5, item 6), not by scraping. Every adapter declares its `access_method` (api | rss | public_html | email_alert | manual) and its ToS note in `sources.config_json`.

## 1. User profile (seed into Settings, editable)

- Tunisian software engineering student, AI development focus. Average 15/20 (Tunisian system).
- Wants a ~2 month internship abroad (summer 2027), onsite preferred, remote OK, English-speaking preferred. Goal: lead to a PFE internship and then a job.
- Roles: AI/ML engineer, backend, full-stack, software engineer intern.
- Timezone for all reminders: configurable, default Africa/Tunis.

## 2. Stack (decision made, do not re-debate)

TypeScript end to end, one language, one process tree.

| Layer | Choice |
|---|---|
| Shell | Electron (tray icon, autostart on login, native notifications) |
| UI | React + Vite + Tailwind + TanStack Table |
| DB | SQLite via better-sqlite3-multiple-ciphers (SQLite3 Multiple Ciphers, ChaCha20-Poly1305), encrypted at rest; migrations with a tiny runner (no ORM needed) |
| Accounts | Supabase Auth (supabase-js, PKCE): email + password, or Google. Mandatory. Browser steps return to a loopback server (`http://127.0.0.1:47319/auth/callback`); tokens stay in main, on disk only through Electron safeStorage. URL and publishable key in an uncommitted `.env` |
| Sync | End-to-end encrypted, Supabase Postgres as a ciphertext store (`supabase/migrations/`, applied through the Supabase MCP). Row-level security per user; last writer wins per row |
| Lock | Mandatory password. A random 32-byte data key encrypts the database; it is stored only wrapped (AES-256-GCM) by a scrypt key from the password and by a recovery key shown once at setup. Node `crypto` only, no extra dependency |
| Scheduler | node-cron inside the main process, plus startup catch-up |
| Fetch/parse | undici/fetch, cheerio, fast-xml-parser for RSS. Playwright only for pages that truly need JS, behind a flag |
| Alerts | Electron Notification, Telegram bot (free), Gmail SMTP with app password via nodemailer (optional), ntfy.sh (optional) |
| Tests | Vitest, plus recorded HTML/JSON fixtures per adapter |
| Packaging | electron-builder (NSIS/dmg/AppImage), GitHub release optional |

Process layout:
- `main` (Electron main): owns DB, scheduler, alerts, tray. Keeps running when the window is closed (minimize to tray). Starts in two parts: the shell (a small login window, tray, lock IPC) and, after unlock, the app window and everything that needs the database. Lock (toolbar or tray) stops the scheduler and scans, removes the data IPC handlers, closes the database and wipes the key from memory.
- `renderer` (React): talks to main over typed IPC only. No direct DB access.
- `core/` (pure TS, no Electron imports): adapters, rules, deadline engine, dedupe. Runs under plain Node so it can also run headless: `node cli.js scan` for an OS scheduler or CI.

Python is a fine substitute if the user prefers it; the module boundaries below stay the same.

## 3. Repo layout

```
radar/
  src/core/
    adapters/        # one file per source type
    rules/           # scoring, filters, keyword lists (JSON, user-editable)
    deadlines/       # date parsing, reminder engine
    dedupe.ts
    db/              # schema.sql, migrations, queries
    runner.ts        # scan orchestration, run log, heartbeat
  src/main/          # electron main, tray, scheduler, notifier, ipc
  src/renderer/      # React app
  src/cli.ts         # headless entry: scan | remind | export
  seeds/             # programs.json, companies.json, rules.json
  fixtures/          # saved HTML/JSON per adapter for tests
  tests/
```

## 4. Data model (SQLite)

`<userData>/radar.db` is encrypted with the data key (SQLite3 Multiple Ciphers, default ChaCha20-Poly1305); without the key it does not open. Next to it, `<userData>/keys.json` holds the data key wrapped twice (AES-256-GCM): by a key derived from the password (scrypt, N 2^17, r 8, p 1) and by a key derived from the recovery key (HKDF-SHA256; the recovery key is 160 random bits shown as 8 groups of 4 Crockford base32 characters). Neither the password nor the recovery key is stored. Forgot password: the recovery key opens the data and the data key is re-wrapped with a new password. A recovery key never confirmed as saved is replaced by a new one at the next unlock. A plain `radar.db` from before encryption is copied, encrypted, checked table by table, and only then replaced (the plain file is deleted after the check); an interrupted run resumes on the next unlock.

Accounts (Phase 2): `keys.json` also records the linked account (`userId`, `email`, `provider`). Email accounts: the account password is the password above. Google accounts: a separate password for this computer, chosen after the first Google sign-in. Unlocking needs no network once an account is linked and a session is stored; the session is renewed in the background (every 30 min, every minute while offline; an ended session asks the user to sign in again). Data linked to one account never opens for another. Forgot password: the reset email sets the account password; the recovery key re-encrypts the data here with it (checked before the account changes). A password changed on another computer is detected at unlock (the new password signs in but does not open the data) and the recovery key re-encrypts the data once. A computer set up before accounts unlocks with its password, then links an account (an email account's password takes over). The server never holds anything that opens the data.

Sync (Phase 3): the user's own rows follow the account to every computer: pipeline, outreach templates and drafts, manual deadlines, user rules, the profile and alert settings (not theme, autostart, backup folder or internal timestamps), programs that were added or edited, and sources added by the user. Scraped postings, runs, snapshots, reminders and alerts stay local (each computer scans for itself; a pipeline row keeps its posting's dedupe key and links to it once that computer finds it). Migration 12 gives the synced tables a `uuid` and triggers that log every change in `sync_changes` (nothing is logged while `sync_state` holds `quiet`: pulled rows and defaults every device inserts). Each row goes up as `{entity, key, row | null, updatedAt, device}` encrypted with AES-256-GCM under a key derived (HKDF) from the account's data key; the record id is an HMAC of entity and key, bound into the ciphertext. Supabase holds two tables: `sync_vaults` (the data key wrapped by the recovery key, i.e. the recovery part of `keys.json`, written once by the first computer that syncs) and `sync_records` (opaque id, seq, updated_at, ciphertext); `sync_push` keeps a record only when it is at least as new and numbers writes per user in commit order, so a pull by `seq` never skips one. Deletions are records with no row. Conflicts: last writer wins per row, by change time. The same row created on two computers (a default template, a seeded program edited on both, one posting added to the pipeline on both) is merged: the smaller UUID wins everywhere and the other is deleted from the account. A new computer signs in, then enters the recovery key once: it uses the account's data key (its own password wraps it) and pulls everything. A computer that already had data under its own key links it from Settings with the account's recovery key: its data key is re-wrapped with that recovery key, so one recovery key opens every computer. Rounds run at unlock, after sign-in, on wake, every minute, and within seconds of a local change; offline, changes wait in the log.

```
sources(id, kind, name, url, config_json, enabled, last_ok_at, last_error, consecutive_empty, created_at)
opportunities(id, dedupe_key UNIQUE, source_id, org, title, location, remote_type, url, apply_url,
              description, posted_at, deadline_at, deadline_status, eligibility_notes,
              score, score_breakdown_json, verdict, first_seen_at, last_seen_at, closed_at)
programs(id, name, org, url, typical_open, typical_deadline, last_cycle_deadline, eligibility_json,
         deadline_status, next_check_at, notes)
pipeline(id, opportunity_id NULL, program_id NULL, org, status, planned_send_date, sent_at,
         followup1_at, followup2_at, contact_name, contact_url, notes, updated_at)
reminders(id, target_type, target_id, due_at, kind, fired_at, snoozed_until)
page_snapshots(id, source_id, content_hash, text_excerpt, fetched_at)
runs(id, started_at, finished_at, trigger, sources_ok, sources_failed, new_items, error_summary)
settings(key PRIMARY KEY, value_json)
```

`verdict` is one of: `apply`, `maybe`, `needs_review`, `skip`.
`deadline_status` is one of: `confirmed`, `expected` (inferred from last cycle), `rolling`, `unknown`, `closed`.
Dedupe key: `lower(org) | normalized(title) | normalized(location)`; also dedupe on canonical URL.

## 5. Sources layer

Adapters implement `fetch(source) -> RawItem[]` and are tested against fixtures.

1. **ATS public feeds** (best signal, stable):
   - Greenhouse: `https://boards-api.greenhouse.io/v1/boards/{token}/jobs?content=true`
   - Lever: `https://api.lever.co/v0/postings/{company}?mode=json`
   - Ashby: `https://api.ashbyhq.com/posting-api/job-board/{company}`
   - Recruitee: `https://{company}.recruitee.com/api/offers/` (Careers Site API, added 2026-10-19).
   - Verify each endpoint live in M2 before relying on it; some companies use other ATSs. SmartRecruiters and Personio feeds are disallowed by their robots.txt and are not used.
2. **Aggregator API**: Arbeitnow `https://www.arbeitnow.com/api/job-board-api` (free, no key, has visa sponsorship info). Add other free public APIs/RSS only after checking their terms.
3. **Program watchlist pages**: plain public pages for IAESTE, MBZUAI UGRIP, KAUST VSRP, Google Summer of Code, Erasmus+ (school office), InstaDeep, etc. Use page-change detection (below), not full parsing.
4. **Manual entry**: always available. Paste a URL, title and deadline; any opportunity can be added by hand.
6. **Email-alert ingestion (covers Indeed, LinkedIn, Glassdoor and any site with job alerts)**: the user creates saved searches/alerts on those sites, sent to a dedicated Gmail address. The app reads that mailbox over IMAP (read-only, app password, label/folder filter), parses the job cards and links from each alert email with per-sender parsers (fixtures required), and creates opportunities like any other source. No scraping of those sites.
7. **Keyed job search APIs (built 2026-11-10)**: Adzuna (`src/core/adapters/adzuna.ts`, kind `adzuna`) and France Travail Offres d'emploi v2 (`france-travail.ts`, kind `france_travail`), each with the user's own free key from Settings (`sourceKeys`: per computer, never synced or exported). Config is a list of keyword `searches`, one API call each. An adapter declares `needsKey` (its sources are left out of scans until the key is set) and `minHoursBetweenScans` (Adzuna 24, France Travail 12, for the quota). **robots.txt exception:** both API hosts answer `Disallow: /`; a documented API called with the user's own key under the provider's terms is not crawling, so a request marked `keyed` skips the robots.txt check (first hop only; throttling, backoff, timeouts and the body cap still apply). Keyless feeds and pages never get this. Secrets in a URL query are masked in every error (`redactSecrets`).
8. **Other free job APIs and feeds (add each only after checking its current terms; keys are free where needed)**: Adzuna API, Jooble API, The Muse API, Remotive, RemoteOK, We Work Remotely RSS, Hacker News "Who is hiring" via the Algolia HN API, Arbeitnow (above). Treat the list as candidates to verify in M2, not as confirmed.
9. **Niche and regional boards (public pages or RSS, checked individually for ToS/robots)**: startup boards such as Y Combinator Work at a Startup, Wellfound, Welcome to the Jungle, Berlin Startup Jobs; research/academic internships such as EURAXESS; EURES for EU roles; Tunisian/MENA and French-language boards for "stage" postings. The user can add any board as a source from the Sources page with a CSS-selector config and a test-fetch preview.
10. **Search queries as config**: each source stores keyword/location queries (e.g. "machine learning intern", "stage ia", "backend internship remote Europe"). The user edits the query list in the UI; the runner expands queries per source.
5. **Company careers pages**: generic adapter = fetch page, extract links matching internship/stage/intern keywords, diff against previous snapshot.

Politeness: User-Agent identifies the app, 1 request/second per host, cache with ETag/Last-Modified, honor robots.txt (except keyed API calls, item 7), exponential backoff on 429/5xx.

## 6. Rules engine (no LLM)

All lists live in `seeds/rules.json` (version 3) and are editable in the UI. Three questions, answered separately: can you apply (gates), how well does it fit (a score), and the verdict from both. Version 1 and 2 rules, saved or synced, are converted on read: every list is kept (except version 2's student words, which fed a factor every posting maxed out), the first strong role group becomes Top, other strong groups Good, partial groups Some, and the new parts take the defaults.

**Gates: can you apply?** Each is yes, unclear (not stated) or no. A no puts the posting out (verdict `skip`, row kept, the reason as the summary, e.g. "Out: “Senior” in title").
- Out lists: title words (senior, staff, lead, manager, PhD, new grad…; lead and manager are allowed in internship/PFE/program titles, as a Some role); another job family in the title (sales, marketing, recruiter, finance, designer…) unless the title also names engineering work (engineer, developer, scientist…); not an internship when the user chose "internships only"; work authorization that excludes the user ("US persons only", "no visa sponsorship", "eligible for CPT"); a required language the user does not work in; on-site/hybrid for remote only and the reverse; the deadline has passed.
- **When**: the rules hold the user's window (default Jun–Sep 2027) and shortest/longest length (2–3 months). The parser (`src/core/rules/when.ts`, EN/FR/DE, linear-time) reads seasons with a year ("Summer 2027", "Summer Internship 2027", "été 2027"; winter Jan–Apr, spring Feb–May, summer May–Aug, fall Sep–Dec), month ranges ("June – August 2027"), start months after a start cue ("starting June 2027"), a month and year in the title ("Stage Data Scientist - Janvier 2027"), and a year in the title only when nothing else is stated (it can rule a posting out, never confirm it). A period that gives less than the shortest length inside the window is a no: an internship, PFE or program then waits at Maybe as a check (internships are never put out for their dates); a regular job is out.
- **Length**: "6 months", "6-month", "12 weeks", "3 to 6 months", "stage de 6 mois" (experience, probation and "every/within/past N months" are ignored). A stated length whose shortest end is above the longest stay is a no, handled like When: a check for internships (most French stages run 4 to 6 months), out for regular jobs. A PFE's length is not checked.
- **Work there**: lock phrases are out. Remote: open, unless limited to a place the user does not live ("Remote (US)", "remote within Europe"; places in the user's home list such as Tunisia, EMEA, worldwide are open); visa help in the posting keeps it in. On site: a named visa ("visa sponsorship", "work permit support") passes anywhere, while relocation help alone passes only in a known country that is not hard; otherwise the country table (each country: easy, possible or hard, a note, location keywords): easy passes, possible passes with a visa note, hard holds Apply ("Check first"), and so does a stated place the table does not know ("Singapore"). The default table is a starting point for a student in Tunisia (France, UAE, Saudi Arabia, Qatar easy; most of Europe and Canada possible; the US hard), not legal advice.

**Checks** (written to `eligibility_notes`) hold a fit above Apply at `maybe` ("Check first: …"): an internship period or length outside the window, unclear work authorization ("must be authorized to work"), a hard country, a place outside the country table, a GPA requirement, years of experience asked, a posting not in English or French, and a title that names none of the user's roles. A school agreement is only noted. `needs_review` is no longer produced.

**Fit: how well does it fit?** 0–100, fixed shares so a score reads the same everywhere:

| Part | Points |
|---|---|
| Role: the best title group matched, Top 45 (AI/ML, DevOps and cloud), Good 35 (software, and the user's roles from Settings), Some 20 (other engineering, or a manager word in an intern title) | 45 |
| Skills: coverage, the user's skills found ÷ max(3, all tools named), with a list of other tools so missing ones count | 25 |
| Company on the watchlist | 10 |
| Perks: visa or relocation help +10, pay/stipend/housing +5 (capped) | 10 |
| Preference: a target region from Settings 60%, the workplace preference 40% | 10 |

**Verdict**: any out reason -> `skip`; fit at or above Apply -> `apply` (or `maybe` while a check holds it); at or above Maybe -> `maybe`; else `skip`. One Strictness setting picks the cut-offs: Relaxed (apply 50, maybe 30), Normal (60, 35), Strict (70, 45). The Score sort is verdict, then a deadline in the next 14 days, then fit, the nearer deadline, the newest; freshness and a future deadline add no points.

Store `score_breakdown_json` (version 3: every gate with its state and detail, every fit part with points and its maximum, out reasons and checks) so the UI can show exactly why an item scored what it did (explainability is a requirement). Versions 1 and 2 stay readable until re-scored.

GPA rules: parse "GPA 3.5/4" style requirements and quote them next to the user's own grade (marked "unverified"); this is a check, never a silent skip.

## 7. Deadline engine

- Parse dates from text with a multi-pattern parser (EN and FR: "31 mars 2027", "March 31", "rolling", "until filled"). Always store the original sentence next to the parsed date.
- Two kinds of date:
  - `confirmed`: explicitly on the live page.
  - `expected`: copied from last cycle (e.g. UGRIP last cycle Feb 28, GSoC contributor window Mar 16-31, InstaDeep PFE windows closing in November, IAESTE nominations Dec-Feb). Show these with a visible "expected, unconfirmed" badge and a `next_check_at`.
- Reminders at T-30, T-14, T-7, T-2, T-0 days, plus "window should open soon" reminders at T-14 before an expected open date.
- Page-change detection: hash the normalized text of each watchlist page; on change, create an alert "page changed, review" with a text diff. Normalize to ignore timestamps and ad noise.
- Follow-up engine for outreach: when `sent_at` is set, set follow-ups at +7 and +14 days; fire a reminder when due and status is still Sent.
- Snooze and mark-done on every reminder.

## 8. Reliability (this is what makes it "never miss anything")

- **Locked means idle**: nothing runs while Radar is locked (no scans, reminders, page checks, backups or sync); catch-up happens at unlock. Radar starts locked; autostart therefore waits at the lock screen.
- **Startup catch-up**: on unlock and on wake from sleep, if last successful scan > 12 h ago, run immediately. Fire any reminders whose `due_at` has passed and `fired_at` is null.
- **Autostart on login** (`app.setLoginItemSettings`) and tray residency.
- **Heartbeat**: a persistent banner "Last successful scan: X ago", red if > 48 h.
- **Per-source health**: if a source returns zero items or errors 3 runs in a row, alert once ("source X looks broken") and show it in the Sources page.
- **Run log** for every scan with counts and errors; viewable and exportable.
- **Backups**: daily SQLite backup to a user-chosen folder, keep the last 14 (`VACUUM INTO`, so each backup is encrypted with the same key and opens with the same password). JSON/CSV export of everything (exports are plain files the user chose to write).
- **Headless mode** so a plain OS scheduler (Task Scheduler, cron, launchd) can run `cli scan` even if the app is closed. The CLI needs the password (typed, or `RADAR_PASSWORD`) or the recovery key (`--recovery-key`, or `RADAR_RECOVERY_KEY`), and `keys.json` next to the database.
- **Optional free hosting (M8)**: GitHub Actions cron running `cli scan` and pushing alerts via Telegram, with the SQLite file stored in a private repo or artifact. Standard runners are free for public repos; private repos get 2,000 minutes per month on the Free plan. Scheduled workflows in public repos can be paused after long inactivity, so keep a keep-alive commit or rely on the local app as primary.
- Secrets (Telegram token, SMTP app password) go in the OS keychain (keytar) or env vars, never in the repo or the DB in plain text.

## 9. UI

Pages:
1. **Opportunities (home page)**: new results since last visit first, then the full searchable table. Deadline shown as a column and filter ("closing within N days", "has deadline", "no deadline"). Table with filters (verdict, score, remote, country, deadline window, source), sort, bulk actions (star, dismiss, add to pipeline), detail drawer with score breakdown and original text.
2. **Deadlines** (a secondary view over results that have one, plus reminders due): calendar and list; confirmed vs expected styling; add manual deadline; export to .ics so it also appears in the user's phone calendar.
4. **Pipeline**: kanban or table: Not started, Drafted, Sent, Follow-up sent, Interview, Rejected, Offer, Not eligible. Planned send date, sent date, auto follow-up dates, notes.
5. **Programs**: the watchlist (IAESTE, UGRIP, KAUST VSRP, GSoC, Erasmus+, InstaDeep, etc.) with typical windows, last-cycle dates, next check date, change alerts.
6. **Outreach**: email draft templates with merge fields; button opens the user's mail client via `mailto:` or copies to clipboard. Never sends automatically.
7. **Sources**: add/enable/disable sources, health, last run, test-fetch button.
8. **Rules**: edit keyword lists, weights, thresholds, GPA conversion, with a "re-score everything" button and a live preview.
9. **Settings**: profile, timezone, alert channels (test buttons), backup folder, autostart toggle, quiet hours.

Design: dark/light, keyboard shortcuts (j/k, s to star, x to dismiss), fast search over title/org/description.

## 10. Seed data

Seed `pipeline` and `programs` from the user's Google Sheet "Internship outreach tracker 2027" (13 organizations). Planned first sends:

| Date | Organization |
|---|---|
| 2026-10-19 | IAESTE Tunisia, Erasmus+ office, InstaDeep Tunis |
| 2026-10-20 | Entrelacs |
| 2026-10-21 | Weaviate |
| 2026-10-22 | Photoroom, DeepL |
| 2026-12-01 | Hugging Face |
| 2027-01-11 | Mistral |
| 2027-01-18 | Cohere |
| 2027-01-25 | MBZUAI UGRIP |
| 2027-03-16 | Google Summer of Code |

Known expected windows (mark as `expected`, never `confirmed`, until the live page says so): IAESTE nominations Dec-Feb; MBZUAI UGRIP last cycle Feb 28 (CGPA 3.5/4 or equivalent); KAUST VSRP rolling, apply 4-6 months ahead; GSoC contributor applications last cycle Mar 16-31; InstaDeep PFE windows historically closed in November; Hugging Face summer 2027 postings expected Nov-Dec 2026. Already passed or not applicable: Mitacs Globalink 2027 (Sept 16, 2026), JetBrains, DAAD RISE.

Implementation note: add a one-time importer that reads the sheet exported as CSV (the user downloads each tab) so no Google API credentials are needed.

## 11. Milestones with acceptance tests

Build in this order; each milestone must pass its tests before the next starts.

**M1 Foundation.** Electron + React shell, SQLite schema and migrations, settings page, tray, autostart.
Test: app starts, closing the window keeps the tray process alive, DB file is created, migrations are idempotent.

**M2 Adapters.** Greenhouse, Lever, Ashby, Arbeitnow, the free job APIs/feeds in section 5 item 7 (verify each live, drop any that fail or whose terms forbid use), generic careers-page and page-hash adapters, IMAP email-alert ingestion with parsers for Indeed and LinkedIn alert emails, manual entry. Fixture tests for each.
Test: each adapter parses its fixture into `RawItem[]`; a live smoke test passes for at least one real board per ATS; politeness limits respected.

**M3 Dedupe and storage.** Upsert by dedupe key, track `first_seen_at`/`last_seen_at`, mark `closed_at` when an item disappears.
Test: scanning the same fixture twice yields zero new rows; a removed posting gets `closed_at`.

**M4 Rules engine.** Gates (out lists, when, length, where you can work), fit parts, breakdown, verdicts, checks, GPA rule.
Test: a table of at least 30 labelled sample postings (apply / maybe / skip, and which are held by a check) all classified as labelled; changing a rule in Rules changes the result after re-score.

**M5 Deadline and reminder engine.** Date parser (EN/FR), confirmed vs expected, reminder schedule, follow-ups, snooze, page-change alerts.
Test (with an injectable clock): at T-30/14/7/2/0 exactly one reminder fires each; a reminder missed while the app was off fires on next start; marking a pipeline row Sent creates follow-ups at +7 and +14; a changed page hash raises exactly one alert.

**M6 Alerts.** Desktop notifications, Telegram bot, optional email and ntfy, quiet hours, test buttons.
Test: each channel's "send test" works; failures are logged and do not crash the scan; quiet hours defer rather than drop.

**M7 UI completion.** All pages in section 9, .ics export, CSV/JSON export, daily backup.
Test: every page loads with seed data; .ics imports into a calendar app; restoring a backup reproduces the same data.

**M8 Optional headless and hosting.** `cli scan|remind|export`, OS-scheduler instructions per platform, optional GitHub Actions workflow with Telegram alerts.
Test: `cli scan` runs with the app closed and writes a run row; the workflow dry-run succeeds.

**M9 Hardening and packaging.** Source-health alerts, heartbeat banner, run log UI, electron-builder installers, README.
Test: simulate a source returning empty three times, one "broken source" alert appears; the installer produces a working app on the user's OS.

## 12. Vibe-coding guardrails

- Never fail silently: every adapter error is logged to `runs` and shown in the UI.
- Validate all external data (zod) before it touches the DB.
- Time handling: store UTC ISO strings, convert for display, run reminder math in the user's timezone, and always inject the clock so tests are deterministic.
- Do not hardcode secrets or personal data in the repo.
- Commit after each milestone with the tests passing.
- When an adapter breaks because a site changed, fix the adapter and add the new HTML to `fixtures/` as a regression test.
