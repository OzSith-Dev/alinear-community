# Submission: Amplify Your Ideas

Texts for the AWS Builder Center entry. Before publishing: replace `VIDEO_URL` and confirm the repository is public.

## Title

Alinear Community: plan projects against the hours your team really has

## Short description (under 512 characters)

Alinear Community is a free, open-source project planner that schedules from work, not from dates. You enter the hours
each task takes and who does it; an engine in the browser works out the dates from each person's real calendar. Vigía
watches promised dates: it warns while one can still be saved, and checks each way out on a copy of the plan before
you approve it, without promising more time than it checked. Built on AWS Amplify.

## Category

Workplace Efficiency

## Tags

`#workplace-efficiency`, `aws-amplify`, `hackathon`, `typescript`, `react`, `postgresql`, `open-source`

## Links

- Live app: https://alinear-community.amplify.app
- Source code: https://github.com/OzSith-Dev/alinear-community (AGPL-3.0)
- Demo video: VIDEO_URL

## Cover image

`docs/img/plan.png` (1600 × 900). Alternatives: `docs/img/tracking.png`, `docs/img/team-load.png`.

## Article

### Alinear Community: plan projects against the hours your team really has

*This is my entry for the AWS Amplify "Amplify Your Ideas" competition, in the Workplace Efficiency category.*

#### The problem

Every small team I have worked with plans the same way. Someone draws bars on a timeline, each project looks
reasonable, and three weeks later the same two people are expected in three places at once. Nobody lied. The tool
simply let it happen: it stores dates, and dates do not know that Ana is one person with eight hours a day.

The tools that do understand capacity tend to be heavy, expensive, or built for a full-time planner. A team lead with
two projects and five people does not have one. They have a spreadsheet and a feeling that December is going to hurt.

#### What I built

Alinear Community is a project planner that starts from the other end. You do not type dates. You type how many hours
a task needs and who does it. A scheduling engine works out when it can actually happen, from the working calendar,
public holidays, each person's time off, the share of their day you gave the task, and the tasks it has to wait for.

Around that engine the app answers the questions a team lead asks during a real week:

- **How fast can I get a plan in?** Describe the project in a sentence and a model on Amazon Bedrock drafts the
  phases, tasks, hours, people and dependencies. The engine schedules the draft before you see it, so the preview
  already says when it would end and whether it overloads anyone. Or paste rows from a spreadsheet, drag them into
  place, and draw a dependency by dragging from one bar to another.
- **Is anyone asked for more hours than they have?** The team load view shows every person, day by day, across all the
  projects of the plan, including people who work part of the week. The conflicts view turns the red cells into sentences: "Ana is asked for 16 hours on an 8 hour
  day, for 5 working days, across projects".
