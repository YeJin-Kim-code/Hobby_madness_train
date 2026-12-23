import {
  describe,
  expect,
  it
} from "vitest";

import {
  useRealTestApplication
} from "../../helpers/real-app.helper";

import {
  createUserFixture
} from "../../fixtures/user.factory";

import type {
  UserFixture
} from "../../fixtures/user.factory";

import type {
  HttpTestClient
} from "../../helpers/http-client.helper";

describe("Duplicate email signup protection", () => {
  const runtime = useRealTestApplication();

  async function signup(
    client: HttpTestClient,
    fixture: UserFixture
  ) {
    return client.post(
      "/api/auth/signup",
      {
        body: {
          email: fixture.email,
          password: fixture.password,
          nickname: fixture.nickname
        }
      }
    );
  }

  async function register(
    client: HttpTestClient,
    fixture: UserFixture
  ) {
    const response = await signup(
      client,
      fixture
    );

    expect(response.status).toBe(201);

    return response.body.data;
  }

  async function expectDuplicate(
    client: HttpTestClient,
    fixture: UserFixture
  ) {
    const response = await signup(
      client,
      fixture
    );

    expect(response.status).toBe(409);

    expect(response.body).toMatchObject({
      success: false,
      code: "EMAIL_ALREADY_EXISTS"
    });

    expect(response.text).not.toContain(
      fixture.password
    );

    expect(response.body)
      .not.toHaveProperty("data");

    expect(response.headers["set-cookie"])
      .toBeUndefined();

    return response;
  }

  async function getUsers() {
    return runtime.getDataSource().query(
      "SELECT id, email, nickname FROM users ORDER BY id"
    );
  }

  async function expectSingleUser(
    fixture: UserFixture,
    expectedId: number
  ) {
    const rows = await getUsers();

    expect(rows).toHaveLength(1);

    expect(Number(rows[0].id))
      .toBe(expectedId);

    expect(rows[0].email)
      .toBe(fixture.email);

    expect(rows[0].nickname)
      .toBe(fixture.nickname);
  }

  it("rejects an identical signup request", async () => {
    const client = runtime.createClient();
    const fixture = createUserFixture();

    const original = await register(
      client,
      fixture
    );

    await expectDuplicate(
      client,
      fixture
    );

    await expectSingleUser(
      fixture,
      original.id
    );

    console.log(
      "PASS: Identical duplicate signup rejected"
    );
  });

  it("rejects the same email with a different nickname", async () => {
    const client = runtime.createClient();
    const first = createUserFixture();

    const second = createUserFixture({
      email: first.email
    });

    expect(second.nickname)
      .not.toBe(first.nickname);

    const original = await register(
      client,
      first
    );

    await expectDuplicate(
      client,
      second
    );

    await expectSingleUser(
      first,
      original.id
    );

    console.log(
      "PASS: Duplicate email with new nickname rejected"
    );
  });

  it("rejects duplicate email after whitespace trimming", async () => {
    const client = runtime.createClient();
    const first = createUserFixture();

    const original = await register(
      client,
      first
    );

    const second = createUserFixture({
      email: "  " + first.email + "  "
    });

    await expectDuplicate(
      client,
      second
    );

    await expectSingleUser(
      first,
      original.id
    );

    console.log(
      "PASS: Whitespace duplicate rejected"
    );
  });

  it("rejects a case-variant duplicate email", async () => {
    const client = runtime.createClient();
    const first = createUserFixture();

    const original = await register(
      client,
      first
    );

    const second = createUserFixture({
      email: first.email.toUpperCase()
    });

    expect(second.email)
      .not.toBe(first.email);

    await expectDuplicate(
      client,
      second
    );

    await expectSingleUser(
      first,
      original.id
    );

    console.log(
      "PASS: Case-variant duplicate rejected"
    );
  });

  it("preserves existing account data after duplicate signup", async () => {
    const client = runtime.createClient();
    const first = createUserFixture();

    const original = await register(
      client,
      first
    );

    const source = runtime.getDataSource();

    const before = await source.query(
      "SELECT id, email, nickname, password, created_at " +
      "FROM users WHERE id = ?",
      [original.id]
    );

    expect(before).toHaveLength(1);

    const second = createUserFixture({
      email: first.email
    });

    expect(second.password)
      .not.toBe(first.password);

    await expectDuplicate(
      client,
      second
    );

    const after = await source.query(
      "SELECT id, email, nickname, password, created_at " +
      "FROM users WHERE id = ?",
      [original.id]
    );

    expect(after).toHaveLength(1);

    const unchanged =
      after[0].id === before[0].id &&
      after[0].email === before[0].email &&
      after[0].nickname === before[0].nickname &&
      after[0].password === before[0].password &&
      String(after[0].created_at) ===
        String(before[0].created_at);

    expect(unchanged).toBe(true);

    await expectSingleUser(
      first,
      original.id
    );

    console.log(
      "PASS: Existing account remains unchanged"
    );
  });

  it("allows a new unique email after a rejected duplicate", async () => {
    const client = runtime.createClient();
    const first = createUserFixture();
    const second = createUserFixture();

    const original = await register(
      client,
      first
    );

    await expectDuplicate(
      client,
      createUserFixture({
        email: first.email
      })
    );

    const next = await register(
      client,
      second
    );

    expect(next.id)
      .not.toBe(original.id);

    const rows = await getUsers();

    expect(rows).toHaveLength(2);

    expect(
      rows.map(
        (row: { email: string }) => row.email
      ).sort()
    ).toEqual(
      [first.email, second.email].sort()
    );

    console.log(
      "PASS: Signup remains available after conflict"
    );
  });
});
