import { getAllowedTestDatabaseAccounts } from "../../setup/test-db-safety.setup";
import { loadTestEnvironment } from "../../setup/test-env.setup";
import { useRealTestApplication } from "../../helpers/real-app.helper";
import { createUserFixture } from "../../fixtures/user.factory";
import { extractAccessToken } from "../../helpers/auth-cookie.helper";

import { describe, it, expect } from "vitest";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import type { Hobby } from "../../../src/entities/hobby.entity";

describe("Hobby catalog mutation and deletion", () => {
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


  async function updateHobby(
    id: number,
    changes: {
      name?: string;
      description?: string | null;
    }
  ) {
    await assertSafeDatabase();

    const repo = repository();

    const row = await repo.findOneByOrFail({ id });

    Object.assign(row, changes);

    await repo.save(row);

    return repo.findOneByOrFail({ id });
  }

  async function deleteHobby(id: number) {
    await assertSafeDatabase();

    return repository().delete({ id });
  }

  it("updates a catalog name while preserving identity", async () => {
    const hobby = await createHobby(
      "Original hobby name",
      "Original description"
    );

    const before = await repository().findOneByOrFail({
      id: hobby.id
    });

    expect(before.updatedAt).toBeInstanceOf(Date);

    await new Promise<void>(resolve => {
      setTimeout(resolve, 1100);
    });

    const updated = await updateHobby(
      hobby.id,
      { name: "Updated hobby name" }
    );

    expect(String(updated.id)).toBe(String(before.id));

    expect(updated.name).toBe("Updated hobby name");

    expect(updated.description).toBe(before.description);

    expect(updated.createdAt).toEqual(before.createdAt);

    expect(updated.updatedAt).toBeInstanceOf(Date);

    expect(
      Number.isFinite(updated.updatedAt.getTime())
    ).toBe(true);

    expect(
      updated.updatedAt.getTime()
    ).toBeGreaterThan(
      before.updatedAt.getTime()
    );

    expect(await readAll()).toHaveLength(1);
  });

  it("updates a description without changing the name", async () => {
    const hobby = await createHobby(
      "Description update hobby",
      "Old description"
    );

    const updated = await updateHobby(
      hobby.id,
      { description: "New description" }
    );

    expect(updated.name).toBe(hobby.name);

    expect(updated.description).toBe("New description");

    expect(String(updated.id)).toBe(String(hobby.id));

    expect(await readAll()).toHaveLength(1);
  });

  it("supports changing an optional description to null", async () => {
    const hobby = await createHobby(
      "Nullable mutation hobby",
      "Existing description"
    );

    const updated = await updateHobby(
      hobby.id,
      { description: null }
    );

    expect(updated.description).toBeNull();

    expect(updated.name).toBe(hobby.name);

    expect(String(updated.id)).toBe(String(hobby.id));
  });

  it("rejects an update that violates the unique name constraint", async () => {
    const first = await createHobby(
      "First unique hobby",
      "First description"
    );

    const second = await createHobby(
      "Second unique hobby",
      "Second description"
    );

    const before = await readAll();

    const outcome = await updateHobby(
      second.id,
      { name: first.name }
    ).then(
      value => ({ rejected: false as const, value }),
      error => ({ rejected: true as const, error })
    );

    expect(outcome.rejected).toBe(true);

    if (!outcome.rejected) {
      throw new Error("Duplicate hobby update was accepted");
    }

    expect(
      outcome.error?.driverError?.code
    ).toBe("ER_DUP_ENTRY");

    expect(await readAll()).toEqual(before);
  });

  it("deletes only the selected catalog entry", async () => {
    const first = await createHobby(
      "Catalog deletion target",
      null
    );

    const second = await createHobby(
      "Catalog preservation target",
      "Must remain"
    );

    const preserved = await repository().findOneByOrFail({
      id: second.id
    });

    const result = await deleteHobby(first.id);

    expect(result.affected).toBe(1);

    expect(
      await repository().findOneBy({ id: first.id })
    ).toBeNull();

    expect(await readAll()).toEqual([preserved]);
  });

  it("does not affect other rows when deleting a missing hobby", async () => {
    const first = await createHobby(
      "Repeated deletion target",
      null
    );

    await createHobby(
      "Unrelated catalog entry",
      null
    );

    expect(
      (await deleteHobby(first.id)).affected
    ).toBe(1);

    const before = await readAll();

    expect(
      (await deleteHobby(first.id)).affected
    ).toBe(0);

    expect(await readAll()).toEqual(before);
  });

  it("preserves an updated default description during reseeding", async () => {
    await seed();

    const original = await repository().findOneByOrFail({
      name: expected[0]!.name
    });

    const updated = await updateHobby(
      original.id,
      { description: "Updated default description" }
    );

    await seed();

    const after = await repository().findOneByOrFail({
      id: original.id
    });

    expect(after).toEqual(updated);

    expect(await readAll()).toHaveLength(5);
  });

  it("restores a missing default entry during reseeding", async () => {
    await seed();

    const original = await repository().findOneByOrFail({
      name: expected[0]!.name
    });

    const others = (await readAll()).filter(
      row => String(row.id) !== String(original.id)
    );

    expect(
      (await deleteHobby(original.id)).affected
    ).toBe(1);

    expect(await readAll()).toHaveLength(4);

    await seed();

    const rows = await readAll();

    expect(rows).toHaveLength(5);

    const restored = rows.find(
      row => row.name === original.name
    );

    expect(restored).toBeDefined();

    expect(restored?.description)
      .toBe(expected[0]!.description);

    expect(rows).toEqual(
      expect.arrayContaining(others)
    );
  });

  it.each(["PUT", "PATCH"] as const)(
    "rejects unsupported catalog modification through %s",
    async method => {
      const hobby = await createHobby(
        "Protected catalog entry",
        "Original description"
      );

      const token = await loginUser();

      const before = await readAll();

      const client = runtime.createClient();

      const url = "/api/hobbies/" + hobby.id;

      const options = {
        accessToken: token,
        body: {
          name: "Unauthorized modification",
          description: "Must not be saved"
        }
      };

      const response = method === "PUT"
        ? await client.put(url, options)
        : await client.patch(url, options);

      expect([404, 405]).toContain(response.status);

      expect(await readAll()).toEqual(before);
    }
  );

  it("rejects unsupported catalog deletion through the API", async () => {
    const hobby = await createHobby(
      "Protected deletion entry",
      null
    );

    const token = await loginUser();

    const before = await readAll();

    const response = await runtime.createClient().delete(
      "/api/hobbies/" + hobby.id,
      { accessToken: token }
    );

    expect([404, 405]).toContain(response.status);

    expect(await readAll()).toEqual(before);
  });
});
