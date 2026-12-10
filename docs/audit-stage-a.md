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
- Measured on the largest plan this edition allows (3 projects, 198 rows, 180 tasks, 20 people, 120 links, 12
  promised dates, 71 kB; `apps/web/src/vigia-scale.test.ts`), one cold run in this container: opening the Vigía tab
  takes about 2.6 s (it was about 6.3 s on `main` before this change, measured the same way). The windows add about
  0.6 s of that; each block checked costs about 65 ms there, so a window that stays open for all 24 blocks could add
  about 1.6 s to one commitment. On the worked case a full assessment is about 8 ms.
- That work now runs in a web worker (`apps/web/src/vigia.worker.ts`, `vigia-client.ts`), started for each version
  of the plan and stopped as soon as a newer one arrives. On the plan of 180 tasks, in the browser test, another tab
  opened in about 350 ms while Vigía was still working, and the longest main-thread task meanwhile was about 160 ms.
- While it works, the last answer stays on screen, faded and marked as from before the change, and its buttons are
  off. An answer is shown as current only for the plan object and clock it was worked out for.
- At a click, the clock is read then (the real time to the minute; only a demonstration plan has a simulated clock)
  and only the option seen is checked again on the plan as it is: about 120 ms on the large plan, on the main thread,
  because that check is the one that decides.
- The history does not record a start being classified.
- Suggestions that were shown before for a project with somebody overloaded (for instance "add Beto" on the worked
  case before the bad news) are gone on purpose.

## Validation asked for before merging (10 Dec 2026)

- **Adding Beto on the rescue case** (`VA-B1`): before, the portal ends by the links on Tuesday 16:00 with Ana asked
  for 10 h over her Tuesday. With Beto on the acceptance tests it reads Tuesday 13:00, and the forecast that fits
  moves from Friday 16:00 to Friday 12:00, but Ana is still asked for 7 h over her Tuesday. That open conflict is why
  the suggestion is withheld, and the screen names it.
- **Control** (`VA-B2`): on the worked case for delivering sooner, nobody is overloaded; adding Beto is offered,
  ends Thursday 12:00 instead of Friday 16:00 (11 working hours, for 11 hours of Beto), and the protected inventory
  of the other client reads the same.
- **The window** (`VA-V1a`, `VA-V1g`): 09:00 to 09:01 reproduced. The card shows checked until 09:00 and gone at
  10:00. Approving the option seen at 09:00 works at 09:00 and is refused at 09:01, 09:59 and 10:00. The second
  option was checked until 14:00: approving a fresh one at 12:00 and 14:00 works, at 15:00 it is not offered.
- **Script and article** use only these figures and promise no exact deadline.
- **The click reads the clock** (`e2e/vigia-clock.e2e.ts`): an option worked out at 09:00:50 and clicked at 09:01:01,
  before the screen is redrawn, is refused and the plan is not changed; the same click at 09:00:59 applies it.

## Patch: hours before the work can start (10 Dec 2026)

Found while comparing the two versions of phase 2: free time was counted from `now` even for work that could only
start later, so a person with hours to spare early in the week read as having room for work that could only begin on
Thursday afternoon. In the smallest case the card read "on time" for a date that did not fit.

- **Floors.** Each task of a commitment gets the earliest moment it can start (`startFloors` in
  `apps/web/src/vigia.ts`): a start kept on it, must or flexible (the forecast keeps both; only a simulation that
  moves a flexible start frees the hours before it), and every finish-to-start or start-to-start link from a
  predecessor as forecast, with the delay applied by the engine's own rule (`lagRule` in `@alinear/scheduling`: working
  minutes on the project's hours, or the first person's when the project has none; negative delays in clock minutes).
  A link to a section counts for every task under it, as in the engine. Links of the automatic order are not floors.
- **Capacity.** A person's work is grouped by floor. For every floor T, the work that cannot begin before T must fit
  in their free time from T to the promised date; the gap is the largest shortfall. The first date that fits, and the
  end of handing over and sharing, walk the batches the same way.
- **Hand-overs and shares are read on the plan as changed.** «Keeps the date» and the end shown come from the copy
  with the option applied: its links and delays, and the free time left there, including work of another project that
  the change drags along (VS-14). Protected commitments must still read the same, as before.
- **Wording.** A gap says "although the schedule still shows it on time" only while the end by the links is within the
  promised date; when it is already later, the card says so and gives that date.
- **Other work in the day.** Work of other projects now takes the hours where the engine lays it out (from its start
  on its first day), not the first hours of the day. Work booked twice over the same hours still takes its minutes.
- **Not part of this patch:** finish-to-finish and start-to-finish links do not enter the capacity check. They
  constrain when a task ends, not when it can begin; the dates by the links still honour them, as before.
- **Tests:** `apps/web/src/vigia-start.test.ts` (VS-01 to VS-14), `e2e/vigia-gap.e2e.ts`, Q-05 of the queue and the known rescue unchanged.

## Tests

`apps/web/src/vigia-audit.test.ts`: 17 cases, one group per finding plus Beto and the expired option;
`apps/web/src/vigia-scale.test.ts`: the large plan. Unit tests 172, type check, build and the 17
end-to-end flows pass. To see it without AWS: `npm run build && npm run preview -w @alinear/web`, then "See a promised
date saved in time" on the front page.