- **What can I do about it?** For each conflict the app tries the usual ways out on a copy of the plan (make one task
  wait for another, lower someone's share of the day, hand the task to someone else) and tells you what each would
  leave: how many conflicts, how many hours over capacity, and how many days the end date moves. Nothing changes until
  you press Apply.
- **Are we where we said we would be?** Tracking compares the hours the plan expected to be done by today with the
  hours actually earned, gives a schedule index per project, and lists the tasks behind. A baseline remembers the
  dates you committed to and shows the slip, in days and as a second bar in the Gantt chart.
- **Where did the hours go?** A time log per task and person, compared with the plan, with an efficiency figure.
- **What does the team say?** Each person gets a personal link, with no account, to see their own tasks and report
  hours, progress and problems. The lead answers in a conversation per task and decides which reports go into the plan.
- **Can I show this to someone?** A read-only link that works without an account, a calendar view, and the whole plan
  as an Excel workbook.
- **Can I still make the date I promised?** Vigía watches every promised date. On the worked case in the app, Ana
  says on Tuesday morning that a task needs 10 more hours. Vigía adds up what she still has to do before Friday
  against the hours she really has free: 16 against 10, six short. The timeline still says Wednesday; the first date
  that fits without changing anything is Monday. It offers two ways out that keep Friday, each worked out on a copy
  of the whole plan, and it never moves a protected commitment of another client to make room.

What Vigía does not do is promise more time than it checked. My first version said "decide before Wednesday at
11:00", worked out from the free hours of the person taking the work. An audit of the product moved the clock one
minute and the option was gone, because with nothing recorded the person who is short keeps losing free hours. Now
each way out is worked out again, whole plan, at every working hour after now, with only the clock moved. The card
says what it found: checked at 09:00, it works if you decide now; at the next hour checked, 10:00, it no longer does,
and why. The old figure is still shown, labelled as an estimate that holds only if the work goes on as planned and
is recorded. It is a less impressive sentence, and a true one. Approving checks again, and an option that expired or
changed is not applied.

What it deliberately does not do is fix the plan for you. Automatic leveling moves dates behind your back, and the
person who made the commitments finds out last. Alinear reports and simulates. The person in charge decides.

It is free, open source under the AGPL-3.0, works in English and Spanish, and can be tried without an account.

#### How it uses AWS Amplify

The whole application is an Amplify app: a React front end and the managed backend that Amplify provisions next
to it, with Postgres, sign-in and a data API. I built it with the Amplify skill of the AWS Agent Toolkit, which guided
the structure of the project, the migrations and the sign-in setup.

There is no API server for the plan. The scheduling engine is plain TypeScript with no dependencies, and it runs in
the browser: the sample plan recalculates in a few milliseconds on every keystroke, and each suggested way out is a
full recalculation of a copy of the plan. The browser talks to the Amplify backend directly. A plan is one row in one
table, with the plan itself as a JSON document.

The only server code is two small routes for what a browser cannot be trusted with. One sends a notice by email
through Amazon SES: it reads the plan with the caller's own session, so the same row level security applies. The
other asks Amazon Nova Lite, through the Bedrock Converse API, to draft a plan. Both record the request in a table
with the caller's session before doing anything, and a trigger there enforces the daily limit.

The model never touches a plan. Its answer is treated as untrusted text and cut down to a known shape, and because
small models are poor at arithmetic (asked for six weeks of work for four people, it answered with two), the model
only reports the duration it read and plain code scales the hours. Then the same engine that schedules everything
else runs on the draft. The AI proposes, the engine checks it against real capacity, and the person decides, which
is the rule the whole product follows.

#### The "aha" moment

My first design had a server. It had routes for tasks, routes for assignments, permission checks on each, and a queue
to keep them in order. Then I wrote the row level security policies for the Amplify backend and realized the server
had nothing left to do.

The policy says a row belongs to the user who created it, in one line of SQL. The publishable key shipped to the
browser grants only what the policies allow. The three-plans-per-account limit is a trigger in the same file. Two tabs
editing the same plan are handled with a version number in the `where` clause of the update. Everything a server would
have enforced lives in a few migration files I can read top to bottom. The only route I kept is the one that sends
email, and even its sending limits are a trigger.

Sharing by link was the test of that idea. A visitor has to read a row they do not own, and the tempting fix is a
policy that opens the table. Instead the table stays owner-only and one database function returns the single plan
whose unguessable token the visitor presents. Deploying it was one command: Amplify applied the new migration and
published the new build together, in about half a minute.

#### A tip

Put the table, its grants, the row level security switch and every policy in the same migration, and test them as two
different users before you deploy. The rules only need a role and a function that returns the current user, so they
can be rehearsed in an in-memory Postgres in seconds. I checked that a second user sees nothing, cannot update or
delete someone else's plan, cannot share someone else's plan, and that a stale save changes no rows. Finding a hole
there costs a minute. Finding it in production costs your users' trust.

A smaller one for Vite users: the backend address and publishable key arrive as build variables without the `VITE_`
prefix, so inline them with `define` in `vite.config.ts`.

#### What I learned, and what I would do differently

I learned to pick the shape of the data before the shape of the code. Storing a plan as one document felt like
cheating until I noticed that the schedule is always recalculated as a whole anyway. One document made saving, undo,
conflict detection between tabs, the baseline, the simulations and the offline mode all simple. The Excel export
follows the same taste: a workbook is a ZIP of XML, so a small writer of my own replaced a dependency.

I also learned to design for the free plan from the start. An unused backend is paused after a week, so the app treats
the cloud as optional: without it you still get the full planner, saved in your browser.

What I would do differently: I would write the conflicts view first. It is the reason the product exists, and I built
it after the grid and the Gantt chart, which meant discovering late which numbers people need to see to make a
decision. Next on the list are editing a shared plan together and more dependency types.

#### What it costs to run

The app runs on the AWS Amplify free plan: hosting, the managed Postgres, sign-in and the data API. The scheduling
work, the simulations and the Excel export are done by each visitor's browser, so more users do not mean more
compute. The server routes run only when someone sends a notice or asks for a draft. Amazon SES charges a fraction of
a cent per email, and a draft with Amazon Nova Lite costs about three hundredths of a cent: a thousand drafts are
roughly 25 cents, and each account is limited to ten a day.

#### About the code

Alinear Community is a new application, built and first published during this competition. One part is reused, and I
want to be exact about it: the scheduling engine, about 2,300 lines with its tests, is a library I wrote earlier for a
separate closed-source product, and its code is published here for the first time. It has no dependencies and no I/O;
it turns tasks, people and calendars into dates and conflicts.

Everything else, about 13,900 lines and roughly six in seven of the code, was written for this competition: the web
application with its grid and Gantt chart, the plan model, the simulated ways out of a conflict, tracking, the time
log, personal links and team reports, notices by email, drafts with AI, the database with its row level security and
the Amplify setup. The README has the breakdown by folder.

- Live app: https://alinear-community.amplify.app
- Source code: https://github.com/OzSith-Dev/alinear-community
- Demo video: VIDEO_URL
- Category: Workplace Efficiency
