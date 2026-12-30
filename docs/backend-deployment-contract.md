# HobbyStamp Backend Deployment Contract

Status: DESIGN APPROVED FOR IMPLEMENTATION
Plan step: 8-10-1
Contract version: 1
Production execution: NOT AUTHORIZED BY THIS DOCUMENT

## 1. Execution identity

Operating user: ec2-user
Expected UID: 1000
AWS region: ap-northeast-2
AWS authentication: EC2 instance profile
Application: hobbystamp-backend
Node interpreter: /usr/bin/node-22
PM2 home: /home/ec2-user/.pm2

Reject unexpected execution identities.
Do not execute the deploy program as root.
A future SSM document must invoke the fixed program
under the expected operating user.

Do not accept AWS credentials as command arguments.

## 2. Managed paths

Deployment root:
/home/ec2-user/.hobbystamp-deploy

Release directory:
releases/

Temporary preparation directory:
staging/

Shared configuration directory:
shared/

Deployment state directory:
state/

Active release link:
current

Shared environment file:
shared/.env

PM2 configuration:
shared/ecosystem.config.cjs

Initial rollback record:
state/initial-rollback.json

Preserve the initial production release outside the
managed releases directory.

Do not accept caller-supplied filesystem paths.

## 3. Command interface

The deployment entrypoint shall expose:

deploy --commit-sha SHA --release-id ID --archive-sha256 SHA256
verify
rollback

deploy:
Prepare, validate and activate an authorized release.

verify:
Perform non-deployment safety verification.
Do not change the active release or restart PM2.
Do not execute database migrations.
Do not require an uploaded production artifact.

rollback:
Restore the previous recorded known-good application
release using the same deployment lock.

Do not accept arbitrary rollback paths or shell commands.

Reject unknown commands, missing arguments, duplicate
arguments and unexpected positional arguments.

## 4. Deployment input contract

Commit SHA:
Exactly 40 lowercase hexadecimal characters.

Release ID:
<12-character-commit-prefix>-<numeric-run-id>-<numeric-attempt>

The release ID commit prefix must match the full SHA.

Numeric components must be positive decimal integers.
Reject whitespace, separators, traversal and shell syntax.

Archive SHA256:
Exactly 64 lowercase hexadecimal characters.

The expected checksum must originate from the
verified CI artifact delivery process.

Never derive the trusted expected checksum solely from
the downloaded archive or its accompanying checksum file.

## 5. Artifact contract

Bucket:
hobbystamp-backend-artifacts

Region:
ap-northeast-2

Release object keys:

releases/<release-id>/backend-<release-id>.tar.gz

releases/<release-id>/backend-<release-id>.tar.gz.sha256

The program constructs both object keys internally.

The caller cannot override the bucket, region or prefix.

Only download the two expected release files.
Do not list unrelated buckets.
Do not upload or delete S3 objects from EC2.

Verify:
- Trusted archive SHA256
- External checksum file
- Release manifest identity
- Manifest member sizes and hashes
- Archive path and entry safety
- Dependency lockfile integrity

Reject unverified artifacts before service activation.

## 6. Release preparation

Use an isolated staging directory.
Reject unsafe archive entries and path traversal.
Do not overwrite an existing release directory.
Do not modify the current release during preparation.

Install runtime dependencies using the verified
package-lock.json.

Validate shared configuration and TLS CA availability.
Do not include actual configuration values in output.

Run migration checks and authorized migrations before
switching the active application release.

The migration execution safety gate remains in effect
until its authorized implementation step.

## 7. Service activation

Use an exclusive deployment lock for all mutating
deployment and rollback operations.

Record the previous known-good release before switching.

Prepare the candidate release completely before
atomically replacing the current symbolic link.

Use the existing PM2 application identity.
Preserve the expected Node interpreter and fork mode.
Use the approved 15000 ms PM2 kill timeout.

Verify local application health and readiness:

/health: HTTP 200 with expected healthy response
/ready: HTTP 200 with expected ready response

Health verification must be bounded by a timeout.

Do not declare a release known-good before successful
health verification.

## 8. Failure and rollback contract

Before activation:
Keep the active application release unchanged.

After activation:
Attempt application rollback to the recorded
previous known-good release when safe.

Verify the recovered process and health endpoints.

A successfully recovered failed deployment must still
return a nonzero exit status.

Never automatically execute down migrations.

Database migrations may have partially applied changes.
Do not claim that an application rollback restores
database state.

Require backward-compatible schema changes.
Stop for operator intervention if database state or
safe application recovery cannot be established.

Do not automatically retry a failed migration.

Preserve current and previous known-good releases.
Preserve the original initial rollback release.

## 9. Exit codes

0  Requested operation completed successfully.
2  Invalid command or input.
3  Deployment lock unavailable.
10 Identity, resource or runtime preflight failure.
11 Artifact download or verification failure.
12 Release preparation or configuration failure.
13 Migration failure or migration safety rejection.
14 Application activation failure.
15 Application health verification failure.
20 Rollback or recovery verification failure.
70 Unexpected internal failure.

For a recovered failed deployment, retain the original
nonzero failure code.

## 10. Output contract

Emit a bounded structured final summary:

MODE
RESULT
EXIT_CODE
FAILED_STAGE
COMMIT_SHA
RELEASE_ID
ARCHIVE_SHA256
ROLLBACK_STATUS
DURATION_SECONDS

RESULT values:

SUCCESS
FAILED
RECOVERED
RECOVERY_FAILED

ROLLBACK_STATUS values:

NOT_REQUIRED
NOT_ATTEMPTED
SUCCESS
FAILED

Use NOT_APPLICABLE for release-specific values
when they do not apply to verify or rollback.

Never print environment values, credentials,
authorization headers, database passwords,
OIDC tokens or raw sensitive process metadata.

Keep deployment logs and state files private.
Record stage names, elapsed times and safe errors.

## 11. Safety boundaries

No production deployment is authorized by this contract.

No arbitrary SSM shell command interface.
No automatic IAM policy modifications.
No security group modifications.
No automatic EC2 restart.
No recursive deletion of unchecked paths.
No production database access during isolated testing.

Implementation and isolated runtime validation follow
the approved 8-10-2 through 8-10-36 plan.

Production activation requires the separate approved
Day 8 production deployment steps.
