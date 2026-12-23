import { randomUUID, createHash } from "node:crypto";
import { createRequire } from "node:module";
import { resolve } from "node:path";

import { describe, it, expect, vi } from "vitest";

import { useRealTestApplication } from "../../helpers/real-app.helper";
import { createUserFixture } from "../../fixtures/user.factory";

import type {
  RegisterIdempotencyRequest,
  OwnedIdempotencyRequest
} from "../../../src/services/idempotency.service";

const loadCompiled = createRequire(
  resolve("package.json")
);

function service() {
  return loadCompiled(
    "./dist/services/idempotency.service.js"
  ) as typeof import(
    "../../../src/services/idempotency.service"
  );
}

function executor() {
  return loadCompiled(
    "./dist/services/idempotency-executor.service.js"
  ) as typeof import(
    "../../../src/services/idempotency-executor.service"
  );
}

function config() {
  return (
    loadCompiled(
      "./dist/config/idempotency.config.js"
    ) as typeof import(
      "../../../src/config/idempotency.config"
    )
  ).idempotencyConfig;
}

describe("Idempotency lease ownership and cleanup integration", () => {
  const runtime = useRealTestApplication();

  type RequestKey = Pick<
    RegisterIdempotencyRequest,
    "scope" | "key"
  >;

  type LedgerRow = {
    id: string;
    status: string;
    fingerprint: string;
    owner_token: string | null;
    response_status_code: number | null;
    lease_ms: string | null;
    ttl_ms: string;
  };

  async function assertSafeDatabase() {
    expect(process.env.NODE_ENV).toBe("test");

    const source = runtime.getDataSource();

    expect(source.isInitialized).toBe(true);

    const rows = await source.query(
      "SELECT DATABASE() AS database_name"
    );

    expect(rows[0].database_name)
      .toBe("hobbystamp_test");
  }

  function manager() {
    return runtime.getDataSource().manager;
  }

  async function createUserId() {
    await assertSafeDatabase();

    const fixture = createUserFixture();

    const signup = await runtime.createClient().post(
      "/api/auth/signup",
      {
        body: {
          email: fixture.email,
          password: fixture.password,
          nickname: fixture.nickname
        }
      }
    );

    expect(
      signup.status,
      JSON.stringify(signup.body)
    ).toBe(201);

    const rows = await manager().query(
      "SELECT id FROM users WHERE email = ?",
      [fixture.email]
    );

    expect(rows).toHaveLength(1);

    const id = Number(rows[0].id);

    expect(Number.isSafeInteger(id)).toBe(true);
    expect(id).toBeGreaterThan(0);

    return id;
  }

  function fingerprint(label: string) {
    return createHash("sha256")
      .update(label, "utf8")
      .digest("hex");
  }

  function request(
    userId: number,
    label = "original payload"
  ): RegisterIdempotencyRequest {
    return {
      scope: {
        userId,
        apiScope: "POST_CREATE"
      },
      key: randomUUID(),
      fingerprint: fingerprint(label)
    };
  }

  async function register(
    input: RegisterIdempotencyRequest
  ): Promise<OwnedIdempotencyRequest> {
    await assertSafeDatabase();

    const result = await service()
      .registerIdempotencyRequest(
        manager(),
        input
      );

    expect(result.kind).toBe("REGISTERED");

    if (result.kind !== "REGISTERED") {
      throw new Error("Idempotency registration failed");
    }

    expect(result.ownerToken).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
    );

    return {
      ...input,
      ownerToken: result.ownerToken
    };
  }

  async function readRow(
    input: RequestKey
  ): Promise<LedgerRow> {
    await assertSafeDatabase();

    const rows = await manager().query(
      `
      SELECT
        CAST(id AS CHAR) AS id,
        status,
        request_fingerprint AS fingerprint,
        owner_token,
        response_status_code,
        CAST(
          TIMESTAMPDIFF(
            MICROSECOND,
            updated_at,
            lease_expires_at
          ) DIV 1000 AS CHAR
        ) AS lease_ms,
        CAST(
          TIMESTAMPDIFF(
            MICROSECOND,
            updated_at,
            expires_at
          ) DIV 1000 AS CHAR
        ) AS ttl_ms
      FROM idempotency_records
      WHERE user_id = ?
        AND api_scope = ?
        AND idempotency_key = ?
      `,
      [
        input.scope.userId,
        input.scope.apiScope,
        input.key
      ]
    );

    expect(rows).toHaveLength(1);

    return rows[0] as LedgerRow;
  }

  async function lookup(input: RequestKey) {
    return service().findIdempotencyRequest(
      manager(),
      input.scope,
      input.key
    );
  }

  async function expireLease(input: RequestKey) {
    await assertSafeDatabase();

    const result = await manager().query(
      `
      UPDATE idempotency_records
      SET
        created_at = TIMESTAMPADD(
          MINUTE, -2, UTC_TIMESTAMP(3)
        ),
        updated_at = TIMESTAMPADD(
          MINUTE, -2, UTC_TIMESTAMP(3)
        ),
        lease_expires_at = TIMESTAMPADD(
          SECOND, -1, UTC_TIMESTAMP(3)
        )
      WHERE user_id = ?
        AND api_scope = ?
        AND idempotency_key = ?
        AND status = 'PROCESSING'
      `,
      [
        input.scope.userId,
        input.scope.apiScope,
        input.key
      ]
    );

    expect(Number(result.affectedRows)).toBe(1);

    expect((await lookup(input)).kind)
      .toBe("LEASE_EXPIRED");
  }

  async function expireKey(input: RequestKey) {
    await assertSafeDatabase();

    const result = await manager().query(
      `
      UPDATE idempotency_records
      SET
        created_at = TIMESTAMPADD(
          HOUR, -3, UTC_TIMESTAMP(3)
        ),
        updated_at = TIMESTAMPADD(
          HOUR, -3, UTC_TIMESTAMP(3)
        ),
        expires_at = TIMESTAMPADD(
          HOUR, -1, UTC_TIMESTAMP(3)
        ),
        lease_expires_at = CASE
          WHEN status = 'PROCESSING'
          THEN TIMESTAMPADD(
            HOUR, -2, UTC_TIMESTAMP(3)
          )
          ELSE NULL
        END
      WHERE user_id = ?
        AND api_scope = ?
        AND idempotency_key = ?
      `,
      [
        input.scope.userId,
        input.scope.apiScope,
        input.key
      ]
    );

    expect(Number(result.affectedRows)).toBe(1);
  }

  async function complete(
    input: OwnedIdempotencyRequest,
    label: string
  ) {
    const expected = {
      statusCode: 201,
      body: {
        data: {
          label
        }
      }
    };

    const operation = vi.fn(
      async () => expected
    );

    const response = await service()
      .executeOwnedIdempotencyRequest(
        manager(),
        input,
        operation
      );

    expect(response).toEqual(expected);

    expect(operation)
      .toHaveBeenCalledTimes(1);

    expect((await lookup(input)).kind)
      .toBe("COMPLETED");

    const row = await readRow(input);

    expect(row.owner_token).toBeNull();
    expect(row.lease_ms).toBeNull();
    expect(row.response_status_code).toBe(201);

    expect(Number(row.ttl_ms))
      .toBe(config().ttlHours * 3600000);

    expect(
      await service().readCompletedIdempotencyResponse(
        manager(),
        input
      )
    ).toEqual(expected);

    return expected;
  }

  it("rejects duplicate acquisition during an active lease and protects current ownership", async () => {
    const userId = await createUserId();

    const input = request(userId);

    const owner = await register(input);

    const before = await readRow(input);

    expect(before.status)
      .toBe("PROCESSING");

    expect(before.owner_token)
      .toBe(owner.ownerToken);

    expect(Number(before.lease_ms))
      .toBe(config().leaseMs);

    expect(Number(before.ttl_ms))
      .toBe(config().ttlHours * 3600000);

    expect((await lookup(input)).kind)
      .toBe("PROCESSING");

    expect(
      await service().registerIdempotencyRequest(
        manager(),
        input
      )
    ).toEqual({
      kind: "DUPLICATE"
    });

    expect(
      await service().reacquireIdempotencyRequest(
        manager(),
        input
      )
    ).toEqual({
      kind: "NOT_ACQUIRED"
    });

    const wrongOwner = {
      ...owner,
      ownerToken: randomUUID()
    };

    const blockedOperation = vi.fn(
      async () => ({
        statusCode: 201,
        body: { data: "must not execute" }
      })
    );

    await expect(
      service().executeOwnedIdempotencyRequest(
        manager(),
        wrongOwner,
        blockedOperation
      )
    ).rejects.toMatchObject({
      statusCode: 409,
      code: "IDEMPOTENCY_OWNERSHIP_LOST"
    });

    expect(blockedOperation)
      .not.toHaveBeenCalled();

    expect(
      await service().markIdempotencyRequestFailed(
        manager(),
        wrongOwner
      )
    ).toBe(false);

    expect(await readRow(input))
      .toEqual(before);

    await complete(
      owner,
      "current owner completed"
    );
  });

  it("allows exactly one concurrent expired lease reclamation and fences stale owners", async () => {
    const userId = await createUserId();

    const input = request(userId);

    const previousOwner = await register(input);

    await expireLease(input);

    const results = await Promise.all(
      Array.from(
        { length: 6 },
        () => service().reacquireIdempotencyRequest(
          manager(),
          input
        )
      )
    );

    const acquired = results.filter(
      item => item.kind === "ACQUIRED"
    );

    const rejected = results.filter(
      item => item.kind === "NOT_ACQUIRED"
    );

    expect(acquired).toHaveLength(1);
    expect(rejected).toHaveLength(5);

    const winner = acquired[0];

    if (!winner || winner.kind !== "ACQUIRED") {
      throw new Error("Reacquisition winner missing");
    }

    expect(winner.ownerToken)
      .not.toBe(previousOwner.ownerToken);

    const currentOwner = {
      ...input,
      ownerToken: winner.ownerToken
    };

    const renewed = await readRow(input);

    expect(renewed.status)
      .toBe("PROCESSING");

    expect(renewed.owner_token)
      .toBe(currentOwner.ownerToken);

    expect(Number(renewed.lease_ms))
      .toBe(config().leaseMs);

    expect(Number(renewed.ttl_ms))
      .toBe(config().ttlHours * 3600000);

    const staleOperation = vi.fn(
      async () => ({
        statusCode: 201,
        body: { data: "stale result" }
      })
    );

    await expect(
      service().executeOwnedIdempotencyRequest(
        manager(),
        previousOwner,
        staleOperation
      )
    ).rejects.toMatchObject({
      statusCode: 409,
      code: "IDEMPOTENCY_OWNERSHIP_LOST"
    });

    expect(staleOperation)
      .not.toHaveBeenCalled();

    expect(
      await service().markIdempotencyRequestFailed(
        manager(),
        previousOwner
      )
    ).toBe(false);

    expect(await readRow(input))
      .toEqual(renewed);

    await complete(
      currentOwner,
      "renewed owner completed"
    );

    expect(
      await service().reacquireIdempotencyRequest(
        manager(),
        input
      )
    ).toEqual({
      kind: "NOT_ACQUIRED"
    });
  });

  it("reacquires a failed request only with the matching fingerprint", async () => {
    const userId = await createUserId();

    const input = request(userId);

    const original = await register(input);

    expect(
      await service().markIdempotencyRequestFailed(
        manager(),
        original
      )
    ).toBe(true);

    expect((await lookup(input)).kind)
      .toBe("FAILED");

    const failed = await readRow(input);

    expect(failed.owner_token).toBeNull();

    expect(failed.lease_ms).toBeNull();

    expect(failed.response_status_code)
      .toBeNull();

    expect(
      await service().reacquireIdempotencyRequest(
        manager(),
        {
          ...input,
          fingerprint: fingerprint(
            "different payload"
          )
        }
      )
    ).toEqual({
      kind: "NOT_ACQUIRED"
    });

    expect(await readRow(input))
      .toEqual(failed);

    const result = await service()
      .reacquireIdempotencyRequest(
        manager(),
        input
      );

    expect(result.kind).toBe("ACQUIRED");

    if (result.kind !== "ACQUIRED") {
      throw new Error("Failed request reacquisition missing");
    }

    expect(result.ownerToken)
      .not.toBe(original.ownerToken);

    expect(
      await service().markIdempotencyRequestFailed(
        manager(),
        original
      )
    ).toBe(false);

    await complete(
      {
        ...input,
        ownerToken: result.ownerToken
      },
      "failed request recovered"
    );
  });

  it("replaces an expired completed key and executes the new request instead of replaying stale data", async () => {
    const userId = await createUserId();

    const key = randomUUID();

    const context = {
      userId,
      apiScope: "POST_CREATE" as const,
      key,
      method: "POST",
      params: {},
      query: {},
      body: {
        version: 1
      }
    };

    const firstOperation = vi.fn(
      async () => ({
        statusCode: 201,
        body: {
          data: { version: 1 }
        }
      })
    );

    const first = await executor()
      .executeIdempotentRequest(
        manager(),
        {
          context,
          operation: firstOperation
        }
      );

    expect(first.replayed).toBe(false);

    expect(firstOperation)
      .toHaveBeenCalledTimes(1);

    const keyReference = {
      scope: {
        userId,
        apiScope: "POST_CREATE" as const
      },
      key
    };

    const firstRow = await readRow(keyReference);

    await expireKey(keyReference);

    expect(
      (await lookup(keyReference)).kind
    ).toBe("EXPIRED");

    const secondOperation = vi.fn(
      async () => ({
        statusCode: 201,
        body: {
          data: { version: 2 }
        }
      })
    );

    const changedContext = {
      ...context,
      body: {
        version: 2
      }
    };

    const second = await executor()
      .executeIdempotentRequest(
        manager(),
        {
          context: changedContext,
          operation: secondOperation
        }
      );

    expect(second).toEqual({
      statusCode: 201,
      body: {
        data: { version: 2 }
      },
      replayed: false
    });

    expect(secondOperation)
      .toHaveBeenCalledTimes(1);

    const secondRow = await readRow(keyReference);

    expect(secondRow.id)
      .not.toBe(firstRow.id);

    expect(secondRow.fingerprint)
      .not.toBe(firstRow.fingerprint);

    const replay = await executor()
      .executeIdempotentRequest(
        manager(),
        {
          context: changedContext,
          operation: secondOperation
        }
      );

    expect(replay).toEqual({
      ...second,
      replayed: true
    });

    expect(firstOperation)
      .toHaveBeenCalledTimes(1);

    expect(secondOperation)
      .toHaveBeenCalledTimes(1);

    expect(await readRow(keyReference))
      .toEqual(secondRow);
  });

  it("cleans expired terminal states while preserving active and recoverable processing states", async () => {
    const userId = await createUserId();

    const expiredCompleted =
      await register(request(userId, "expired completed"));

    const expiredFailed =
      await register(request(userId, "expired failed"));

    const validCompleted =
      await register(request(userId, "valid completed"));

    const validFailed =
      await register(request(userId, "valid failed"));

    const expiredProcessing =
      await register(request(userId, "expired processing"));

    const activeProcessing =
      await register(request(userId, "active processing"));

    await complete(
      expiredCompleted,
      "expired completed fixture"
    );

    await complete(
      validCompleted,
      "valid completed fixture"
    );

    expect(
      await service().markIdempotencyRequestFailed(
        manager(),
        expiredFailed
      )
    ).toBe(true);

    expect(
      await service().markIdempotencyRequestFailed(
        manager(),
        validFailed
      )
    ).toBe(true);

    await expireKey(expiredCompleted);
    await expireKey(expiredFailed);
    await expireKey(expiredProcessing);

    const preservedBefore = await Promise.all([
      readRow(validCompleted),
      readRow(validFailed),
      readRow(expiredProcessing),
      readRow(activeProcessing)
    ]);

    const controller = service()
      .startIdempotencyCleanup(
        manager()
      );

    try {
      let removed = 0;

      // Also supports a configured cleanup batch of 1.
      for (
        let index = 0;
        index < 2 && removed < 2;
        index++
      ) {
        removed += await controller.runOnce();
      }

      expect(removed).toBe(2);

      expect(await controller.runOnce())
        .toBe(0);
    } finally {
      await controller.stop();
    }

    expect(await controller.runOnce())
      .toBe(0);

    expect((await lookup(expiredCompleted)).kind)
      .toBe("NOT_FOUND");

    expect((await lookup(expiredFailed)).kind)
      .toBe("NOT_FOUND");

    expect((await lookup(validCompleted)).kind)
      .toBe("COMPLETED");

    expect((await lookup(validFailed)).kind)
      .toBe("FAILED");

    expect((await lookup(expiredProcessing)).kind)
      .toBe("LEASE_EXPIRED");

    expect((await lookup(activeProcessing)).kind)
      .toBe("PROCESSING");

    const preservedAfter = await Promise.all([
      readRow(validCompleted),
      readRow(validFailed),
      readRow(expiredProcessing),
      readRow(activeProcessing)
    ]);

    expect(preservedAfter)
      .toEqual(preservedBefore);
  });

  async function seedExpiredFailedRows(
    userId: number,
    count: number
  ) {
    await assertSafeDatabase();

    expect(Number.isSafeInteger(count)).toBe(true);
    expect(count).toBeGreaterThan(0);
    expect(count).toBeLessThanOrEqual(10001);

    const chunkSize = 200;

    for (
      let offset = 0;
      offset < count;
      offset += chunkSize
    ) {
      const size = Math.min(
        chunkSize,
        count - offset
      );

      const values: string[] = [];

      const parameters: unknown[] = [];

      for (let index = 0; index < size; index++) {
        values.push(`
          (
            ?, ?, ?, ?, 'FAILED',
            NULL, NULL, NULL, NULL,
            TIMESTAMPADD(HOUR, -3, UTC_TIMESTAMP(3)),
            TIMESTAMPADD(HOUR, -3, UTC_TIMESTAMP(3)),
            TIMESTAMPADD(HOUR, -1, UTC_TIMESTAMP(3))
          )
        `);

        parameters.push(
          userId,
          "POST_CREATE",
          randomUUID(),
          fingerprint(
            "cleanup fixture " + (offset + index)
          )
        );
      }

      await manager().query(
        `
        INSERT INTO idempotency_records (
          user_id,
          api_scope,
          idempotency_key,
          request_fingerprint,
          status,
          owner_token,
          lease_expires_at,
          response_status_code,
          response_body,
          created_at,
          updated_at,
          expires_at
        )
        VALUES
        ` + values.join(","),
        parameters
      );
    }
  }

  it("enforces the configured cleanup batch and removes the oldest expired records first", async () => {
    const userId = await createUserId();

    const batchSize = config().cleanupBatchSize;

    expect(batchSize).toBeGreaterThanOrEqual(1);

    expect(batchSize).toBeLessThanOrEqual(10000);

    await seedExpiredFailedRows(
      userId,
      batchSize + 1
    );

    const before = await manager().query(
      `
      SELECT CAST(id AS CHAR) AS id
      FROM idempotency_records
      WHERE user_id = ?
      ORDER BY expires_at ASC, id ASC
      `,
      [userId]
    );

    expect(before)
      .toHaveLength(batchSize + 1);

    const last = before[
      before.length - 1
    ];

    expect(last).toBeDefined();

    expect(
      await service().cleanupExpiredIdempotencyRecords(
        manager()
      )
    ).toBe(batchSize);

    const remaining = await manager().query(
      `
      SELECT CAST(id AS CHAR) AS id
      FROM idempotency_records
      WHERE user_id = ?
      `,
      [userId]
    );

    expect(remaining).toEqual([
      last
    ]);

    expect(
      await service().cleanupExpiredIdempotencyRecords(
        manager()
      )
    ).toBe(1);

    expect(
      await service().cleanupExpiredIdempotencyRecords(
        manager()
      )
    ).toBe(0);

    const finalRows = await manager().query(
      "SELECT COUNT(*) AS total FROM idempotency_records"
    );

    expect(Number(finalRows[0].total))
      .toBe(0);

    console.log(
      "Verified cleanup batch size:",
      batchSize
    );
  }, 30000);
});