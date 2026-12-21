# HobbyStamp API Route Inventory

Generated from static Express route registrations in the backend source.

This is a route inventory, not an exhaustive OpenAPI contract.
Request schemas, response envelopes, authorization checks,
and middleware ordering remain defined by the implementation.

A direct authentication indicator means an authenticate reference
was found in the route registration. Its absence does not prove
that the endpoint is public.

| Method | Path | Mount resolved | Direct authentication reference | Validation reference | Source |
| --- | --- | --- | --- | --- | --- |
| POST | `/api/ai/me/hobby-analysis` | Yes | Yes | Yes | `backend/src/routes/ai.router.ts` |
| POST | `/api/ai/posts/:postId/summary` | Yes | Yes | Yes | `backend/src/routes/ai.router.ts` |
| POST | `/api/auth/login` | Yes | Not detected | Yes | `backend/src/routes/auth.routes.ts` |
| POST | `/api/auth/logout` | Yes | Not detected | Yes | `backend/src/routes/auth.routes.ts` |
| POST | `/api/auth/refresh` | Yes | Not detected | Yes | `backend/src/routes/auth.routes.ts` |
| POST | `/api/auth/signup` | Yes | Not detected | Yes | `backend/src/routes/auth.routes.ts` |
| DELETE | `/api/comments/:id` | Yes | Yes | Yes | `backend/src/routes/comment.routes.ts` |
| PATCH | `/api/comments/:id` | Yes | Yes | Yes | `backend/src/routes/comment.routes.ts` |
| GET | `/api/dashboard` | Yes | Yes | Not detected | `backend/src/routes/dashboard.routes.ts` |
| GET | `/api/hobbies` | Yes | Yes | Not detected | `backend/src/routes/hobby.routes.ts` |
| DELETE | `/api/hobbies/:id/pin` | Yes | Yes | Yes | `backend/src/routes/hobby.routes.ts` |
| POST | `/api/hobbies/:id/pin` | Yes | Yes | Yes | `backend/src/routes/hobby.routes.ts` |
| GET | `/api/hobby-records` | Yes | Yes | Not detected | `backend/src/routes/hobby-record.routes.ts` |
| POST | `/api/hobby-records` | Yes | Yes | Yes | `backend/src/routes/hobby-record.routes.ts` |
| DELETE | `/api/hobby-records/:id` | Yes | Yes | Yes | `backend/src/routes/hobby-record.routes.ts` |
| GET | `/api/hobby-records/:id` | Yes | Yes | Yes | `backend/src/routes/hobby-record.routes.ts` |
| PATCH | `/api/hobby-records/:id` | Yes | Yes | Yes | `backend/src/routes/hobby-record.routes.ts` |
| GET | `/api/hobby-records/hobby/:hobbyId` | Yes | Yes | Yes | `backend/src/routes/hobby-record.routes.ts` |
| GET | `/api/mypage` | Yes | Yes | Not detected | `backend/src/routes/mypage.routes.ts` |
| GET | `/api/posts` | Yes | Not detected | Not detected | `backend/src/routes/post.route.ts` |
| POST | `/api/posts` | Yes | Yes | Yes | `backend/src/routes/post.route.ts` |
| DELETE | `/api/posts/:id` | Yes | Yes | Yes | `backend/src/routes/post.route.ts` |
| GET | `/api/posts/:id` | Yes | Not detected | Yes | `backend/src/routes/post.route.ts` |
| PUT | `/api/posts/:id` | Yes | Yes | Yes | `backend/src/routes/post.route.ts` |
| GET | `/api/posts/:postId/comments` | Yes | Not detected | Yes | `backend/src/routes/comment.routes.ts` |
| POST | `/api/posts/:postId/comments` | Yes | Yes | Yes | `backend/src/routes/comment.routes.ts` |
| GET | `/api/stamps` | Yes | Yes | Not detected | `backend/src/routes/stamp.routes.ts` |
| GET | `/api/stamps/summary` | Yes | Yes | Not detected | `backend/src/routes/stamp.routes.ts` |
| GET | `/health` | No | Not detected | Not detected | `backend/src/routes/health.routes.ts` |
| GET | `/ready` | No | Not detected | Not detected | `backend/src/routes/health.routes.ts` |

## Inventory limitations

- Route entries: 30.
- Unmapped relative entries: 2.
- Nonliteral registrations: 0.
- Dynamically mounted and chained routes may require manual review.
- Authorization and validation must be checked in service and middleware code.

## Existing detailed documentation

- [Idempotency OpenAPI specification](../backend/docs/idempotency.openapi.json)
- [Idempotency stabilization](../backend/docs/idempotency-stabilization.md)
- [Operational security](../backend/docs/operational-security.md)
- [Database ERD](hobbystamp_erd.md)
