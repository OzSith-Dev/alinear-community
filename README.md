# Alinear Community

Plan projects in person-hours against each person's real capacity, and see over-allocation before it happens.

Most planning tools let you assign the same person to two projects in the same week and say nothing. Alinear Community
treats a person's working hours as the scarce thing they are: every task is an amount of work (hours), every person has
a calendar, and the schedule is whatever fits. When it does not fit, the app tells you who, when and by how much, across
all the projects of the plan. It never moves your plan on its own. You decide.

**Live app: https://alinear-community.amplify.app** (try it without an account, or create one)

![Plan view: task grid and Gantt chart](docs/img/plan.png)

## What it does

- **Task grid and Gantt chart.** Type tasks, hours, people and predecessors like in a spreadsheet. Sections, subtasks,
  milestones, progress, undo and redo.
- **Fast entry.** Paste rows copied from a spreadsheet (name, hours, people), drag a row to move it or to put it
  inside a section, and drag from the end of a bar to another bar to make it wait.
- **Scheduling from work, not from dates.** You say how many hours a task takes and who does it. Start and finish come
  from the working calendar, time off, each person's share of the day and the tasks it waits for.
- **Team load across projects.** A day-by-day heat map of hours asked against hours available, per person, over every
  project in the plan.
- **Part-time people.** Each person can have their own working days and hours per day, inside the plan's week.
  Time off carries its reason.
- **Team progress.** Each person gets a personal link, with no account, to see their own tasks and report hours
  worked, progress and problems. The lead reads the reports, answers in a conversation per task and decides which
  ones go into the plan. Nothing a team member sends changes the plan by itself.
- **Notices by email.** With a person's email on file, one button opens your mail program with their late, current
  and coming tasks and their personal link already written. The app itself sends no email.
- **Conflicts, reported and never auto-fixed.** Over-allocations are grouped into periods ("Ana is asked for 16 h on an
  8 h day, 5 working days, 28 h over capacity") with links to the tasks involved.
- **Suggested ways out.** For each conflict the app tries, on a copy of the plan, making a task wait, lowering a
  share of the day or handing the task over, and shows what each would do to the conflicts and to the end date.
  Nothing changes until you apply one.
- **Tracking and baseline.** Expected against real progress in hours, a schedule index, hours efficiency from the
  time log, tasks behind, and the slip against the dates you committed to.
- **Worked hours.** Log hours per task and person, compare them with the plan, export to CSV.
- **Calendar and Excel.** A month view of who works on what, and the whole plan as an .xlsx workbook written by a
  small built-in writer with no dependencies.
- **Read-only sharing by link**, revocable, for people without an account.
- **Working week and holidays.** Daily hours, lunch break, a shorter Friday, and Chilean public holidays (optional).
- **English and Spanish**, light and dark themes.
- **Accounts are optional.** Without one, the plan stays in your browser. With one, plans are saved in the cloud and
  only you can read them. A forgotten password is recovered by an emailed link.
- **Works on a phone**, for checking the plan and the conflicts away from the desk.

| Team load | Conflicts |
|---|---|
| ![Team load heat map](docs/img/team-load.png) | ![Conflict list](docs/img/conflicts.png) |

### Limits of this edition

One person per account, 3 plans per account, 3 projects per plan, 200 tasks per plan, 20 people per plan, one working
week per plan (people can work part of it, not outside it), 1,000 time entries per plan, 2,000 team messages per plan. Dependencies are finish-to-start.

## How it is built

```
apps/web              React 19 + Vite. The whole app: grid, Gantt, team load, conflicts.
packages/scheduling   The scheduling engine. TypeScript, no dependencies, no I/O.
migrations/           The database: three tables, their grants and their row level security policies.
amplify.jsonc         AWS Amplify app: static build + managed backend (Postgres, sign-in, Data API).
```

There is no API server. The schedule is recalculated in the browser on every change (the sample plan takes a few
milliseconds), and the browser talks to the AWS Amplify backend directly:

- **Sign-in** is the backend's email and password sign-in.
- **Storage** is one Postgres table, `plans`, with one row per plan and the plan itself as a JSON document, plus
  two small tables for personal links and team messages.
- **Authorization** is row level security: each policy compares the row's `owner_id` with the signed-in user. The key
  shipped in the browser bundle is a publishable key; it grants nothing beyond what those policies allow.
- **Concurrent edits** (two tabs, two devices) are caught with a version number: a save only succeeds if the row still
  has the version this tab loaded.
- **The 3-plans limit** is a trigger in the same migration, so it holds even for a client that skips the app.
- **Sharing by link** lets a visitor read a row they do not own. The table stays owner-only; a single database
  function returns the plan whose unguessable token the visitor presents, and nothing else.
- **Team progress** works the same way. A team member never touches a table: three functions answer only for the
  personal link they hold (their plan without the team's emails, their conversation, and a report on a task that is
  assigned to them). The owner can mark a report as taken but cannot rewrite what the person sent.

The engine works in whole minutes and local dates, never floating-point hours or time-zone-shifted days. A person's
capacity on a day is their calendar, minus time off, times their share of the day on that assignment. A section adds up
its subtasks without counting work twice. A milestone has no work and no duration.

## Run it locally

Requires Node.js 24 or later.

```bash
npm install
npm run dev          # http://localhost:5173, local mode: the plan is stored in the browser
npm test             # engine and plan-model tests (Vitest)
npm run typecheck
npm run build        # production build in apps/web/dist
npm run test:e2e     # browser tests of the built app (once: npx playwright install chromium)
npm run demo:engine  # the engine on its acceptance cases, in the terminal
```

Without a backend the app runs in local mode, which is the full product minus accounts. To run with the backend
(sign-in and cloud saving) on your machine or in your own AWS account, see [docs/deploy.md](docs/deploy.md).

## Origin and license

The scheduling engine in `packages/scheduling` was first written by the same author for Alinear PM, a separate
commercial product, and is published here for the first time. Everything else in this repository (the web app, the plan
model, the database and the AWS Amplify setup) was written for this edition. Comments and messages inside the engine
are in Spanish; the rest of the code and the documentation are in English.

Third-party dependencies and their licenses are listed in [docs/dependencies.md](docs/dependencies.md).

Licensed under the [GNU Affero General Public License v3.0](LICENSE).
