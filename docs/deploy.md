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

## Release rule: preview before production

Merging to `main` does not deploy. Production changes only with a manual deploy, and only after the owner approves it.

1. **Validate one SHA.** Deploy the exact commit to `preview` (or run it locally), and check it in a browser in English
   and in Spanish. For Lookout/Vigía: the tab and heading say "Lookout" in English and "Vigía" in Spanish, the app is
   called "Alinear Community", and the example case ("Ver una fecha prometida salvada a tiempo") shows 6 h short for
   Ana Rojas, recommends handing "Pruebas de aceptación" (6 h) to Beto Díaz, and leaves "Migración de datos" unmoved.
   Use only the example plan in local mode, never a real account or plan. Keep screenshots as evidence.
2. **Write down the versions.** Record the SHA, the preview deployment id and the production deployment that is
   serving now, which is the rollback target:
   ```bash
   aws amplifygen3 deployment list --env production
   ```
   Each deployment also answers on its own address, `https://<deployment id>--alinear-community.amplify.app`, and
   `/version.json` there gives its build id.
3. **Check the migrations.** `git diff --stat <serving SHA> <new SHA> -- migrations` must be empty, or the new
   migrations must have been tried on `preview` first: a rollback does not undo them.
4. **Get explicit approval** from the owner for production, naming the SHA.
5. **Deploy and verify.** Deploy the same source to production with the SHA in the description, then open
   `/version.json` on the production URL and repeat the browser check from step 1.

To go back, with no rebuild (about 5 to 10 seconds; the database stays as it is):

```bash
aws amplifygen3 rollback --env production                              # the previous successful deployment
aws amplifygen3 deployment promote --id <deployment id> --env production  # a specific earlier one
```

Afterwards check `/version.json` on the production URL: it must show the build id of the deployment you went back to.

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
