# Third-party dependencies

Every dependency, what it is for, the version installed and its license. A new dependency is added here in the same
change that installs it.

| Package | Used for | Version | License |
|---|---|---|---|
| `react`, `react-dom` | The web interface | 19.3.0 | MIT |
| `lucide-react` | Icons | 1.89.0 | ISC |
| `@aws-amplifygen3/backend-client-js` | Client for the AWS Amplify backend: sign-in and the Data API | 1.0.0 | Apache-2.0 |
| `@aws-sdk/client-sesv2` | Sends notices by email through Amazon SES, from the server in `apps/api` | 3.1187.0 | Apache-2.0 |
| `@aws-sdk/client-bedrock-runtime` | Asks a model on Amazon Bedrock to draft a plan, from the server in `apps/api` | 3.1188.0 | Apache-2.0 |
| `@aws-amplifygen3/backend-client-js` (server) | Lets the scheduled check of Vigía read saved plans across accounts, signed as the environment's own role | 1.0.0 | Apache-2.0 |
| `@aws-sdk/credential-providers` | Gives that client the credentials of the environment's role, with no stored key | 3.1188.0 | Apache-2.0 |
| `@aws-amplifygen3/adapter-nodejs` | Packages the site and the `/api` server for AWS Amplify; run with `npx` at build time, not installed | 1.0.0 | Apache-2.0 |
| `vite` | Dev server and production build | 8.4.2 | MIT |
| `@vitejs/plugin-react` | React support in Vite | 6.1.2 | MIT |
| `typescript` | Type checking | 7.0.2 | Apache-2.0 |
| `vitest` | Tests | 5.0.3 | MIT |
| `@playwright/test` | Browser tests of the built app (`npm run test:e2e`), development only | 1.63.0 | Apache-2.0 |
| `@types/node`, `@types/react`, `@types/react-dom` | Type definitions | 26.6.4, 19.3.0, 19.3.0 | MIT |

The scheduling engine (`packages/scheduling`) has no dependencies.

All of these licenses are compatible with distributing this project under the AGPL-3.0.
