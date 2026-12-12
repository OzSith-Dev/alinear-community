# Alinear Community

Plan projects in person-hours against each person's real capacity, and see over-allocation before it happens.

Most planning tools let you assign the same person to two projects in the same week and say nothing. Alinear Community
treats a person's working hours as the scarce thing they are: every task is an amount of work (hours), every person has
a calendar, and the schedule is whatever fits. When it does not fit, the app tells you who, when and by how much, across
all the projects of the plan. It never moves your plan on its own. You decide.

**Live app: https://alinear-community.amplify.app** (try it without an account, or create one)

![Plan view: task grid and Gantt chart](docs/img/plan.png)

## What it does

- **Task grid and Gantt chart.** Type tasks, hours, people and predecessors like in a spreadsheet. The sheet shows
  each row's actions, a tick to work on several rows at once, marks (done, over capacity, waiting for a date), the
  name as a tree that folds, people as tags, duration in working days, start and finish with the time, and progress. Sections, subtasks,
  milestones, progress, undo and redo.
- **Editable dates, shares and warnings.** Hours, start and finish can be typed, and the rest follows at once: duration is worked out from the hours and
  from who is on the task (two people at full time do eight hours in half a day), a start holds the task until that
  moment, a finish sets the hours that fit. The hours of a task with several people go to whoever is there to do
  them, so it does not wait for somebody on leave; a person who is off on the days of a task is reported. Each person on a task carries the
  share of their day they give to it (`Ana 50%`): with less than 100% the task takes longer, and two half-day tasks
  fit side by side. The green plus lists the team with the hours each person has free over the project and how much
  of them the project takes. Whatever does not hold together is reported on its row and in a strip above the sheet:
  a start its predecessors do not allow, a task that cannot be placed, a person asked for more than their day
  because tasks overlap. Nothing is fixed by itself.
