import express from "express";
import type { Application } from "express";
import { randomUUID } from "node:crypto";

import {
  describe,
  expect,
  it
} from "vitest";

import {
  createHttpTestClient,
  TEST_ORIGIN
} from "../../helpers/http-client.helper";

function createProbeApp() {
  const app = express();

  app.use(express.json());

  app.all("/echo", (req, res) => {
    res.json({
      method: req.method,
      origin: req.get("Origin") ?? null,
      authorization:
        req.get("Authorization") ?? null,
      idempotencyKey:
        req.get("Idempotency-Key") ?? null,
      customHeader:
        req.get("X-Test-Probe") ?? null,
      cookie: req.get("Cookie") ?? null,
      query: req.query,
      body: req.body ?? null
    });
  });

  app.post("/cookie", (_req, res) => {
    res.cookie("test_session", "probe", {
      httpOnly: true,
      path: "/"
    });

    res.status(200).json({ success: true });
  });

  app.post("/logout", (_req, res) => {
    res.clearCookie("test_session", {
      path: "/"
    });

    res.status(200).json({ success: true });
  });

  app.get("/unauthorized", (_req, res) => {
    res.status(401).json({
      code: "UNAUTHORIZED"
    });
  });

  app.get("/limited", (_req, res) => {
    res
      .set("Retry-After", "30")
      .status(429)
      .json({
        code: "RATE_LIMIT_EXCEEDED"
      });
  });

  return app;
}

describe("HTTP test client", () => {
  it.each([
    "GET",
    "POST",
    "PUT",
    "PATCH",
    "DELETE",
    "OPTIONS"
  ] as const)(
    "supports %s requests",
    async method => {
      const client = createHttpTestClient(
        createProbeApp()
      );

      const response = await client
        .send(method, "/echo")
        .expect(200);

      expect(response.body.method)
        .toBe(method);
    }
  );

  it("supports HEAD requests", async () => {
    const client = createHttpTestClient(
      createProbeApp()
    );

    await client.head("/echo").expect(200);
  });

  it("sets the default test origin", async () => {
    const client = createHttpTestClient(
      createProbeApp()
    );

    const response = await client.get("/echo");

    expect(response.body.origin)
      .toBe(TEST_ORIGIN);
  });

  it("supports custom origins", async () => {
    const client = createHttpTestClient(
      createProbeApp()
    );

    const response = await client.get("/echo", {
      origin: "https://invalid.example"
    });

    expect(response.body.origin)
      .toBe("https://invalid.example");
  });

  it("supports requests without an origin", async () => {
    const client = createHttpTestClient(
      createProbeApp()
    );

    const response = await client.get("/echo", {
      origin: false
    });

    expect(response.body.origin).toBeNull();
  });

  it("sets bearer authentication", async () => {
    const client = createHttpTestClient(
      createProbeApp()
    );

    const response = await client.get("/echo", {
      accessToken: "synthetic-test-token"
    });

    expect(response.body.authorization)
      .toBe("Bearer synthetic-test-token");
  });

  it("does not reuse bearer authentication implicitly", async () => {
    const client = createHttpTestClient(
      createProbeApp()
    );

    await client.get("/echo", {
      accessToken: "synthetic-test-token"
    });

    const response = await client.get("/echo");

    expect(response.body.authorization)
      .toBeNull();
  });

  it("sets idempotency keys", async () => {
    const client = createHttpTestClient(
      createProbeApp()
    );

    const key = randomUUID();

    const response = await client.post("/echo", {
      idempotencyKey: key
    });

    expect(response.body.idempotencyKey)
      .toBe(key);
  });

  it("does not generate implicit idempotency keys", async () => {
    const client = createHttpTestClient(
      createProbeApp()
    );

    const response = await client.post("/echo");

    expect(response.body.idempotencyKey)
      .toBeNull();
  });

  it("supports query parameters", async () => {
    const client = createHttpTestClient(
      createProbeApp()
    );

    const response = await client.get("/echo", {
      query: {
        page: 2,
        limit: 10
      }
    });

    expect(response.body.query).toEqual({
      page: "2",
      limit: "10"
    });
  });

  it("supports JSON request bodies", async () => {
    const client = createHttpTestClient(
      createProbeApp()
    );

    const body = {
      title: "Test record",
      goalAchieved: true
    };

    const response = await client.post("/echo", {
      body
    });

    expect(response.body.body).toEqual(body);
  });

  it("supports custom headers", async () => {
    const client = createHttpTestClient(
      createProbeApp()
    );

    const response = await client.get("/echo", {
      headers: {
        "X-Test-Probe": "custom-value"
      }
    });

    expect(response.body.customHeader)
      .toBe("custom-value");
  });

  it("supports malformed authentication headers", async () => {
    const client = createHttpTestClient(
      createProbeApp()
    );

    const response = await client.get("/echo", {
      accessToken: "unused",
      headers: {
        Authorization: "Invalid token"
      }
    });

    expect(response.body.authorization)
      .toBe("Invalid token");
  });

  it("preserves cookies within the same client", async () => {
    const client = createHttpTestClient(
      createProbeApp()
    );

    await client.post("/cookie").expect(200);

    const response = await client.get("/echo");

    expect(response.body.cookie)
      .toContain("test_session=probe");
  });

  it("isolates cookies between clients", async () => {
    const app = createProbeApp();

    const clientA = createHttpTestClient(app);
    const clientB = createHttpTestClient(app);

    await clientA.post("/cookie").expect(200);

    const response = await clientB.get("/echo");

    expect(response.body.cookie).toBeNull();
  });

  it("removes cookies after logout", async () => {
    const client = createHttpTestClient(
      createProbeApp()
    );

    await client.post("/cookie").expect(200);
    await client.post("/logout").expect(200);

    const response = await client.get("/echo");

    expect(response.body.cookie).toBeNull();
  });

  it("supports explicit unauthorized assertions", async () => {
    const client = createHttpTestClient(
      createProbeApp()
    );

    const response = await client
      .get("/unauthorized")
      .expect(401);

    expect(response.body.code)
      .toBe("UNAUTHORIZED");
  });

  it("supports rate limit response assertions", async () => {
    const client = createHttpTestClient(
      createProbeApp()
    );

    const response = await client
      .get("/limited")
      .expect(429)
      .expect("Retry-After", "30");

    expect(response.body.code)
      .toBe("RATE_LIMIT_EXCEEDED");
  });

  it.each([
    "https://example.invalid/api",
    "http://127.0.0.1:3000/api",
    "//example.invalid/api",
    "api/echo",
    "/\\example.invalid",
    "/echo\ninvalid"
  ])("rejects unsafe path %s", path => {
    const client = createHttpTestClient(
      createProbeApp()
    );

    expect(() => client.get(path))
      .toThrow(
        "Only local application paths are allowed"
      );
  });

  it("rejects a non-Express target", () => {
    expect(() =>
      createHttpTestClient(
        "https://example.invalid" as unknown as Application
      )
    ).toThrow(
      "An Express application is required"
    );
  });
});
