import { getAllowedTestDatabaseAccounts } from "../../setup/test-db-safety.setup";
import { loadTestEnvironment } from "../../setup/test-env.setup";
import { useRealTestApplication } from "../../helpers/real-app.helper";
import { createUserFixture } from "../../fixtures/user.factory";
import { extractAccessToken } from "../../helpers/auth-cookie.helper";

import { describe, it, expect } from "vitest";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import type { Hobby } from "../../../src/entities/hobby.entity";

describe("Hobby catalog creation and persistence", () => {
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

  it("creates five default hobbies in an empty catalog", async () => {
    expect(await readAll()).toHaveLength(0);

    await seed();

    expect(await readAll()).toHaveLength(5);
  });

  it("persists the correct default names and descriptions", async () => {
    await seed();

    const rows = await readAll();

    expect(rows).toHaveLength(5);

    expect(
      rows.map(row => ({
        name: row.name,
        description: row.description
      }))
    ).toEqual(
      expect.arrayContaining(expected)
    );
  });

  it("does not create duplicates when seeding repeatedly", async () => {
    await seed();

    const before = await readAll();

    await seed();
    await seed();

    expect(await readAll()).toEqual(before);
  });

  it("creates only missing default hobbies", async () => {
    const first = expected[0]!;

    const existing = await createHobby(
      first.name,
      first.description
    );

    await seed();

    const rows = await readAll();

    expect(rows).toHaveLength(5);

    const preserved = rows.find(
      row => row.name === first.name
    );

    expect(String(preserved?.id))
      .toBe(String(existing.id));
  });

  it("preserves existing catalog descriptions and identifiers", async () => {
    const first = expected[0]!;

    const existing = await createHobby(
      first.name,
      "Existing catalog description"
    );

    const before = await repository().findOneByOrFail({
      id: existing.id
    });

    await seed();

    const after = await repository().findOneByOrFail({
      id: existing.id
    });

    expect(after).toEqual(before);

    expect(after.description)
      .toBe("Existing catalog description");

    expect(await readAll()).toHaveLength(5);
  });

  it("preserves additional catalog entries during seeding", async () => {
    const existing = await createHobby(
      "Test astronomy",
      "Additional catalog entry"
    );

    const before = await repository().findOneByOrFail({
      id: existing.id
    });

    await seed();

    expect(await readAll()).toHaveLength(6);

    expect(
      await repository().findOneByOrFail({
        id: existing.id
      })
    ).toEqual(before);
  });

  it("persists generated identifiers and timestamp fields", async () => {
    const created = await createHobby(
      "Test photography",
      "Persistence verification"
    );

    expect(
      Number.isSafeInteger(Number(created.id))
    ).toBe(true);

    expect(Number(created.id)).toBeGreaterThan(0);

    const stored = await repository().findOneByOrFail({
      id: created.id
    });

    expect(stored.name).toBe("Test photography");

    expect(stored.description)
      .toBe("Persistence verification");

    expect(stored.createdAt).toBeInstanceOf(Date);
    expect(stored.updatedAt).toBeInstanceOf(Date);

    expect(
      Number.isFinite(stored.createdAt.getTime())
    ).toBe(true);

    expect(
      stored.updatedAt.getTime()
    ).toBeGreaterThanOrEqual(
      stored.createdAt.getTime()
    );
  });

  it("rejects duplicate names through the database constraint", async () => {
    await createHobby(
      "Unique catalog name",
      "Original description"
    );

    const before = await readAll();

    const outcome = await createHobby(
      "Unique catalog name",
      "Duplicate description"
    ).then(
      value => ({ rejected: false as const, value }),
      error => ({ rejected: true as const, error })
    );

    expect(outcome.rejected).toBe(true);

    if (!outcome.rejected) {
      throw new Error("Duplicate hobby name was accepted");
    }

    expect(
      outcome.error?.driverError?.code
    ).toBe("ER_DUP_ENTRY");

    expect(await readAll()).toEqual(before);
  });

  it("allows a null optional description", async () => {
    const created = await createHobby(
      "Test hobby without description",
      null
    );

    const stored = await repository().findOneByOrFail({
      id: created.id
    });

    expect(stored.description).toBeNull();

    expect(stored.name)
      .toBe("Test hobby without description");
  });

  it("does not expose a public catalog creation endpoint", async () => {
    await seed();

    const token = await loginUser();

    const before = await readAll();

    const response = await runtime.createClient().post(
      "/api/hobbies",
      {
        accessToken: token,
        body: {
          name: "Unauthorized catalog addition",
          description: "Must not be persisted"
        }
      }
    );

    expect([404, 405]).toContain(response.status);

    expect(await readAll()).toEqual(before);
  });
});