- **One task after another, or in parallel.** In a new plan a task waits by default for the previous row given to the
  same person, so nobody is planned on two things at once. To work in parallel, give the task to another person (it
  moves to that person's own order) or change its predecessors, written as in Microsoft Project: the row, the kind
  of link and a lag (`3`, `3SS` to start together, `3FS+2d`, `4FF-4h`; in Spanish `FC`, `CC`, `FF`, `CF`). Typing
  `auto` goes back to the person's order; the switch is in Settings and is off in plans made before it existed.
  Vigía uses the same rule: handing a task to someone free takes it out of the first person's order, and it suggests
  that when it ends a project sooner. See [docs/parallel-work.md](docs/parallel-work.md).
- **A first draft with AI.** Describe the project in a sentence ("move the ERP to the cloud with 4 people in 6
  weeks") and a model on Amazon Bedrock proposes phases, tasks, hours, people and dependencies. The engine schedules
  the draft before you see it, so the preview already says when it would end and whether it asks anyone for more
  hours than they have. Nothing is created until you accept. Needs an account; 10 drafts a day.
- **Vigía: "you are still in time".** Tie a promised date to a task or a section and say how many hours each task
  still needs (an estimate, never worked hours subtracted from the plan). Vigía compares, per person, the hours
  needed with the free hours before the date. If they do not fit it says by how many, the first date that would
  work, and the ways out: who could take which task, or who with the same profile could be added to take the hours
  that are missing. For each way out it shows until when it was checked to work (the whole plan worked out again at
  every working hour, with only the clock moved, up to 24 hours), the next hour checked where it no longer does and
  why, and, labelled as an estimate, until when it would work if the rest of the work goes on as planned. Approving
  checks again and applies nothing that expired or changed. A start typed on a task is a "not before" and is never
  brought forward; only a wait declared flexible is. Work with hours and nobody on it asks for the missing fact
  instead of saying "on time". It can also plan the work of whoever is short
  again, one task after another: what waits for them follows, and it shows which promised dates and which project
  ends move, and to when. Apart from the warnings, Vigía suggests how to deliver sooner and compares two
  ways for each project: add a free person with the profile of a task, or start earlier, with the same team, work
  that waits for a date (links between tasks are never loosened). Each shows the end before and after, the time
  gained, who and what changes and what it does to other promised dates; on the same day, the one that asks for
  fewer extra hours is recommended. Nothing is suggested that overloads anyone on any day, touches a protected
  commitment or puts a kept date at risk. See [docs/vigia-deliver-sooner.md](docs/vigia-deliver-sooner.md).
  Commitments marked as protected are never moved by an option. "Can I promise this date?" answers on a copy of the
  plan and saves nothing. Approving an option checks the plan again before changing it. With an account, the same
  check runs every hour with the browser closed and leaves a notice in "My plans", once per piece of news.
- **A history of every plan.** Each save records who changed what (hours, people, order, dates) and what it did to
  the end date and the conflicts, so the evolution of the plan can be read back. A plan is renamed where its name
  is shown, with a pencil.
- **A one-minute tour.** A first visit without an account opens the sample plan with a short walk through it: hours
  instead of dates, the team's load, conflicts in words and ways out you apply yourself. The compass button brings it
  back.
- **Fast entry.** Paste rows copied from a spreadsheet (name, hours, people), drag a row to move it or to put it
  inside a section, and drag from the end of a bar to another bar to make it wait.
- **Scheduling from work, not from dates.** You say how many hours a task takes and who does it. Start and finish come
  from the working calendar, time off, each person's share of the day and the tasks it waits for.
- **The team, made once in Settings.** People with a profile (project lead, developer, QA analyst), an email, time
  off with its reason, and their own working hours.
- **Working hours and shifts per person.** Day by day, a person follows the plan's hours, a shift (morning,
  afternoon, a night shift that ends the next day) or their own ranges, also on days the plan does not work and,
  if you say so, on public holidays. The schedule is worked out with exactly those hours.
- **Assignment of the team to each project.** How many hours a day of each person are set aside for a project, by
  person and by profile, against the hours planned there. Asking for more than was set aside, or setting aside more
  than the person's day across projects, is reported; nothing is moved.
- **Team load across projects.** A day-by-day heat map of hours asked against hours available, per person, over every
  project in the plan.
- **Team progress.** Each person gets a personal link, with no account, to see their own tasks and report hours
  worked, progress and problems. The lead reads the reports, answers in a conversation per task and decides which
  ones go into the plan. Nothing a team member sends changes the plan by itself.
- **Notices by email.** With a person's email on file, one button emails them their late, current and coming tasks
  and their personal link, through Amazon SES, with your address as the reply-to. Up to 30 notices a day per account
  and 3 per address. Where the mail server is not set up (local mode, your own deployment without SES) the same
  button opens your mail program with the message already written.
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
- **English and Spanish**, and four themes (light, light grey, dark grey, black) chosen from the user menu.
- **Accounts are optional.** Without one, the plan stays in your browser. With one, plans are saved in the cloud and
  only you can read them. A forgotten password is recovered by an emailed link.
- **Works on a phone**, for checking the plan and the conflicts away from the desk.

| Team load | Conflicts |
|---|---|
| ![Team load heat map](docs/img/team-load.png) | ![Conflict list](docs/img/conflicts.png) |

### Limits of this edition

One person per account, 3 plans per account, 3 projects per plan, 200 tasks per plan, 20 people per plan, one working
week per plan (each person can have their own hours on top), 12 shifts and 20 profiles per plan, 1,000 time entries per plan, 2,000 team messages per plan. Dependencies are finish-to-start.

## How it is built

```
apps/web              React 19 + Vite. The whole app: grid, Gantt, team load, conflicts.
apps/api              A small Node.js server for what a browser must not do: email, calling the model, the hourly check.
packages/scheduling   The scheduling engine. TypeScript, no dependencies, no I/O.
migrations/           The database: seven tables, their grants and their row level security policies.
amplify.jsonc         AWS Amplify app: static build, the /api server and the managed backend (Postgres, sign-in, Data API).
```

There is no API server between the app and its data. The schedule is recalculated in the browser on every change (the
sample plan takes a few milliseconds), and the browser talks to the AWS Amplify backend directly:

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

A browser must not send email or hold permission to call a model, so those two things are the only server code
(`apps/api`, under `/api`). Notices by email:

- The browser names a plan and people, and sends the user's session token. Nothing it sends becomes the message.
- The server reads the plan from the backend **with that token**, so row level security answers only to the plan's
  owner. It runs the same engine and builds the notice itself, escaping everything that was typed into the plan.
- Before sending, it records the notice in the `notices` table with the user's session. A trigger there refuses the
  row past 30 notices a day per account or 3 per address, so the limits hold however the endpoint is called.
- It needs three settings: `MAIL_FROM` (an address of a domain verified in Amazon SES), `PUBLIC_URL` (the site's
  address, for the personal links) and an environment role allowed to call `ses:SendEmail` for that identity.
  Without them `/api/health` answers `{"mail": false}` and the app falls back to the mail program.

Drafts with AI:

- The browser sends the description and the session token. The server first records the request in `ai_drafts` with
  that token: this proves the session, and a trigger refuses the row past 10 drafts a day. Only the length of the
  description is stored, never its text.
- The model (Amazon Nova Lite through the Bedrock Converse API) is told to answer with JSON and to treat the
  description as data, not as instructions. Its answer is still untrusted: `apps/web/src/draft.ts` keeps only what
  fits a known shape and its limits, on the server and again in the browser.
- Small models are poor at arithmetic, so the model only says how many weeks the request gave and the code scales
  the hours to fit them. The plan is then built with the same functions the grid uses and scheduled by the engine.
- It needs `AI_MODEL` (a Bedrock model id, such as `amazon.nova-lite-v1:0`) and an environment role allowed to call
  `bedrock:InvokeModel` on that model. Without them the button does not appear.

Vigía's hourly check:

- The calculation is plain TypeScript shared by the browser and the server (`apps/web/src/vigia.ts`,
  `vigia-alerts.ts`). It forecasts on a copy of the plan with the same engine; nothing is rescheduled by itself.
- AWS Amplify has no scheduled jobs, so an Amazon EventBridge rule (`rate(1 hour)`) calls `POST /api/vigia/check`
  through an API destination. The server answers only to the secret in the `x-vigia-key` header
  (`VIGIA_CRON_KEY`, at least 24 characters, compared in constant time).
- No user is present, so the server reads the saved plans as the environment's own role (signed requests, no stored
  database key) and writes each notice under the owner of its plan. Row level security on `vigia_alerts` lets each
  account read only its own.
