# Demo video: script and checklist

Target length 2:30, hard limit 3:00. Screen recording of the live app with voice-over, in English.

## Rules to meet

- Under 3 minutes.
- Say out loud that this is an entry for the AWS Amplify "Amplify Your Ideas" competition.
- The description starts with `#AWSAmplifyCompetition`.
- Public on YouTube, Vimeo, Facebook Video or Youku.
- No music, logos or trademarks of third parties on screen. Close other tabs and hide the bookmarks bar.

## Video description

```
#AWSAmplifyCompetition Alinear Community is a free, open-source project planner that schedules from work, not from
dates, and shows who is over-allocated across all your projects before it happens. Built on AWS Amplify.
Live app: https://alinear-community.amplify.app
Source: https://github.com/OzSith-Dev/alinear-community
```

## Script

| Time | On screen | Voice |
|---|---|---|
| 0:00 | Sign-in screen of the live app | "This is Alinear Community, my entry for the AWS Amplify 'Amplify Your Ideas' competition, in the Workplace Efficiency category." |
| 0:10 | Click "Try it without an account". The sample plan opens | "Most planners store dates. They let you put the same person on two projects in the same week and say nothing. Alinear starts from the hours a task takes and who does it." |
| 0:25 | Add a task: type a name, 16 hours, "Ana", predecessor 3. Dates appear | "I type the work, the person, and what it waits for. The dates are calculated from the working calendar, holidays and time off. This runs in the browser, in a few milliseconds." |
| 0:50 | Switch to the second project chip, then the Team load tab | "A plan can hold several projects that share the same people. This is everyone's load, day by day, across all of them. Red means someone is asked for more hours than they have." |
| 1:15 | Conflicts tab. Read one card, click "Go to task" | "Conflicts are written as sentences: who, when, by how much. Alinear never moves your plan on its own. You decide." |
| 1:35 | Change that task's predecessor so it waits; the conflict count drops. Press undo | "Here I make one task wait for the other. The conflict is gone, and so is my date, which is a trade I chose to make." |
| 1:50 | Sign in with an account; "My plans"; open a plan | "With an account, plans are saved on the AWS Amplify backend: managed Postgres, sign-in and a data API." |
| 2:05 | Show `migrations/…_create_plans.sql` in the repository | "There is no API server. Row level security decides who can read each row, a trigger enforces the plan limit, and a version number catches edits from two tabs. All of it is this one file." |
| 2:25 | Back to the app, toggle Spanish, then the GitHub page | "It is free, open source under the AGPL, in English and Spanish, and runs on the Amplify free plan. The link is in the description. Thanks for watching." |

## Before recording

- [ ] The backend is awake (sign in once; on the free plan it pauses after 7 unused days).
- [ ] The account used on camera has one plan created from the sample.
- [ ] Browser at 1920 × 1080, zoom 110%, light theme.
- [ ] Rehearse the predecessor change at 1:35 so the conflict count really drops.
