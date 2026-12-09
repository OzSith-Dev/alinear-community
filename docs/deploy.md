# Running with the backend and deploying

The app is an AWS Amplify (Gen 3) app: `amplify.jsonc` describes a static web build and a managed backend (Postgres,
sign-in and the Data API). The database is defined by the SQL files in `migrations/`.

## Requirements

- An AWS account and the AWS CLI with the `amplifygen3` commands, signed in (`aws amplifygen3 app list` works).
- Docker, for the local backend only.
- Node.js 24 or later.

## Local backend

```bash
npm install
aws amplifygen3 local run
```

`local run` starts the backend in Docker, applies the migrations, and then starts the web dev server with
`AMPLIFY_BACKEND_URL` and `AMPLIFY_BACKEND_PUBLISHABLE_KEY` set. `apps/web/vite.config.ts` inlines both into the
bundle. With them the app shows the sign-in screen; without them it runs in local mode.

`local init` and `local backend add` rewrite `amplify.jsonc` and drop `spa_fallback`. This repository already has the
file, so neither command is needed. If you do run one, put `"spa_fallback": "/index.html"` back.

## Deploy

```bash
aws amplifygen3 deploy                  # the preview environment
aws amplifygen3 deploy -e production    # after checking preview
```

Each deploy builds the web app (`npm ci`, `npm run build`, output in `apps/web/dist`), applies pending migrations to
that environment's database, and prints the URL to visit. Take the URL from the command's output.

What to check on the deployed preview before production:

1. Create an account, create a plan from the sample, change something, reload: the change is still there.
2. Sign in with a second account: it sees no plans.
3. Open the same plan in two tabs and edit both: the second one to save is told the plan changed elsewhere.
4. Create a fourth plan: it is refused.

## Things to know

- **Email verification is off**, the backend's default: creating an account signs the user in at once. To require it,
  add `"requireEmailVerification": true` to `backend.auth.emailAndPassword` in `amplify.jsonc` and deploy.
- **On the free plan an unused backend is paused** after 7 days without use. The site keeps working in local mode
  ("Try it without an account"), and sign-in answers that the server cannot be reached until
  `aws amplifygen3 backend resume` is run.
- **Never edit a migration that was already applied.** Add a new file with
  `aws amplifygen3 local migration create --description "..."`. A deploy applies destructive SQL without asking.
- **A web rollback does not roll back the database.**
- The access rules can be rehearsed without AWS: the migration only needs a role named `authenticated` and a function
  `auth.uid()`, which is how it was checked before the first deploy (owner-only reads and writes, the plan limit, the
  version check, and that a plan cannot change owner).
