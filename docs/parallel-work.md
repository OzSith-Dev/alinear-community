# One task after another, or in parallel

## The rule

- **Default, in a new plan:** a task waits for the previous row of the same project given to the same person
  (a finish-to-start link made by the app). Nobody is planned on two things at once; other people start at once.
- **Working in parallel:**
  - give the task to another person: it leaves the first person's order and joins the other's, so the two work side
    by side;
  - or change its predecessors by hand. A task whose predecessors were typed keeps exactly what was typed (or
    nothing) and the automatic order leaves it alone. Typing `auto` puts it back.
- Links typed or drawn by hand are never changed by the automatic order. Moving, removing or reassigning rows
  rebuilds only the automatic links, in the same undo step.
- The switch is "Each person does one task after another" in Settings. It is **on** in new plans and **off** in
  plans saved before it existed and in the two worked cases of Vigía (which are about work that overlaps), so
  nothing changes in an existing plan until it is turned on.

## The predecessors column, as in Microsoft Project

`row` + kind of link + lag. The kind is left out for finish-to-start with no lag.

| Written | Meaning |
| --- | --- |
| `3` | starts when row 3 finishes (FS) |
| `3SS` | starts when row 3 starts: in parallel |
| `3FF` | finishes no earlier than row 3 finishes |
| `3SF` | finishes no earlier than row 3 starts |
| `3FS+2d` | two working days after row 3 finishes |
| `3SS+4h`, `4FF-4h` | lag in hours; `m` minutes, `w` weeks; a negative lag overlaps |
| `1, 3SS` | several, separated by commas |

In Spanish the kinds are shown and accepted as in Project in Spanish: `FC`, `CC`, `FF`, `CF`. A day of lag is a
full working day of the plan. The engine already scheduled the four kinds and lags; the column only wrote FS before.

Why not Project's own default: in Project a new task has no predecessor and resources are levelled apart. This app
never levels (conflicts are reported, the lead decides), so the per-person order is made of ordinary links that can
be read, edited and undone, instead of a hidden levelling pass.

## Vigía

- **Options of an alert** (hand a task over, add a person): on the copy where the option is tried, and when it is
  approved, the automatic order is rebuilt. A task handed over no longer waits for the first person's work; the
  engine, the protected commitments and the promised date are checked on that result, as before.
- **Suggestions to deliver sooner:** a third kind, "in parallel": a whole task not yet begun goes to a free person
  with the same profile. Kept only when the project ends sooner, nobody is over capacity on any day by more than
  before, protected commitments read the same and no kept date becomes at risk. It is compared with the other kinds
  and applied only after working it out again on the current plan.

## Tests

`queue.test.ts` Q-01..Q-06 (default order, another person, Project notation in both languages, clearing and
`auto`, the switch, Vigía's option and suggestion), one browser test, and the existing suites.

## Open points

- The order is per project: the same person in two projects is not put in a row across them; that is still reported
  as a conflict and watched by Vigía.
- A task shared by two people waits for the previous row of each of them.
- The history lists link changes by task name; the kind of link and the lag are not described there yet.
- After a refused entry the cell keeps the typed text until it is edited again (the plan is unchanged).
