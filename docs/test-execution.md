# HobbyStamp Test Execution Guide

## Prerequisites

- Use the project's supported Node.js and npm versions.
- Install dependencies using the checked-in lockfiles.
- Configure the dedicated test database before integration or E2E tests.
- Keep actual environment files and credentials outside version control.
- Apply the required migrations to the dedicated test database.
- The verified browser project uses Chromium.

## Database safety

Integration and browser E2E verification use `hobbystamp_test`.

E2E fixtures reset application data in the dedicated test database.
Never point the test launcher at a production database.
Do not run independent database-mutating suites concurrently
unless their database isolation has been verified.

Normal E2E execution uses managed local frontend and backend servers.
The verified frontend port is 5173 and backend port is 3101.
The real token-expiration suite uses a dedicated short-TTL configuration.
Use the existing expiration configuration instead of changing production TTL settings.

## Backend npm scripts

Run from `backend`.

- `npm run build`
- `npm run test`
- `npm run test:ci`
- `npm run test:coverage`
- `npm run test:db:clean`
- `npm run test:db:migrate`
- `npm run test:integration`
- `npm run test:smoke`
- `npm run test:typecheck`
- `npm run test:unit`
- `npm run test:watch`

## Frontend npm scripts

Run from `frontend`.

- `npm run build`
- `npm run test`
- `npm run test:ci`
- `npm run test:coverage`
- `npm run test:e2e`
- `npm run test:e2e:expiry`
- `npm run test:e2e:list`
- `npm run test:typecheck`
- `npm run test:watch`

The commands above are discovered from package.json.
Select the appropriate non-watch script for CI and report verification.

## Browser configuration inventory

- `playwright.config.ts`
- `playwright.expiration.config.ts`

Execute both normal and actual token-expiration suites
when assessing complete browser regression.
Use their existing launchers and configurations.

## Verified test baseline

| Suite | Files | Tests |
| --- | ---: | ---: |
| Backend unit | 36 | 2098 |
| Backend integration | 79 | 881 |
| Backend smoke | 2 | 12 |
| Frontend automated | 16 | 365 |
| Normal browser E2E | 12 | 37 |
| Token-expiration E2E | 1 | 2 |
| Total | 146 | 3395 |

Verified browser runs used a real Chromium browser and a compiled
Express application with the dedicated test database.
External AI provider generation was mocked.
Real Groq API calls in the recorded automated verification: 0.

## Regression verification expectations

- Review actual test counts and process exit codes.
- Do not treat skipped, pending, or todo tests as passed.
- Verify backend and frontend TypeScript checks.
- Verify both production builds.
- Review coverage and E2E failure artifacts when applicable.
- Re-run affected suites after production source changes.
- Keep test reports and traces containing sensitive data out of Git.

## Related documents

- [Stabilization verification](day6-stabilization.md)
- [API inventory](api-route-inventory.md)
