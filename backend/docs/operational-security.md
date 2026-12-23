# Operational Security and Observability

## Scope

HobbyStamp Day 6 stabilization, section G.
Application-level security and observability improvements.
Verification performed against local test infrastructure.

## Structured Logging

- Pino structured JSON logging.
- Environment-specific log levels.
- Request-scoped child loggers.
- AsyncLocalStorage request context propagation.
- Server-generated UUIDv4 request identifiers.
- X-Request-ID response header.
- Safe error serialization without raw stack traces.
- Recursive sensitive-field sanitization and redaction.
- Authorization, cookies, passwords and tokens excluded.
- Request and response bodies excluded by default.
- HTTP response duration and status logging.
- Authentication, AI, database and idempotency events.

Arbitrary strings must not contain secrets.
Sanitization is not a substitute for safe log construction.

## Application Security

- Helmet security headers.
- Restrictive API Content Security Policy.
- Clickjacking and MIME-sniffing protection.
- Exact CORS origin policy.
- Credential and preflight handling.
- Loopback-only reverse proxy trust in production.
- Client IP normalization.
- JSON and URL-encoded body size limits.
- Malformed JSON and unsupported media type handling.
- Startup environment validation.
- Dangerous production schema options rejected.
- Swagger not exposed by the current application.

## Distributed Rate Limiting

MySQL-backed fixed-window rate limiting.

The counter identity consists of scope, subject hash
and window start. A unique constraint prevents duplicate
counters for the same subject and window.

Counter updates use atomic database operations.

| Scope | Default quota |
| --- | --- |
| Login | 10 requests per 900 seconds |
| Signup | 5 requests per 3600 seconds |
| Refresh | 30 requests per 60 seconds |
| Public | 60 requests per 60 seconds |
| Authenticated | 120 requests per 60 seconds |

- Anonymous requests identified by normalized IP.
- Authenticated requests identified by verified user ID.
- Invalid JWTs cannot bypass anonymous limits.
- HTTP 429 with Retry-After.
- HTTP 503 when the rate limit database is unavailable.
- Expired counters removed in bounded batches.
- Default cleanup interval: 300000 milliseconds.
- Default cleanup batch size: 1000.

AI-specific usage and concurrency policies remain separate.

Fixed windows permit bursts across window boundaries.
All instances must use consistent rate limit configuration.
Database availability affects API availability by design.

## Database Migration

Migration: 1797411538895-RateLimitCounters

- Dedicated rate_limit_counters table.
- Composite unique constraint.
- Expiration index.
- Local migration, rollback and reapplication verified.
- Existing table counts preserved.

Production migration execution is not yet verified.
The existing migration DataSource rejects remote hosts.

## Database TLS

Local MySQL TLS 1.3 was observed during testing.

Production and remote database connections require:

- DB_SSL_CA_PATH pointing to a trusted CA bundle.
- Certificate verification enabled.
- Server identity verification configured.
- Minimum TLS version 1.2.

Local development retains its existing MySQL CA configuration.
Local development does not enforce server identity matching.

The production configuration policy was tested with synthetic
connection settings. An actual RDS TLS handshake and hostname
verification test remain required before production deployment.

## Health and Readiness

- GET /health: process liveness.
- GET /ready: database readiness.
- Readiness returns HTTP 503 when the database is unavailable.
- Readiness responses are not cached.
- Health probes do not consume API rate limit quota.
- Database readiness recovers after reconnection.

## Graceful Shutdown

- SIGINT and SIGTERM handlers registered.
- Background cleanup shutdown coordinated.
- Active HTTP requests allowed to complete.
- HTTP listener and idle connections closed.
- Database pool closed after request completion.
- Duplicate shutdown calls share one task.
- Default shutdown deadline: 10000 milliseconds.
- Nonzero exit on shutdown failure or deadline expiration.

The actual shutdown utility was tested with an HTTP server,
a real local database connection and an injected exit callback.

Actual operating system signal delivery and PM2 integration
remain deployment verification items.

A background shutdown failure can skip database closure.
This limitation remains recorded for subsequent hardening.

## Integration Verification Evidence

| Test | Result |
| --- | --- |
| Unsafe production configuration | 22 checks passed |
| Authentication rate limiting | 51 HTTP requests |
| General API rate limiting | 184 HTTP requests |
| IP and user isolation | 20 HTTP requests |
| Concurrent rate limiting | 200 HTTP requests |
| Maximum concurrent batch | 100 requests |
| Concurrent quota overshoot | 0 |
| Independent server processes | 2 |
| Shared quota verification | 104 HTTP requests |
| Shared quota overshoot | 0 |
| Rate limit lifecycle | 26 checks passed |
| TLS remediation policy | 18 checks passed |
| Shutdown execution | 22 checks passed |

The rate limit tests used actual local MySQL counters.
Test-created counters were removed after execution.
The shutdown regression test preserved counts across 16 tables.

Table count preservation does not prove every individual
row value is unchanged.

## Deployment Requirements

Before production rollout:

1. Install the official AWS RDS CA bundle.
2. Configure DB_SSL_CA_PATH.
3. Verify actual RDS TLS and server identity validation.
4. Establish a safe production migration execution procedure.
5. Apply the rate limit and other pending database migrations.
6. Verify Nginx overwrites untrusted forwarded IP headers.
7. Prevent direct external access to the Express listener.
8. Reassess proxy trust when introducing ALB.
9. Configure HTTPS and HSTS at the appropriate edge layers.
10. Validate PM2 shutdown behavior and termination deadline.
11. Verify health and readiness behavior behind the ALB.
12. Verify production timeout compatibility with AI requests.
13. Verify distributed rate limiting across deployed instances.

Do not deploy the new backend before its required database
schema and TLS configuration are available.

## Remaining Limitations

- Actual AWS RDS TLS handshake not tested.
- Actual ALB and Auto Scaling deployment not tested.
- Actual PM2 and OS signal shutdown not tested.
- Automatic cleanup scheduling cadence not observed end to end.
- Fixed-window boundary bursts remain possible.
- Mixed rate limit configurations are not supported safely.
- Parser error response envelopes are not fully standardized.
- Full production security penetration testing not performed.

This document records local verification evidence, not a
guarantee of production security or deployment readiness.
