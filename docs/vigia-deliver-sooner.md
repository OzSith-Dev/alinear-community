# Vigía: suggestions to deliver sooner (add a person, or reorder the same team)

Branch `vigia-reorder`, based on `main` at `685fc7b` (unchanged when the work started). Code commit:
[`dbcee97`](https://github.com/OzSith-Dev/alinear-community/commit/dbcee97). Not merged into `main`, not deployed.

## What changed

| File | Change |
| --- | --- |
| `apps/web/src/vigia-gains.ts` | Second kind of suggestion (`reorder`), per-person-per-day overload check, protected-commitment check, impact on other commitments, comparison and recommendation, `applyGain` for both kinds |
| `apps/web/src/vigia-gains-case.ts` | The worked case, invented data, fixed clock |
| `scripts/vigia-gains-demo.ts` | `npm run demo:gains`: prints the case and its calculation |
| `apps/web/src/views/VigiaView.tsx`, `i18n.ts` | The existing section now lists the options per project, compared (EN/ES) |
| `apps/web/src/vigia-gains.test.ts`, `vigia.test.ts`, `e2e/app.e2e.ts` | Tests GA-01..GA-07, VG-19/20 adapted, one browser test |

Kept as they were: the "add a person of the same profile" suggestion and its check on applying, the replan option
that rescues commitments at risk (`vigia.ts`), and the scheduled alerts. No new screen, engine or scheduled job.

## How a reorder is found

- The engine never levels, and dependencies are mandatory. The only other thing that holds a task is a start date
  kept on the task itself (`startNoEarlierThan`). In this app that date comes only from an approved Vigía replan
  (or from data written outside the UI): it is a sequencing decision, not a link. **That is the only wait a
  suggestion lifts.** Dependencies are never removed or loosened; a task still starts after what it is linked to.
- Each waiting task, not yet begun (no progress, no logged time, no actual start), is tried on the days before its
  date, the earliest first, on a copy scheduled with `forecast`. It stays on the first day where nobody ends up over
  capacity.
- Moves that leave the end of the project where it was are taken back. If the end is not earlier, nothing is
  suggested.

## Checks, for both kinds

1. The end of the project worked out by the engine is earlier.
2. Overload by person and day (and by project where hours were set aside): any day with a new or bigger excess
   rejects the suggestion, even if the number of overloaded days is the same or lower.
3. Every protected commitment reads exactly as before (`protectedIntact`, the same check the alert options use).
4. No commitment that is on track today becomes at risk.
5. On applying, the suggestions are worked out again on the plan as it is then; the change is made only if the same
   one is still there. Nothing changes without the lead's click, and it can be undone.

## Comparison

Options of a project are ordered by the day they end on, then by hours asked of people who were not on the work
(0 for a reorder), then by number of changes (1 person added, or tasks moved). The first is recommended, with the
reason shown: an earlier day, the same day with fewer extra hours, or the same day with fewer changes. No
coordination effort and no decision deadline are estimated.

## The worked case (`npm run demo:gains`)

Monday 09:00. Ana models the data on Monday; the build (22 h, hers) waits for Wednesday. Beto's inventory in project
B is promised for Tuesday 18:00 and protected.

| | Project A ends | Gained | Extra hours | Changes |
| --- | --- | --- | --- | --- |
| Today | Fri 15, 16:00 | | | |
| Same team: build starts Tue 12, 09:00 | Thu 14, 16:00 | 8 working h | 0 | 1 task | 
| Add Beto to the build | Thu 14, 12:00 | 11 working h | 11 h of Beto | 1 person |

Both end on Thursday; the reorder is recommended because it asks for no extra hours. B's inventory still ends on
Tuesday 18:00 in both, nobody is overloaded, and both commitments stay on track.

## Tests

`npm test` 134 passed (17 files); `npm run typecheck` clean; `npm run test:e2e` 14 passed. Vigía's own suites
(`vigia.test.ts` VG-01..VG-20, `vigia-alerts`) pass unchanged except VG-19/20, adapted to the two kinds.

| Test | Covers |
| --- | --- |
| GA-01 | Acceptance case: Friday → Thursday both ways, B protected intact, reorder recommended |
| GA-02 | Mandatory dependency: no earlier than the linked task; links unchanged after applying |
| GA-03 | A task brought forward without an earlier end is not suggested |
| GA-04 | Overload that moves to another day (same count) or grows on the same day rejects |
| GA-05 | A suggestion made stale by a later edit is not applied; plan untouched |
| GA-06 | Work already begun is not moved; a protected commitment is not touched even to end sooner |
| GA-07 | A helper whose own promised work takes those days is not suggested |

## Behaviour that changed for existing suggestions

- Adding a person to a task that belongs to a **protected** commitment is no longer suggested (in the Vigía case,
  "add Beto to the data migration" disappears): protected means no suggestion moves it, even to end it sooner.
- The overload check now looks at everyone, day by day, not only at the count of days of the person added.

## Open points

- Reorders appear only where a start date is kept on a task. Plans that never had a replan approved (or dates
  imported) have none to lift; a task held only by links has no flexible wait in the model, by design.
- The baseline end is the engine's, which does not level: with someone overloaded today it is optimistic. The text
  says "by the plan".
- The "no new risk" check (4) runs in every case but has no test that isolates it: in GA-07 the overload check
  rejects first.
- Waiting tasks are tried one by one, earliest date first, up to 14 days ahead and 60 trial plans per project; it is
  not an exhaustive search of orders.
- The worked case is not loadable from the UI (the browser test injects it); adding a button would be a product
  decision.
- Out of this phase, as agreed: automatic notices of opportunities and external approvals.
- Not done: merge into `main`, deploy to preview or production, sync of the private `alinear-vigia` repository
  (it is behind `main`, so the work was done here).
