# Submission: Amplify Your Ideas

Texts for the AWS Builder Center entry. Before publishing: replace `VIDEO_URL` and confirm the repository is public. The article below predates tracking,
baseline, suggested ways out, worked hours, calendar, Excel export and sharing by link: mention them.

## Title

Alinear Community: plan projects against the hours your team really has

## Short description (under 512 characters)

Alinear Community is a free, open-source project planner that schedules from work, not from dates. You enter the hours
each task takes and who does it; a scheduling engine running in the browser works out the dates from each person's real
calendar and shows who is over-allocated across all your projects, before it happens. It reports conflicts and never
moves your plan on its own. Built on AWS Amplify with no API server.

## Category

Workplace Efficiency

## Tags

`#workplace-efficiency`, `aws-amplify`, `hackathon`, `typescript`, `react`, `postgresql`, `open-source`

## Links

- Live app: https://alinear-community.amplify.app
- Source code: https://github.com/OzSith-Dev/alinear-community (AGPL-3.0)
- Demo video: VIDEO_URL

## Cover image

`docs/img/plan.png` (1600 × 900). Alternative with more color: `docs/img/team-load.png`.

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

Alinear Community is a small project planner that starts from the other end. You do not type dates. You type how many
hours a task needs and who does it. A scheduling engine works out when it can actually happen, from the working
calendar, public holidays, each person's time off, the share of their day you gave the task, and the tasks it has to
wait for.

Then it answers the question the bars on a timeline never answer: is anyone being asked for more hours than they have?
The team load view shows every person, day by day, across all the projects of the plan. The conflicts view turns the
red cells into sentences, such as "Ana is asked for 16 hours on an 8 hour day, for 5 working days, across projects",
with a link to each task involved.

What it deliberately does not do is fix the plan for you. Automatic leveling moves dates behind your back, and the
person who made the commitments finds out last. Alinear reports. The person in charge decides whether to make one task
wait, lower someone's share, hand the work over, or accept the overtime knowingly.

It is free, open source under the AGPL-3.0, works in English and Spanish, and can be tried without an account.

#### How it uses AWS Amplify

The whole application is an Amplify app: a static React front end and the managed backend that Amplify provisions next
to it, with Postgres, sign-in and a data API. I built it with the Amplify skill of the AWS Agent Toolkit, which guided
the structure of the project, the migration and the sign-in setup.

There is no API server. The scheduling engine is plain TypeScript with no dependencies, and it runs in the browser: the
sample plan recalculates in a few milliseconds on every keystroke. The browser talks to the Amplify backend directly.
A plan is one row in one table, with the plan itself as a JSON document.

#### The "aha" moment

My first design had a server. It had routes for tasks, routes for assignments, permission checks on each, and a queue
to keep them in order. Then I wrote the row level security policies for the Amplify backend and realized the server
had nothing left to do.

The policy says a row belongs to the user who created it, in one line of SQL. The publishable key shipped to the
browser grants only what the policies allow. The three-plans-per-account limit is a trigger in the same file. Two tabs
editing the same plan are handled with a version number in the `where` clause of the update. Everything a server would
have enforced now lives in a single migration file of about fifty lines that I can read top to bottom, and the app has
one less thing to deploy, monitor and pay for.

#### A tip

Put the table, its grants, the row level security switch and every policy in the same migration, and test them as two
different users before you deploy. The rules only need a role and a function that returns the current user, so they
can be rehearsed in an in-memory Postgres in seconds. I checked that a second user sees nothing, cannot update or
delete someone else's plan, cannot insert a plan in someone else's name, and that a stale save changes no rows. Finding
a hole there costs a minute. Finding it in production costs your users' trust.

A smaller one for Vite users: the backend address and publishable key arrive as build variables without the `VITE_`
prefix, so inline them with `define` in `vite.config.ts`.

#### What I learned, and what I would do differently

I learned to pick the shape of the data before the shape of the code. Storing a plan as one document felt like
cheating until I noticed that the schedule is always recalculated as a whole anyway. One document made saving, undo,
conflict detection between tabs and the offline mode all trivial.

I also learned to design for the free plan from the start. An unused backend is paused after a week, so the app treats
the cloud as optional: without it you still get the full planner, saved in your browser.

What I would do differently: I would write the conflicts view first. It is the reason the product exists, and I built
it after the grid and the Gantt chart, which meant discovering late which numbers people need to see to make a
decision. Next on the list are sharing a plan with a teammate, more dependency types and per-person calendars.

#### What it costs to run

The app runs on the AWS Amplify free plan: static hosting, the managed Postgres, sign-in and the data API, at $0 per
month at this scale. There is no server process to keep alive and no build minutes beyond the deploy itself. The
scheduling work is done by each visitor's browser, so more users do not mean more compute.

#### About the code

The scheduling engine was first written by me for a separate commercial product and is published here for the first
time. The web application, the data model, the database and the Amplify setup were written for this competition.

- Live app: https://alinear-community.amplify.app
- Source code: https://github.com/OzSith-Dev/alinear-community
- Demo video: VIDEO_URL
- Category: Workplace Efficiency
