import express from "express";
import { randomUUID } from "node:crypto";

import {
  describe,
  expect,
  it
} from "vitest";

import {
  createHobbyFixture,
  createRecordFixture,
  createPostFixture,
  submitHobbyFixture,
  submitRecordFixture,
  submitPostFixture
} from "../../fixtures/domain.factory";

import {
  createHttpTestClient
} from "../../helpers/http-client.helper";

function createProbeClient() {
  const app = express();

  app.use(express.json());

  app.post(
    [
      "/api/hobbies",
      "/api/hobby-records",
      "/api/posts"
    ],
    (req, res) => {
      res.status(201).json({
        path: req.path,
        payload: req.body,
        authorization:
          req.get("Authorization") ?? null,
        key:
          req.get("Idempotency-Key") ?? null
      });
    }
  );

  return createHttpTestClient(app);
}

describe("Hobby fixture", () => {
  it("creates a hobby name", () => {
    expect(createHobbyFixture().name)
      .toMatch(/^Test hobby [a-f0-9]{12}$/);
  });

  it("generates unique hobby names", () => {
    const names = Array.from(
      { length: 100 },
      () => createHobbyFixture().name
    );

    expect(new Set(names).size).toBe(100);
  });

  it("supports name overrides", () => {
    expect(createHobbyFixture({
      name: "Hiking"
    }).name).toBe("Hiking");
  });

  it("preserves invalid input for validation", () => {
    expect(createHobbyFixture({
      name: ""
    }).name).toBe("");
  });

  it("returns immutable fixtures", () => {
    expect(
      Object.isFrozen(createHobbyFixture())
    ).toBe(true);
  });
});

