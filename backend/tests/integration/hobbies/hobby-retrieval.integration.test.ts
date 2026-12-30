import { getAllowedTestDatabaseAccounts } from "../../setup/test-db-safety.setup";
import { loadTestEnvironment } from "../../setup/test-env.setup";
import { useRealTestApplication } from "../../helpers/real-app.helper";
import { createUserFixture } from "../../fixtures/user.factory";
import { extractAccessToken } from "../../helpers/auth-cookie.helper";

import { describe, it, expect } from "vitest";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import type { Hobby } from "../../../src/entities/hobby.entity";

describe("Hobby catalog retrieval", () => {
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

  it("returns the catalog for an authenticated user", async () => {
    await seed();

    const token = await loginUser();

    const rows = await getHobbies(token);

    expect(rows).toHaveLength(5);

    expect(
      rows.every(row => row.isPinned === false)
    ).toBe(true);
  });

  it("returns an empty array when the catalog is empty", async () => {
    expect(await readAll()).toHaveLength(0);

    const token = await loginUser();

    expect(await getHobbies(token)).toEqual([]);
  });

  it("returns all seeded names and descriptions accurately", async () => {
    await seed();

    const token = await loginUser();

    const rows = await getHobbies(token);

    expect(rows).toHaveLength(expected.length);

    expect(
      rows.map(row => ({
        name: row.name,
        description: row.description
      }))
    ).toEqual(expect.arrayContaining(expected));
  });

  it("returns hobbies in ascending identifier order", async () => {
    await createHobby("Zebra hobby", null);
    await createHobby("Alpha hobby", null);
    await createHobby("Middle hobby", null);

    const token = await loginUser();

    const rows = await getHobbies(token);

    expect(rows).toHaveLength(3);

    const ids = rows.map(row => Number(row.id));

    expect(
      ids.every(id => Number.isSafeInteger(id) && id > 0)
    ).toBe(true);

    expect(ids).toEqual(
      [...ids].sort((a, b) => a - b)
    );

    expect(rows.map(row => row.name)).toEqual([
      "Zebra hobby",
      "Alpha hobby",
      "Middle hobby"
    ]);
  });

  it("returns only the documented catalog response fields", async () => {
    await seed();

    const token = await loginUser();

    const rows = await getHobbies(token);

    for (const row of rows) {
      expect(Object.keys(row).sort()).toEqual([
        "description",
        "id",
        "isPinned",
        "name"
      ]);

      expect(typeof row.name).toBe("string");

      expect(typeof row.isPinned).toBe("boolean");
    }

    const stored = await readAll();

    expect(
      rows.map(row => ({
        id: String(row.id),
        name: row.name,
        description: row.description
      }))
    ).toEqual(
      stored.map(row => ({
        id: String(row.id),
        name: row.name,
        description: row.description
      }))
    );
  });

  it("preserves null optional descriptions in API responses", async () => {
    const hobby = await createHobby(
      "Nullable description hobby",
      null
    );

    const token = await loginUser();

    const rows = await getHobbies(token);

    expect(rows).toHaveLength(1);

    expect(String(rows[0]?.id))
      .toBe(String(hobby.id));

    expect(rows[0]?.description).toBeNull();

    expect(rows[0]?.isPinned).toBe(false);
  });

  it("returns independent pinned states for different users", async () => {
    const first = await createHobby("First hobby", null);
    const second = await createHobby("Second hobby", null);

    const tokenA = await loginUser();
    const tokenB = await loginUser();

    await pin(tokenA, first.id);
    await pin(tokenB, second.id);

    const rowsA = await getHobbies(tokenA);
    const rowsB = await getHobbies(tokenB);

    expect(rowsA).toHaveLength(2);
    expect(rowsB).toHaveLength(2);

    expect(
      rowsA.filter(row => row.isPinned)
        .map(row => String(row.id))
    ).toEqual([String(first.id)]);

    expect(
      rowsB.filter(row => row.isPinned)
        .map(row => String(row.id))
    ).toEqual([String(second.id)]);
  });

  it("reflects unpin operations without removing catalog entries", async () => {
    const hobby = await createHobby(
      "Unpin retrieval hobby",
      "Catalog entry remains"
    );

    const token = await loginUser();

    await pin(token, hobby.id);

    const pinned = await getHobbies(token);

    expect(pinned).toHaveLength(1);
    expect(pinned[0]?.isPinned).toBe(true);

    await unpin(token, hobby.id);

    const unpinned = await getHobbies(token);

    expect(unpinned).toHaveLength(1);
    expect(unpinned[0]?.isPinned).toBe(false);

    expect(String(unpinned[0]?.id))
      .toBe(String(hobby.id));

    expect(unpinned[0]?.description)
      .toBe("Catalog entry remains");
  });

  it("rejects catalog retrieval without authentication", async () => {
    await seed();

    const before = await readAll();

    const response = await runtime.createClient().get(
      "/api/hobbies"
    );

    expect(response.status).toBe(401);

    expect(response.body.success).toBe(false);

    expect(response.body.data).toBeUndefined();

    expect(await readAll()).toEqual(before);
  });

  it("does not expose an unsupported catalog detail endpoint", async () => {
    const hobby = await createHobby(
      "Detail route contract",
      null
    );

    const token = await loginUser();

    const before = await readAll();

    const response = await runtime.createClient().get(
      "/api/hobbies/" + hobby.id,
      { accessToken: token }
    );

    expect([404, 405]).toContain(response.status);

    expect(await readAll()).toEqual(before);

    const rows = await getHobbies(token);

    expect(rows).toHaveLength(1);

    expect(String(rows[0]?.id))
      .toBe(String(hobby.id));
  });
});