- There is at most one notice per commitment. It is marked as new again only when the news changes (the status, the
  promised date or the recommended way out); moving figures are updated silently.
- Without `VIGIA_CRON_KEY` the endpoint is off and `/api/health` answers `{"vigia": false}`; the Vigía tab still
  works and notices are written when you save.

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
npm run build        # production build: the site in apps/web/dist, the server in apps/api/dist
npm run dev:api      # the mail server on http://127.0.0.1:3001 (MAIL_DRY_RUN=1 prints notices instead of sending)
npm run test:e2e     # browser tests of the built app (once: npx playwright install chromium)
npm run demo:engine  # the engine on its acceptance cases, in the terminal
npm run demo:vigia   # Vigía on its worked case: the gap, the ways out and the last moment to decide
npm run demo:gains   # Vigía's suggestions to deliver sooner on their worked case: add a person or reorder
npm run demo:question   # Vigía's question that changes the plan: both answers of a client's approval, tried on copies
```

Without a backend the app runs in local mode, which is the full product minus accounts. To run with the backend
(sign-in and cloud saving) on your machine or in your own AWS account, see [docs/deploy.md](docs/deploy.md).

## Cómo correr en local

Esta sección repite en español los pasos de [Run it locally](#run-it-locally) y agrega las variables que usa cada
parte. Todo sale de `package.json`, `amplify.jsonc`, los archivos `vite.config.ts` y [docs/deploy.md](docs/deploy.md).

### Requisitos

- Node.js 24 o superior (`engines` en `package.json`) y npm, que instala los espacios de trabajo `apps/*` y
  `packages/*`.
- Solo para el backend local (inicio de sesión y guardado en la nube): Docker y la AWS CLI con los comandos
  `amplifygen3`, con sesión iniciada.
- Solo para las pruebas de navegador: Chromium de Playwright (`npx playwright install chromium`, una vez).

### Instalación

```bash
npm install          # o npm ci, como hace la integración continua
```

### Arranque

```bash
npm run dev          # la app web en http://localhost:5173, en modo local: el plan se guarda en el navegador
```

Sin backend la app corre en modo local, que es el producto completo sin cuentas. No necesita ninguna variable.

Para el servidor de `apps/api` (avisos por correo, borradores con IA y la revisión horaria de Vigía):

```bash
npm run dev:api      # compila apps/api y lo levanta en http://127.0.0.1:3001
```

Para correr con el backend en tu equipo (inicio de sesión y planes en la nube):

```bash
aws amplifygen3 local run
```

Ese comando levanta el backend en Docker, aplica las migraciones de `migrations/` y arranca la app web con las dos
variables del backend ya definidas.

### Variables

Este repositorio no trae un archivo `.env.example`; los nombres siguientes salen del código. Ninguna es necesaria para
el modo local.

| Variable | Dónde se usa | Para qué |
|---|---|---|
| `AMPLIFY_BACKEND_URL` | `apps/web` (al compilar) y `apps/api` | Dirección del backend. Sin ella, la web corre en modo local. |
| `AMPLIFY_BACKEND_PUBLISHABLE_KEY` | `apps/web` (al compilar) y `apps/api` | Clave publicable del backend (pública por diseño). |
| `MAIL_FROM` | `apps/api` | Remitente de los avisos, de un dominio verificado en Amazon SES. |
| `PUBLIC_URL` | `apps/api` | Dirección del sitio, para los enlaces personales de los avisos. |
| `MAIL_DRY_RUN` | `apps/api` | Con `1`, imprime los avisos en vez de enviarlos. |
| `AI_MODEL` | `apps/api` | Id del modelo de Amazon Bedrock para los borradores con IA. Sin ella, el botón no aparece. |
| `VIGIA_CRON_KEY` | `apps/api` | Secreto de la revisión horaria de Vigía (mínimo 24 caracteres). Sin ella, el endpoint queda apagado. |
| `PORT` y `HOST` | `apps/api` | Puerto y dirección donde escucha el servidor (por defecto `3001` y `127.0.0.1`). |
| `SMTP_USERNAME` y `SMTP_PASSWORD` | `amplify.jsonc` | Secretos de los entornos `preview` y `production` en AWS, para los correos de inicio de sesión. No se usan en local. |

El envío por SES y las llamadas a Bedrock usan además un rol de AWS con permiso para `ses:SendEmail` y
`bedrock:InvokeModel`. Cómo se entregan esas credenciales al correr `apps/api` en tu equipo (perfil de la AWS CLI u
otro medio) no está documentado en el repositorio: queda pendiente.

### Pruebas

```bash
npm test             # pruebas del motor y del modelo del plan (Vitest)
npm run typecheck    # revisión de tipos de todos los espacios de trabajo
npm run build        # compilación: el sitio en apps/web/dist y el servidor en apps/api/dist
npm run test:e2e     # pruebas de navegador sobre la app compilada en modo local (requiere npm run build antes)
```

Las pruebas de navegador levantan la app compilada en el puerto 4317 (`playwright.config.ts`). Para ver el motor y
Vigía en la terminal están `npm run demo:engine`, `npm run demo:vigia`, `npm run demo:gains` y
`npm run demo:question`.

## Origin and license

Alinear Community is a new application: it was first published in December 2026, and this repository's history starts
there. One part of it is reused, and this is exactly which:

| Part | Where | Size | Origin |
|---|---|---|---|
| Scheduling engine | `packages/scheduling` | about 2,300 lines with its tests | Written earlier by the same author for Alinear PM, a separate closed-source product. Its code is published here for the first time. |
| Everything else | `apps/web`, `apps/api`, `migrations`, `e2e` | about 6,800 lines | Written for this edition. |

So roughly a quarter of the code is the reused engine: a library with no dependencies and no I/O that turns tasks,
people and calendars into dates and conflicts. What makes it a product was built here: the plan model and its grid and
Gantt chart, the simulated ways out of a conflict, tracking and baseline, the time log, personal links and team
reports, notices by email, drafts with AI, sharing, the Excel writer, the database with its row level security, and
the AWS Amplify setup. None of the application code, screens or database of Alinear PM is used.

Comments and messages inside the engine are in Spanish; the rest of the code and the documentation are in English.

Third-party dependencies and their licenses are listed in [docs/dependencies.md](docs/dependencies.md).

Licensed under the [GNU Affero General Public License v3.0](LICENSE).