describe("Record fixture", () => {
  it("preserves the supplied hobby ID", () => {
    expect(createRecordFixture(123).hobbyId)
      .toBe(123);
  });

  it("creates a unique record title", () => {
    expect(createRecordFixture(1).title)
      .not.toBe(createRecordFixture(1).title);
  });

  it("creates nonempty content", () => {
    expect(createRecordFixture(1).content.length)
      .toBeGreaterThan(0);
  });

  it("creates a valid activity date", () => {
    expect(createRecordFixture(1).activityDate)
      .toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("defaults to an achieved goal", () => {
    expect(createRecordFixture(1).goalAchieved)
      .toBe(true);
  });

  it("supports custom record values", () => {
    const record = createRecordFixture(1, {
      title: "Custom record",
      content: "Custom content",
      activityDate: "2026-01-01",
      goalAchieved: false
    });

    expect(record).toEqual({
      hobbyId: 1,
      title: "Custom record",
      content: "Custom content",
      activityDate: "2026-01-01",
      goalAchieved: false
    });
  });

  it("supports invalid relation IDs", () => {
    expect(createRecordFixture(-1).hobbyId)
      .toBe(-1);
  });

  it("supports relation overrides", () => {
    expect(createRecordFixture(1, {
      hobbyId: 999
    }).hobbyId).toBe(999);
  });

  it("returns immutable fixtures", () => {
    expect(
      Object.isFrozen(createRecordFixture(1))
    ).toBe(true);
  });
});

describe("Post fixture", () => {
  it("creates a unique title", () => {
    expect(createPostFixture().title)
      .not.toBe(createPostFixture().title);
  });

  it("creates nonempty content", () => {
    expect(createPostFixture().content.length)
      .toBeGreaterThan(0);
  });

  it("supports custom post values", () => {
    expect(createPostFixture({
      title: "Custom post",
      content: "Custom content"
    })).toEqual({
      title: "Custom post",
      content: "Custom content"
    });
  });

  it("preserves empty input", () => {
    expect(createPostFixture({
      title: "",
      content: ""
    })).toEqual({
      title: "",
      content: ""
    });
  });

  it("returns immutable fixtures", () => {
    expect(
      Object.isFrozen(createPostFixture())
    ).toBe(true);
  });
});

describe("Domain fixture HTTP submission", () => {
  it("submits a hobby to the correct endpoint", async () => {
    const result = await submitHobbyFixture(
      createProbeClient(),
      "test-token"
    );

    expect(result.response.status).toBe(201);
    expect(result.response.body.path)
      .toBe("/api/hobbies");
    expect(result.response.body.payload)
      .toEqual(result.fixture);
  });

  it("submits a record with its hobby ID", async () => {
    const result = await submitRecordFixture(
      createProbeClient(),
      "test-token",
      123
    );

    expect(result.response.body.path)
      .toBe("/api/hobby-records");
    expect(result.response.body.payload.hobbyId)
      .toBe(123);
  });

  it("submits a post to the correct endpoint", async () => {
    const result = await submitPostFixture(
      createProbeClient(),
      "test-token"
    );

    expect(result.response.body.path)
      .toBe("/api/posts");
    expect(result.response.body.payload)
      .toEqual(result.fixture);
  });

  it("includes bearer authentication", async () => {
    const result = await submitPostFixture(
      createProbeClient(),
      "test-token"
    );

    expect(result.response.body.authorization)
      .toBe("Bearer test-token");
  });

  it("does not add a default key to hobby creation", async () => {
    const result = await submitHobbyFixture(
      createProbeClient(),
      "test-token"
    );

    expect(result.idempotencyKey)
      .toBeUndefined();
    expect(result.response.body.key).toBeNull();
  });

  it("generates a record idempotency key", async () => {
    const result = await submitRecordFixture(
      createProbeClient(),
      "test-token",
      1
    );

    expect(result.idempotencyKey).toMatch(
      /^[a-f0-9-]{36}$/
    );

    expect(result.response.body.key)
      .toBe(result.idempotencyKey);
  });

  it("generates a post idempotency key", async () => {
    const result = await submitPostFixture(
      createProbeClient(),
      "test-token"
    );

    expect(result.idempotencyKey).toMatch(
      /^[a-f0-9-]{36}$/
    );

    expect(result.response.body.key)
      .toBe(result.idempotencyKey);
  });

  it("uses independent keys for new operations", async () => {
    const client = createProbeClient();

    const first = await submitPostFixture(
      client,
      "test-token"
    );

    const second = await submitPostFixture(
      client,
      "test-token"
    );

    expect(first.idempotencyKey)
      .not.toBe(second.idempotencyKey);
  });

  it("supports explicit key reuse", async () => {
    const client = createProbeClient();
    const key = randomUUID();

    const first = await submitPostFixture(
      client,
      "test-token",
      {},
      { idempotencyKey: key }
    );

    const second = await submitPostFixture(
      client,
      "test-token",
      first.fixture,
      { idempotencyKey: key }
    );

    expect(first.response.body.key).toBe(key);
    expect(second.response.body.key).toBe(key);

    expect(first.response.body.payload)
      .toEqual(second.response.body.payload);
  });

  it("supports additional schema fields", async () => {
    const result = await submitHobbyFixture(
      createProbeClient(),
      "test-token",
      {},
      {
        extraBody: {
          description: "Test description"
        }
      }
    );

    expect(result.response.body.payload.description)
      .toBe("Test description");
  });

  it("does not mutate fixture overrides", async () => {
    const overrides = {
      title: "Original title"
    };

    await submitPostFixture(
      createProbeClient(),
      "test-token",
      overrides
    );

    expect(overrides).toEqual({
      title: "Original title"
    });
  });

  it("sanitizes failed creation errors", async () => {
    const app = express();

    app.post("/api/posts", (_req, res) => {
      res.status(400).json({
        secret: "PRIVATE_SENTINEL"
      });
    });

    await expect(
      submitPostFixture(
        createHttpTestClient(app),
        "test-token"
      )
    ).rejects.toThrow(
      /^Fixture creation failed: HTTP 400$/
    );
  });
});
