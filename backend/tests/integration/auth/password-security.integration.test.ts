import {
  describe,
  expect,
  it
} from "vitest";

import bcrypt from "bcrypt";

import {
  useRealTestApplication
} from "../../helpers/real-app.helper";

import {
  createUserFixture
} from "../../fixtures/user.factory";

import type {
  UserFixture
} from "../../fixtures/user.factory";

describe("Password hashing and disclosure protection", () => {
  const runtime = useRealTestApplication();

  async function register(
    fixture = createUserFixture()
  ) {
    const client = runtime.createClient();

    const response = await client.post(
      "/api/auth/signup",
      { body: fixture }
    );

    expect(response.status).toBe(201);

    return {
      fixture,
      response,
      id: Number(response.body.data.id)
    };
  }

  async function readHash(id: number): Promise<string> {
    const rows = await runtime
      .getDataSource()
      .query(
        "SELECT password FROM users WHERE id = ?",
        [id]
      );

    expect(rows).toHaveLength(1);

    const hash: unknown = rows[0].password;

    if (typeof hash !== "string") {
      throw new Error("Stored password is not a string");
    }

    return hash;
  }

  function assertNotDisclosed(
    text: string,
    fixture: UserFixture,
    hash: string
  ) {
    expect(
      text.includes(fixture.password)
    ).toBe(false);

    expect(
      text.includes(hash)
    ).toBe(false);
  }

  it("never stores the plaintext password", async () => {
    const account = await register();

    const hash = await readHash(account.id);

    expect(
      hash === account.fixture.password
    ).toBe(false);

    expect(
      hash.includes(account.fixture.password)
    ).toBe(false);

    console.log("PASS: Plaintext storage prevented");
  });

  it("stores a valid bcrypt hash", async () => {
    const account = await register();

    const hash = await readHash(account.id);

    expect(hash.length).toBe(60);

    expect(
      /^\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}$/.test(hash)
    ).toBe(true);

    console.log("PASS: bcrypt hash format");
  });

  it("uses the configured bcrypt cost factor", async () => {
    const account = await register();

    const hash = await readHash(account.id);

    expect(
      bcrypt.getRounds(hash)
    ).toBe(10);

    console.log("PASS: bcrypt cost factor 10");
  });

  it("verifies the original password", async () => {
    const account = await register();

    const hash = await readHash(account.id);

    expect(
      await bcrypt.compare(
        account.fixture.password,
        hash
      )
    ).toBe(true);

    console.log("PASS: Original password verification");
  });

  it("rejects an incorrect password", async () => {
    const account = await register();

    const hash = await readHash(account.id);

    expect(
      await bcrypt.compare(
        account.fixture.password + "wrong",
        hash
      )
    ).toBe(false);

    console.log("PASS: Incorrect password rejected");
  });

  it("uses independent salts for identical passwords", async () => {
    const first = await register();

    const second = await register(
      createUserFixture({
        password: first.fixture.password
      })
    );

    const firstHash = await readHash(first.id);
    const secondHash = await readHash(second.id);

    expect(
      firstHash === secondHash
    ).toBe(false);

    expect(
      firstHash.slice(7, 29) ===
      secondHash.slice(7, 29)
    ).toBe(false);

    expect(
      await bcrypt.compare(
        first.fixture.password,
        firstHash
      )
    ).toBe(true);

    expect(
      await bcrypt.compare(
        first.fixture.password,
        secondHash
      )
    ).toBe(true);

    console.log("PASS: Independent bcrypt salts");
  });

  it("preserves leading and trailing password spaces", async () => {
    const account = await register(
      createUserFixture({
        password: "  secret123  "
      })
    );

    const hash = await readHash(account.id);

    expect(
      await bcrypt.compare(
        account.fixture.password,
        hash
      )
    ).toBe(true);

    expect(
      await bcrypt.compare(
        account.fixture.password.trim(),
        hash
      )
    ).toBe(false);

    console.log("PASS: Password spaces preserved");
  });

  it.each([
    {
      name: "Korean UTF-8",
      password: "\uAC00".repeat(24)
    },
    {
      name: "Emoji UTF-8",
      password: "\u{1F600}".repeat(18)
    }
  ])(
    "preserves $name password at the 72-byte boundary",
    async ({ password }) => {
      expect(
        Buffer.byteLength(password, "utf8")
      ).toBe(72);

      const account = await register(
        createUserFixture({ password })
      );

      const hash = await readHash(account.id);

      expect(
        await bcrypt.compare(password, hash)
      ).toBe(true);

      const changed =
        Array.from(password)
          .slice(0, -1)
          .join("") + "x";

      expect(
        await bcrypt.compare(changed, hash)
      ).toBe(false);

      console.log("PASS: UTF-8 password integrity");
    }
  );

  it("excludes password from default ORM queries", async () => {
    const account = await register();

    const source = runtime.getDataSource();

    const metadata = source.getMetadata("User");

    const column = metadata.columns.find(
      item => item.propertyName === "password"
    );

    expect(column?.isSelect).toBe(false);

    const repository = source.getRepository("User");

    const user = await repository.findOne({
      where: { id: account.id }
    });

    expect(user).not.toBeNull();

    if (!user) {
      throw new Error("Registered user missing");
    }

    const passwordValue: unknown = user.password;

    console.log(
      "Password property exists:",
      Object.prototype.hasOwnProperty.call(
        user,
        "password"
      )
    );

    console.log(
      "Password value type:",
      typeof passwordValue
    );

    expect(
      passwordValue === undefined
    ).toBe(true);

    const query = repository
      .createQueryBuilder("user")
      .where(
        "user.id = :id",
        { id: account.id }
      );

    const sql = query.getSql();

    const selectClause =
      sql.split(/\bFROM\b/i)[0] ?? "";

    expect(
      /^\s*SELECT\b/i.test(selectClause)
    ).toBe(true);

    expect(
      /\bpassword\b/i.test(selectClause)
    ).toBe(false);

    expect(
      /\bpassword\b/i.test(sql)
    ).toBe(false);

    const queriedUser = await query.getOne();

    expect(queriedUser).not.toBeNull();

    expect(
      queriedUser?.password === undefined
    ).toBe(true);

    const serialized = JSON.stringify(user);

    const serializedUser = JSON.parse(serialized);

    expect(serializedUser)
      .not.toHaveProperty("password");

    const hash = await readHash(account.id);

    assertNotDisclosed(
      serialized,
      account.fixture,
      hash
    );

    assertNotDisclosed(
      JSON.stringify(queriedUser),
      account.fixture,
      hash
    );

    console.log("PASS: Password value not loaded");
    console.log("PASS: Password excluded from default SQL");
    console.log("PASS: Password excluded from JSON serialization");

    console.log("PASS: Default ORM password exclusion");
  });

  it("excludes plaintext and hash from signup responses", async () => {
    const account = await register();

    const hash = await readHash(account.id);

    assertNotDisclosed(
      account.response.text,
      account.fixture,
      hash
    );

    expect(
      Object.keys(
        account.response.body.data
      ).sort()
    ).toEqual(
      [
        "id",
        "email",
        "nickname",
        "createdAt"
      ].sort()
    );

    expect(account.response.body.data)
      .not.toHaveProperty("password");

    expect(account.response.body.data)
      .not.toHaveProperty("passwordHash");

    console.log("PASS: Signup response excludes credentials");
  });

  it("excludes stored credentials from duplicate signup errors", async () => {
    const account = await register();

    const hash = await readHash(account.id);

    const client = runtime.createClient();

    const response = await client.post(
      "/api/auth/signup",
      { body: account.fixture }
    );

    expect(response.status).toBe(409);

    expect(response.body).toMatchObject({
      success: false,
      code: "EMAIL_ALREADY_EXISTS"
    });

    assertNotDisclosed(
      response.text,
      account.fixture,
      hash
    );

    console.log("PASS: Error response excludes credentials");
  });
});
