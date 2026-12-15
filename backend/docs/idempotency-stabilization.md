# Idempotency Stabilization

## Objective

Prevent duplicate data mutations caused by concurrent
submissions, network retries and authentication replay.

## API Coverage

- POST /api/hobby-records
- PATCH /api/hobby-records/:id
- DELETE /api/hobby-records/:id
- POST /api/posts
- PUT /api/posts/:id
- DELETE /api/posts/:id
- POST /api/posts/:postId/comments
- PATCH /api/comments/:id
- DELETE /api/comments/:id

Standalone hobby CRUD and stamp mutation APIs do not exist.
Existing AI and hobby pin concurrency policies are retained.

## Request Policy

- Required lowercase UUID v4 Idempotency-Key.
- Scope: authenticated user, API operation and key.
- SHA-256 fingerprint of canonical validated request data.
- Same key with different payload returns HTTP 409.
- Processing conflicts return HTTP 409.
- Completed requests replay the stored status and body.
- Failed requests can retry after confirmed rollback.

## Database Design

Table: idempotency_records

- Composite unique constraint:
  user_id, api_scope, idempotency_key.
- Expiration index.
- PROCESSING, COMPLETED and FAILED states.
- Owner token and lease expiration.
- User foreign key with cascade deletion.
- Business mutation and completed response are saved
  in the same database transaction.

## Default Configuration

- Retention: 24 hours.
- Lease: 60 seconds.
- Maximum stored response: 64 KiB.
- Cleanup interval: 1 hour.
- Cleanup batch size: 1000.

Expired terminal records can be removed.
Processing records are excluded from normal cleanup.

## Frontend

- Operation-scoped key generation.
- Immediate concurrent submission protection.
- Key preservation during network retries.
- Key preservation during authentication replay.
- Changed payload protection while retry is pending.
- New key generation after successful completion.
- Authentication state and cancellation checks.

## Verification Results

- F-6-22: 15/15 checks passed.
- F-6-23: 37/37 checks passed.
- F-6-24: 42/42 checks passed.
- F-6-25: 43/43 checks passed.
- F-6-26: 37/37 checks passed.
- F-6-27: 107/107 checks passed.
- F-6-28: 49/49 checks passed.

Additional verified scenarios:

- Concurrent requests and response replay.
- User and API scope isolation.
- Payload fingerprint conflicts.
- Transaction rollback and failed request retry.
- Process termination and lease recovery.
- Expired owner rejection.
- Expired terminal record cleanup.
- Record and stamp duplicate protection.

Final regression:

- 15 baseline table counts preserved.
- 16 foreign key constraints verified.
- No duplicate stamps.
- No duplicate user hobby pairs.
- No residual idempotency test records.
- No pending migrations.

## Limitations and Follow-up

- Frontend submission, response loss and authentication
  replay tests use simulated HTTP behavior.
- Full browser and real refresh endpoint E2E tests
  remain separate verification tasks.
- Frontend pending keys are held in memory and do not
  survive page reload or unmount.
- Idempotency is not guaranteed after key expiration.
- Stored responses require safe response DTOs.
- Cleanup lifecycle integration remains follow-up work.
- Abandoned processing records require safe recovery.
- Baseline row counts do not prove full row equivalence.
- Database backup restoration has not been tested.
- Production deployment is outside this stabilization step.
