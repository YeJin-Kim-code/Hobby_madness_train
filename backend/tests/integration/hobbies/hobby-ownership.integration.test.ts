import { getAllowedTestDatabaseAccounts } from "../../setup/test-db-safety.setup";
import { loadTestEnvironment } from "../../setup/test-env.setup";
import { useRealTestApplication } from "../../helpers/real-app.helper";
import { createUserFixture } from "../../fixtures/user.factory";
import { extractAccessToken } from "../../helpers/auth-cookie.helper";

import { describe, it, expect } from "vitest";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import type { Hobby } from "../../../src/entities/hobby.entity";

describe("Hobby ownership and invalid identifiers", () => {
  const runtime = useRealTestApplication();

  const expected = [
    {
      name: "\uB4F1\uC0B0",
      description: "\uC0B0\uC744 \uC624\uB974\uBA70 \uCCB4\uB825\uACFC \uC131\uCDE8\uAC10\uC744 \uC313\uB294 \uCDE8\uBBF8"
    },
    {
      name: "\uB3C5\uC11C",
      description: "\uCC45\uC744 \uC77D\uACE0 \uC0DD\uAC01\uC744 \uAE30\uB85D\uD558\uB294 \uCDE8\uBBF8"
    },
    {
      name: "\uC6B4\uB3D9",
      description: "\uBAB8\uC744 \uC6C0\uC9C1\uC774\uBA70 \uAC74\uAC15\uC744 \uAD00\uB9AC\uD558\uB294 \uCDE8\uBBF8"
    },
    {
      name: "\uADF8\uB9BC",
      description: "\uADF8\uB9BC\uC744 \uADF8\uB9AC\uBA70 \uAC10\uC815\uACFC \uC544\uC774\uB514\uC5B4\uB97C \uD45C\uD604\uD558\uB294 \uCDE8\uBBF8"
    },
    {
      name: "\uC694\uB9AC",
      description: "\uC74C\uC2DD\uC744 \uB9CC\uB4E4\uBA70 \uC990\uAC70\uC6C0\uACFC \uC131\uCDE8\uAC10\uC744 \uB290\uB07C\uB294 \uCDE8\uBBF8"
    }
  ];

  async function assertSafeDatabase() {
    expect(process.env.NODE_ENV).toBe("test");

    const source = runtime.getDataSource();

    expect(source.isInitialized).toBe(true);

    const rows = await source.query(
      "SELECT DATABASE() AS db, CURRENT_USER() AS account"
    );

    expect(rows[0]?.db).toBe("hobbystamp_test");

    expect(getAllowedTestDatabaseAccounts(loadTestEnvironment())).toContain(rows[0]?.account);
  }

  function repository() {
    return runtime.getDataSource()
      .getRepository<Hobby>("Hobby");
  }

  async function seed() {
    await assertSafeDatabase();

    const load = createRequire(
      resolve("package.json")
    );

    const sourceModule = load(
      "./dist/config/data-source.js"
    );

    expect(sourceModule.AppDataSource)
      .toBe(runtime.getDataSource());

    const seedModule = load(
      "./dist/seeds/hobby.seed.js"
    );

    expect(typeof seedModule.seedHobbies)
      .toBe("function");

    await seedModule.seedHobbies();
  }

  async function readAll() {
    return repository().find({
      order: { id: "ASC" }
    });
  }

  async function createHobby(
    name: string,
    description: string | null
  ) {
    await assertSafeDatabase();

    const repo = repository();

    return repo.save(
      repo.create({ name, description })
    );
  }

  async function loginUser() {
    const fixture = createUserFixture();

    const client = runtime.createClient();

    const signup = await client.post(
      "/api/auth/signup",
      {
        body: {
          email: fixture.email,
          password: fixture.password,
          nickname: fixture.nickname
        }
      }
    );

    expect(signup.status).toBe(201);

    const login = await client.post(
      "/api/auth/login",
      {
        body: {
          email: fixture.email,
          password: fixture.password
        }
      }
    );

    expect(login.status).toBe(200);

    return extractAccessToken(login);
  }


  async function getHobbies(accessToken: string) {
    const response = await runtime.createClient().get(
      "/api/hobbies",
      { accessToken }
    );

    expect(response.status).toBe(200);

    expect(Array.isArray(response.body.data)).toBe(true);

    return response.body.data as Array<{
      id: number | string;
      name: string;
      description: string | null;
      isPinned: boolean;
    }>;
  }

  async function pin(
    accessToken: string,
    hobbyId: number | string
  ) {
    const response = await runtime.createClient().post(
      "/api/hobbies/" + hobbyId + "/pin",
      { accessToken }
    );

    expect(response.status).toBe(200);
  }

  async function unpin(
    accessToken: string,
    hobbyId: number | string
  ) {
    const response = await runtime.createClient().delete(
      "/api/hobbies/" + hobbyId + "/pin",
      { accessToken }
    );

    expect(response.status).toBe(200);
  }


  async function pinnedIds(token: string) {
    return (await getHobbies(token))
      .filter(row => row.isPinned)
      .map(row => String(row.id))
      .sort();
  }

  async function requestPin(
    method: "POST" | "DELETE",
    id: string,
    accessToken?: string
  ) {
    const client = runtime.createClient();

    const url = "/api/hobbies/" +
      encodeURIComponent(id) + "/pin";

    const options = accessToken
      ? { accessToken }
      : {};

    return method === "POST"
      ? client.post(url, options)
      : client.delete(url, options);
  }

  async function expectMissingPin(
    token: string,
    hobbyId: number | string
  ) {
    const response = await requestPin(
      "DELETE",
      String(hobbyId),
      token
    );

    expect(response.status).toBe(404);

    expect(response.body.success).toBe(false);
  }

  it("does not remove another user's pinned hobby", async () => {
    const hobby = await createHobby(
      "Ownership isolation hobby",
      null
    );

    const tokenA = await loginUser();
    const tokenB = await loginUser();

    await pin(tokenA, hobby.id);

    const before = await readAll();

    await expectMissingPin(tokenB, hobby.id);

    expect(await pinnedIds(tokenA))
      .toEqual([String(hobby.id)]);

    expect(await pinnedIds(tokenB)).toEqual([]);

    expect(await readAll()).toEqual(before);
  });

  it("allows independent pins for the same catalog entry", async () => {
    const hobby = await createHobby(
      "Shared catalog hobby",
      null
    );

    const tokenA = await loginUser();
    const tokenB = await loginUser();

    await pin(tokenA, hobby.id);
    await pin(tokenB, hobby.id);

    expect(await pinnedIds(tokenA))
      .toEqual([String(hobby.id)]);

    expect(await pinnedIds(tokenB))
      .toEqual([String(hobby.id)]);

    await unpin(tokenA, hobby.id);

    expect(await pinnedIds(tokenA)).toEqual([]);

    expect(await pinnedIds(tokenB))
      .toEqual([String(hobby.id)]);
  });

  it("isolates multiple pinned hobbies across users", async () => {
    const first = await createHobby(
      "First ownership hobby",
      null
    );

    const second = await createHobby(
      "Second ownership hobby",
      null
    );

    const third = await createHobby(
      "Third ownership hobby",
      null
    );

    const tokenA = await loginUser();
    const tokenB = await loginUser();

    await pin(tokenA, first.id);
    await pin(tokenA, second.id);

    await pin(tokenB, second.id);
    await pin(tokenB, third.id);

    await expectMissingPin(tokenA, third.id);
    await expectMissingPin(tokenB, first.id);

    expect(await pinnedIds(tokenA)).toEqual(
      [String(first.id), String(second.id)].sort()
    );

    expect(await pinnedIds(tokenB)).toEqual(
      [String(second.id), String(third.id)].sort()
    );
  });

  it.each(["POST", "DELETE"] as const)(
    "rejects unauthenticated %s requests",
    async method => {
      const hobby = await createHobby(
        "Authentication ownership hobby",
        null
      );

      const token = await loginUser();

      await pin(token, hobby.id);

      const before = await readAll();

      const response = await requestPin(
        method,
        String(hobby.id)
      );

      expect(response.status).toBe(401);

      expect(response.body.success).toBe(false);

      expect(await pinnedIds(token))
        .toEqual([String(hobby.id)]);

      expect(await readAll()).toEqual(before);
    }
  );

  const invalidIds = [
    "0",
    "-1",
    "-100",
    "1.5",
    "0.01",
    "abc",
    "1abc",
    "NaN",
    "Infinity",
    "9007199254740992"
  ];

  const invalidCases = invalidIds.flatMap(
    id => [
      { method: "POST" as const, id },
      { method: "DELETE" as const, id }
    ]
  );

  it.each(invalidCases)(
    "rejects $method with invalid hobby ID $id",
    async ({ method, id }) => {
      const hobby = await createHobby(
        "Invalid identifier control hobby",
        null
      );

      const token = await loginUser();

      await pin(token, hobby.id);

      const before = await readAll();

      const response = await requestPin(
        method,
        id,
        token
      );

      expect(response.status).toBe(400);

      expect(response.body.success).toBe(false);

      expect(await pinnedIds(token))
        .toEqual([String(hobby.id)]);

      expect(await readAll()).toEqual(before);
    }
  );

  it("rejects pinning a nonexistent catalog entry", async () => {
    const existing = await createHobby(
      "Existing catalog control",
      null
    );

    const removed = await createHobby(
      "Missing catalog target",
      null
    );

    await assertSafeDatabase();

    expect(
      (await repository().delete({
        id: removed.id
      })).affected
    ).toBe(1);

    const token = await loginUser();

    await pin(token, existing.id);

    const before = await readAll();

    const response = await requestPin(
      "POST",
      String(removed.id),
      token
    );

    expect(response.status).toBe(404);

    expect(response.body.success).toBe(false);

    expect(await pinnedIds(token))
      .toEqual([String(existing.id)]);

    expect(await readAll()).toEqual(before);
  });

  it("handles unpinning a nonexistent catalog entry safely", async () => {
    const existing = await createHobby(
      "Unpin control hobby",
      null
    );

    const removed = await createHobby(
      "Removed unpin target",
      null
    );

    await assertSafeDatabase();

    expect(
      (await repository().delete({
        id: removed.id
      })).affected
    ).toBe(1);

    const token = await loginUser();

    await pin(token, existing.id);

    const before = await readAll();

    const response = await requestPin(
      "DELETE",
      String(removed.id),
      token
    );

    expect([200, 404]).toContain(response.status);

    if (response.status === 404) {
      expect(response.body.success).toBe(false);
    }

    expect(await pinnedIds(token))
      .toEqual([String(existing.id)]);

    expect(await readAll()).toEqual(before);
  });

  it("remains usable after rejected identifier requests", async () => {
    const hobby = await createHobby(
      "Recovery catalog hobby",
      null
    );

    const token = await loginUser();

    for (const id of ["0", "-1", "abc"]) {
      const response = await requestPin(
        "POST",
        id,
        token
      );

      expect(response.status).toBe(400);
    }

    expect(await pinnedIds(token)).toEqual([]);

    await pin(token, hobby.id);

    expect(await pinnedIds(token))
      .toEqual([String(hobby.id)]);

    await unpin(token, hobby.id);

    expect(await pinnedIds(token)).toEqual([]);
  });
});
