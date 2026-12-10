# Demo video: script and checklist

Target length 2:35, hard limit 3:00. Screen recording of the live app with voice-over, in English.

## Rules to meet

- Under 3 minutes.
- Say out loud that this is an entry for the AWS Amplify "Amplify Your Ideas" competition.
- The description starts with `#AWSAmplifyCompetition`.
- Public on YouTube, Vimeo, Facebook Video or Youku.
- No music, logos or trademarks of third parties on screen. Close other tabs and hide the bookmarks bar.

## Video description

```
#AWSAmplifyCompetition Alinear Community is a free, open-source project planner that schedules from work, not from
dates, warns while a promised date can still be saved, and checks each way out on a copy of the plan before you
approve it. Built on AWS Amplify.
Live app: https://alinear-community.amplify.app
Source: https://github.com/OzSith-Dev/alinear-community
```

## Script

Every figure below is what the app prints on its worked case (invented data, fixed clock): `npm run demo:vigia`
prints the same numbers. The card never states a deadline to the minute: it shows the last hour it checked, the next
hour checked where the option no longer works, and an estimate that is labelled as one. Say it that way.

| Time | On screen | Voice |
|---|---|---|
| 0:00 | Front page of the live app | "This is Alinear Community, my entry for the AWS Amplify 'Amplify Your Ideas' competition, in the Workplace Efficiency category. I lead a small team shared by two clients, and on Tuesday morning I thought I would make Friday." |
| 0:15 | Press "See a promised date saved in time". The Vigía tab opens on the case, clock at Tue 12 Jan, 09:00 | "This is an example plan with invented people and its own clock. Ana just said the payments need 10 more hours, not 4." |
| 0:25 | The card of "Friday delivery": Ana, 16 h to do, 10 h free, 6 h short. Point at the three dates | "Vigía adds up what Ana still has to do before Friday against the hours she really has free: 16 against 10, six hours short. The bars on the timeline still say Wednesday at 11. Without changing anything, the first date that fits is Monday at 16:00." |
| 0:45 | The two ways out that keep Friday, and the amber box on top | "Two ways out keep Friday: hand the acceptance tests to Beto, or the payments. Each one was worked out on a copy of the whole plan. For the first one the card does not give me a deadline. It says: checked at 09:00, it works if I decide now. At the next hour it checked, 10:00, it no longer does, because with nothing recorded Ana's free hours keep shrinking. The Wednesday figure is shown, but as an estimate, not a promise." |
| 1:05 | Move the demo clock to 10:00. The recommendation becomes "add Beto with 7 h" | "One hour later, with nothing recorded, the recommendation changes: now Beto has to take seven hours, not six." |
| 1:15 | Move the clock back to 09:00. Press Approve on the first option. The card turns "On track"; point at "Not moved: Data migration (Thu 14 Jan, 18:00)" | "I approve it. Approving checks the plan again first: if the option had expired, or its hours had changed, nothing would be applied. Friday is kept, and the other client's migration, which is protected, does not move." |
| 1:35 | Press undo, then redo | "Nothing changed until I approved, and I can undo it." |
| 1:45 | The files in `migrations/` on GitHub, then `apps/web/src/vigia.ts` | "The calculation is deterministic: the same plan and the same clock always give the same answer, and there is no model guessing. The engine runs in the browser. The app is an AWS Amplify app: managed Postgres, sign-in and a data API, with row level security deciding who reads each row. The only server code sends email through Amazon SES, asks Bedrock for drafts, and runs Vigía's hourly check so a promised date is watched with the browser closed." |
| 2:20 | Back to the app, toggle Spanish, then the link to the example | "It is free, open source under the AGPL, in English and Spanish, and runs on the Amplify free plan. The example is one click from the front page; the link is in the description." |

Not in the video, on purpose: the comparison between reordering and adding Beto (8 working hours sooner with the
same team, or 11 hours sooner for 11 hours of Beto) works and is tested, but it has no public entry yet. Show it only
once it can be opened from the front page.

## Before recording

- [ ] Open https://alinear-community.amplify.app in a private window, so the example starts from its own clock.
- [ ] The backend is awake (sign in once; on the free plan it pauses after 7 unused days).
- [ ] Browser window 1920 × 1080, zoom 100%, light theme, interface in English.
- [ ] Rehearse the clock: 09:00 shows "hand the acceptance tests over"; 10:00 shows "add Beto with 7 h". Put it back
      to 09:00 before approving.
- [ ] Check the figures against `npm run demo:vigia` on the commit that is live, in case the case changed.
