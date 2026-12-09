# Demo video: script and checklist

Target length 2:45, hard limit 3:00. Screen recording of the live app with voice-over, in English.

## Rules to meet

- Under 3 minutes.
- Say out loud that this is an entry for the AWS Amplify "Amplify Your Ideas" competition.
- The description starts with `#AWSAmplifyCompetition`.
- Public on YouTube, Vimeo, Facebook Video or Youku.
- No music, logos or trademarks of third parties on screen. Close other tabs and hide the bookmarks bar.

## Video description

```
#AWSAmplifyCompetition Alinear Community is a free, open-source project planner that schedules from work, not from
dates, shows who is over-allocated across all your projects and simulates ways out before you commit to one.
Built on AWS Amplify.
Live app: https://alinear-community.amplify.app
Source: https://github.com/OzSith-Dev/alinear-community
```

## Script

| Time | On screen | Voice |
|---|---|---|
| 0:00 | The front page of the live app, then sign in to "My plans" | "This is Alinear Community, my entry for the AWS Amplify 'Amplify Your Ideas' competition, in the Workplace Efficiency category." |
| 0:10 | Open the sample plan. Grid and Gantt | "Most planners store dates. They let you put the same person on two projects in the same week and say nothing. Alinear starts from the hours a task takes and who does it." |
| 0:22 | Back to "My plans". Press "Create with AI", type "Move the company ERP to the cloud with 4 people in 6 weeks", show the preview with its end date and conflict badge, press "Create this plan" | "I can start from one sentence. A model on Amazon Bedrock drafts the tasks, hours and people, and Alinear's engine schedules the draft against each person's calendar before I accept it. The AI proposes. I decide." |
| 0:40 | Team tab. Set one person to 4 hours per day: cells turn red | "This is everyone's load, day by day, across all the projects of the plan. People can be part-time. Red means someone is asked for more hours than they have." |
| 0:52 | Conflicts tab. Read the first card. Press "Suggest fixes" | "Conflicts are written as sentences: who, when, by how much. And I can ask for ways out." |
| 1:05 | The list of options | "Each option is simulated on a copy of the plan: hand the task over, lower the share of the day, or make it wait. I see how many conflicts it leaves and how far the end date moves." |
| 1:20 | Press Apply on one. The counter changes. Press undo, then redo | "Nothing changes until I apply one. Alinear never moves the plan on its own." |
| 1:32 | Tracking tab. Then "Set baseline". Back to Plan to show the second bar | "Tracking compares the hours expected by today with the hours earned, per project, and lists the tasks behind. A baseline remembers the dates I committed to." |
| 1:50 | Team tab: "Create access link" for one person. Open it in a private window, report 3 hours and a message. Back in Progress: the report, "Take into the plan" | "Each person gets a personal link, with no account, to report hours, progress and problems. I answer, and I decide what goes into the plan." |
| 2:02 | Settings, "Create link". Open the link in a private window | "A read-only link shows the plan to anyone, without an account." |
| 2:14 | The files in `migrations/` on GitHub | "The plan needs no API server. The app talks to the AWS Amplify backend directly: managed Postgres, sign-in and a data API. Row level security decides who reads each row, a trigger enforces the plan limit, a version number catches edits from two tabs, and one function serves the shared link. The only server code sends notices through Amazon SES and asks Amazon Bedrock for drafts." |
| 2:35 | Back to the app, toggle Spanish, then the GitHub page | "It is free, open source under the AGPL, in English and Spanish, and runs on the Amplify free plan. The link is in the description. Thanks for watching." |

## Before recording

- [ ] Create your account at https://alinear-community.amplify.app and a plan with "New plan from the sample".
- [ ] The backend is awake (sign in once; on the free plan it pauses after 7 unused days).
- [ ] Browser window 1920 × 1080, zoom 100%, light theme, interface in English.
- [ ] Have three spreadsheet rows (name, hours, person) on the clipboard for the paste at 0:22.
- [ ] Rehearse the suggestion at 1:20 so you know which option you will apply and what the counter does.
- [ ] Do not set the baseline before recording: it is set on camera at 1:32.
- [ ] After recording, remove the shared link in Settings if you do not want it to stay open.
