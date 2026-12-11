# Vigía: the question that changes the plan

Some things a plan waits for are decided by somebody else: a client approves a design before a moment, or after it.
Vigía does not guess. It tries both answers with the same scheduling engine, each on a copy of the plan, and asks
only when the two answers lead to different recommendations for the promised date.

## The rule

- A question (`Plan.questions`, see `PlanQuestion` in `apps/web/src/model.ts`) ties a promised date to something
  awaited (a task or a milestone) and to two moments: `threshold` ("before": it happens by then at the latest) and
  `otherwise` ("after": the moment it is simulated at when it does not, such as the client's next review).
- Each answer is a copy of the plan in which the awaited task cannot start before that moment, as a must. The copy
  is assessed like any other commitment (`assess` in `vigia.ts`): hours left against free hours, the links, the
  ways out and until when they work.
- The recommendation of each answer is one of: keep the plan, approve the first way out that keeps the date, or tell
  the first date that works. **Vigía asks only when the two differ.** Two answers that both keep the plan are the
  same recommendation even if the work ends at different moments within the date.
- Until there is an answer the promised date is shown as conditional, with the viable date and the reason of each
  answer. An answer can be tried and taken back on the screen as often as wanted: nothing is written to the plan.
- Trying an answer is not having it. While one is tried, only its scenario shows its result, named as hypothetical;
  the promised date in the header of the card stays conditional, whichever answer is tried, until the question is
  closed.
- A question is closed when the awaited task is marked as done or its commitment is removed.

## Adding a question

In the Vigía tab, "Add a question that changes the plan" (shown to whoever can edit the plan, once a date is
promised). The form asks for the promised date it may change, the task or milestone awaited (only what is not done
yet; never a section), the wording (optional: left empty, it is worded from the task in the reader's language) and
the two moments, "yes, by" and "no, simulated at", the second later than the first. What is wrong is named one thing
at a time and nothing is saved until all of it holds. The same promised date cannot ask twice about the same task.

Saving is a change of the plan like any other (`addQuestion` in `model.ts`): it is saved with the plan, can be
undone and is told in the history. A plan saved before questions existed simply gains the `questions` field. A
question is removed with its own button, or goes with its promised date or with the task it waits for.

## The worked case (invented data)

Tuesday 12 January 2027, 09:00. "Friday delivery" is promised for Friday at 16:00. Ana builds the screens (20 h) and
runs the acceptance tests (6 h) once the client approves the design.

| Answer | Simulated at | Hours | Viable date changing nothing | Recommendation |
| --- | --- | --- | --- | --- |
| Yes, before Tuesday 14:00 | Tue 14:00 | 26 h to do, 26 h free | Fri 16:00 (the promised one) | keep the plan |
| No, after | Wed 14:00 | 26 h to do, 18 h free: 8 h short | Mon 18 Jan, 18:00 | add Beto with 8 h of the build to keep Friday |

The recommendations differ, so Vigía asks. With 12 h and 4 h of work instead, both answers keep the plan and
nothing is asked.

```bash
npm run demo:question
```

In the app: Vigía tab, with no promised dates, "Example: the question that changes the plan".

## Tests

`apps/web/src/vigia-question.test.ts` VQ-01..VQ-09 (both answers, the case where the recommendation is the same,
repeating without changing the plan, closing the question) and `e2e/vigia-question.e2e.ts` in the browser.
The form: `apps/web/src/vigia-question-form.test.ts` VQF-01..VQF-08 and `e2e/vigia-question-form.e2e.ts` (create,
cancel, each validation, kept after a reload, both answers tried with the date still conditional, removal and undo,
English, the read-only view).

## Open points

- A question cannot be edited once saved: it is removed and added again.
- "After" is one moment given with the question, not a range.
- The answer tried is not recorded: once the real answer arrives, the lead moves the awaited task or marks it done.
- The hourly notices do not mention open questions.
