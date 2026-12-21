import { randomUUID } from "node:crypto";

import type {
  HttpTestClient
} from "../helpers/http-client.helper";

export type HobbyFixture = Readonly<{
  name: string;
}>;

export type RecordFixture = Readonly<{
  hobbyId: number;
  title: string;
  content: string;
  activityDate: string;
  goalAchieved: boolean;
}>;

export type PostFixture = Readonly<{
  title: string;
  content: string;
}>;

function uniqueSuffix(): string {
  return randomUUID().replace(/-/g, "");
}

export function createHobbyFixture(
  overrides: Partial<HobbyFixture> = {}
): HobbyFixture {
  return Object.freeze({
    name: "Test hobby " + uniqueSuffix().slice(0, 12),
    ...overrides
  });
}

export function createRecordFixture(
  hobbyId: number,
  overrides: Partial<RecordFixture> = {}
): RecordFixture {
  return Object.freeze({
    hobbyId,
    title: "Test record " + uniqueSuffix(),
    content: "Automated test activity record.",
    activityDate: new Date().toISOString().slice(0, 10),
    goalAchieved: true,
    ...overrides
  });
}

export function createPostFixture(
  overrides: Partial<PostFixture> = {}
): PostFixture {
  return Object.freeze({
    title: "Test post " + uniqueSuffix(),
    content: "Automated test community post.",
    ...overrides
  });
}

type CreationOptions = {
  idempotencyKey?: string;
  extraBody?: Record<string, unknown>;
};

async function submitFixture<T extends object>(
  client: HttpTestClient,
  path: string,
  accessToken: string,
  fixture: T,
  options: CreationOptions,
  requiresIdempotency: boolean
) {
  const key = options.idempotencyKey ??
    (requiresIdempotency ? randomUUID() : undefined);

  const response = await client.post(path, {
    accessToken,
    body: {
      ...fixture,
      ...options.extraBody
    },
    ...(key !== undefined
      ? { idempotencyKey: key }
      : {})
  });

  if (
    response.status !== 200 &&
    response.status !== 201
  ) {
    throw new Error(
      "Fixture creation failed: HTTP " +
      response.status
    );
  }

  return {
    fixture,
    response,
    idempotencyKey: key
  };
}

export function submitHobbyFixture(
  client: HttpTestClient,
  accessToken: string,
  overrides: Partial<HobbyFixture> = {},
  options: CreationOptions = {}
) {
  return submitFixture(
    client,
    "/api/hobbies",
    accessToken,
    createHobbyFixture(overrides),
    options,
    false
  );
}

export function submitRecordFixture(
  client: HttpTestClient,
  accessToken: string,
  hobbyId: number,
  overrides: Partial<RecordFixture> = {},
  options: CreationOptions = {}
) {
  return submitFixture(
    client,
    "/api/hobby-records",
    accessToken,
    createRecordFixture(hobbyId, overrides),
    options,
    true
  );
}

export function submitPostFixture(
  client: HttpTestClient,
  accessToken: string,
  overrides: Partial<PostFixture> = {},
  options: CreationOptions = {}
) {
  return submitFixture(
    client,
    "/api/posts",
    accessToken,
    createPostFixture(overrides),
    options,
    true
  );
}
