# PMO audit, stage A: making Vigía's answers ones that were checked

Findings V1 to V4 of the audit of 10 December 2026, reproduced on `main` at `8c3a990` (the audit looked at `b0d6b4b`;
the only change in between is the sign-in email) and fixed on this branch. Nothing here adds scope: the options, the
protected dates and the lead's approval work as before.

## What changed

- **V1, the limit of an option.** The hour shown used to come from the free time of whoever takes the work, and was
  not tried again as the start was put off. Now each option that keeps the date is assessed again, whole plan, at
  every working hour after `now` (`verifyWindows` in `apps/web/src/vigia.ts`), with the plan exactly as recorded and
  only the clock moved. The card shows the last block where the very same option (same work, people and hours) still
  kept the date, the first block where it no longer did, and why. The old figure is still worked out and is shown as
  what it is: an estimate that holds only if the rest of the work goes on as planned and is recorded.
- **V1, approving.** `approve` assesses again and answers `applied`, `gone` or `changed`. `changed` means the option
  is still there under the same name but with other hours, or an end more than an hour away: nothing is applied and
  the lead is asked to look again.
- **V2, starts kept on tasks.** A plan now records what a kept start means (`Plan.startKinds`): a must ("not
  before") or a wait declared flexible. A start typed in the grid is a must. A reorder lifts only flexible waits. A
  start with no record (every plan saved before this change) is kept where it is until somebody classifies it, in
  Vigía, under "Starts kept on tasks".
- **V3, one forecast.** The card names three dates: promised, by the links alone, and the forecast that fits changing
  nothing. A project gets no suggestion to end sooner while a delivery promised in it does not fit, or while somebody
  on it is asked for more than their day: the end by the links is not a base to gain from (`gainHolds`).
- **V4, missing data.** Work with hours left and nobody on it, or that the engine cannot place, is no longer "on
  time": the commitment asks for the missing fact, says who to ask and since when. A project with such a task, or
  with a task begun and no estimate of what is left, gets no suggestion.

## Limits, stated

- The check runs on whole hours in which somebody of the plan works, for at most 24 blocks. Past that the card says
  "at least until". A limit is never given to the minute.
- It stops at the first block where the option is gone. If it would work again later, that is not announced.
- "As recorded" is strict: time going by with nothing recorded eats the free hours of whoever is short. That is what
  the app really does an hour later, so it is what the card promises.
- Each block is a full assessment: about 8 ms on the worked case, so up to about 200 ms for a commitment whose window
  stays open for 24 blocks. Fine for small plans; not measured on large ones.
- The history does not record a start being classified.
- Suggestions that were shown before for a project with somebody overloaded (for instance "add Beto" on the worked
  case before the bad news) are gone on purpose.

## Tests

`apps/web/src/vigia-audit.test.ts`: 14 cases, one group per finding. Unit tests 172, type check, build and the 17
end-to-end flows pass. To see it without AWS: `npm run build && npm run preview -w @alinear/web`, then "See a promised
date saved in time" on the front page.
