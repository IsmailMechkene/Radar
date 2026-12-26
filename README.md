<div align="center">

<img src="resources/icon.png" width="96" alt="">

# Radar

**Find internships abroad that are open to you.**

Radar reads open job feeds, job search APIs and the company boards you pick, drops what does not
fit you, and explains the score of everything it keeps, including whether you could work there.

[**Download for Windows**](https://github.com/IsmailMechkene/Radar/releases/latest) · [Guide](docs/guide.md) · [Report a problem](https://github.com/IsmailMechkene/Radar/issues)

</div>

![The Opportunities page: internships ranked by score, with the reasons under each title](docs/images/opportunities.png)

## Why

If you study in one country and want an internship in another, most listings waste your time. The
role is senior, the dates are wrong, or the last paragraph says "we do not sponsor visas". Radar
reads that paragraph for you.

It is free, has no account and no server, and keeps your data encrypted on your own computer.

## What it does

- **Asks a few questions once:** internships or jobs, your field, where you live, where you want to
  go, and when you are free.
- **Searches in the background:** company boards from startups to big tech, plus InternRadar,
  Himalayas and Arbeitnow, across Europe, North America and the Middle East, and remote roles open
  to your country.
- **Reads the visa wording:** a posting that refuses to sponsor is hidden, one that helps scores
  higher, and one that says nothing is marked as unclear.
- **Finds deadlines** in English and French text, and reminds you before they pass.
- **Tracks your applications:** a pipeline from "not started" to "offer", follow-up reminders and
  email drafts. Radar never sends or applies for you.

## Every score is explained

The score is out of 100 and comes from plain rules, not from an AI: role, whether you can work
there, dates, length, skills and extras. Open a posting to see each part, and change any rule on the
Rules page with a live preview of your own list.

| A posting                                                                                                        | The rules                                                                          |
| ---------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| ![A posting's score broken down into role, work rights, skills, extras, dates and length](docs/images/score.png) | ![The Rules page with a live preview of re-scored postings](docs/images/rules.png) |

## Install

1. Download `Radar-Setup-<version>.exe` from the
   [latest release](https://github.com/IsmailMechkene/Radar/releases/latest).
2. Run it. The installer is not signed, so Windows may show a blue warning: click **More info**, then
   **Run anyway**. It needs no administrator rights.
3. Choose a password and **save the recovery key**. Without one of the two, your data cannot be
   opened again.
4. Answer the questions and let the first scan run. It takes several minutes; results appear as they
   come in.

Closing the window keeps Radar in the tray. From 0.1.2 on, Radar updates itself: a new version
downloads in the background and installs when you quit Radar, or right away from the notification or
the tray menu. Your data stays. Uninstalling keeps your data too: delete `%APPDATA%\radar` to remove it.

## Good to know

Radar is an early version, built by a student for their own search.

- The installer is for 64-bit Windows. On macOS and Linux it has only been set up to run from source
  and is untested.
- The fields it knows are technical: AI and data, software, web and mobile, cloud, cybersecurity,
  embedded and robotics.
- It does not read LinkedIn, Indeed or Glassdoor, because their terms do not allow it.
- A score is a guide, not legal advice. Check the visa rules and the posting before you apply.
- The starting rules were written for one software student: the skills, the languages (English, French
  and Arabic) and how easy each country is. Look through **Rules** once and make them yours.

## Privacy

Radar only contacts the job sites it reads. It says who it is, respects `robots.txt` and waits at
least a second between requests to the same site. The optional **Radar Copilot**, off by default,
sends postings and your CV to Claude through your own Claude Code; nothing else leaves your
computer. Details: [Security and privacy](docs/guide.md#security-and-privacy).

## Run it from source

You need Node.js 22 or newer.

```sh
npm install
npm run dev
```

An empty Opportunities page then offers **Load sample data**, so you can look around before a scan.
This version uses the same data as an installed Radar, and only one of them can run at a time.

```sh
npm test           # unit tests
npm run typecheck
npm run lint
npm run shot       # screenshots of the app next to the design, saved to shots/
npm run icons      # redraw the app, tray and page icons
npm run dist       # Windows installer in release/
```

Built with Electron, React, TypeScript, Tailwind CSS and encrypted SQLite. The search and scoring
code in `src/core` runs without Electron, so `npm run scan` works from a terminal or a scheduler.

- [docs/guide.md](docs/guide.md): how every part works, with the command-line options
- [SPEC.md](SPEC.md): what Radar is meant to do and why
- [DESIGN.md](DESIGN.md): colors, type and components
- [docs/source-spike.md](docs/source-spike.md): what each job source offers and allows

To publish a version, set it in `package.json`, add `docs/releases/v<version>.md` and push the tag
`v<version>`: GitHub builds the installer and makes the release.
