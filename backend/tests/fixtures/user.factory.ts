import {
  randomBytes,
  randomUUID
} from "node:crypto";

import type {
  HttpTestClient
} from "../helpers/http-client.helper";

export type UserFixture = Readonly<{
  email: string;
  nickname: string;
  password: string;
}>;

export type UserFixtureOverrides =
  Partial<UserFixture>;

export function createUserFixture(
  overrides: UserFixtureOverrides = {}
): UserFixture {
  const id = randomUUID().replace(/-/g, "");

  return Object.freeze({
    email: overrides.email ??
      "test-" + id + "@example.com",

    nickname: overrides.nickname ??
      "test" + id.slice(0, 12),

    password: overrides.password ??
      "Hs9!" + randomBytes(12).toString("hex")
  });
}

export function createUserFixtures(
  count: number
): UserFixture[] {
  if (
    !Number.isSafeInteger(count) ||
    count < 1 ||
    count > 1000
  ) {
    throw new Error(
      "Fixture count must be between 1 and 1000"
    );
  }

  return Array.from(
    { length: count },
    () => createUserFixture()
  );
}

export function createLoginPayload(
  fixture: UserFixture
) {
  return {
    email: fixture.email,
    password: fixture.password
  };
}

export async function registerUserFixture(
  client: HttpTestClient,
  overrides: UserFixtureOverrides = {}
) {
  const fixture = createUserFixture(
    overrides
  );

  const response = await client.post(
    "/api/auth/signup",
    {
      body: {
        email: fixture.email,
        nickname: fixture.nickname,
        password: fixture.password
      }
    }
  );

  if (
    response.status !== 200 &&
    response.status !== 201
  ) {
    throw new Error(
      "Fixture registration failed: HTTP " +
      response.status
    );
  }

  return {
    fixture,
    response
  };
}
