import {
  describe,
  expect,
  it
} from "vitest";

import express from "express";
import type { ErrorRequestHandler } from "express";
import request from "supertest";

const BODY_LIMIT = 100 * 1024;

function createParserProbe() {
  const app = express();
  let handlerCalls = 0;

  app.use(express.json({ limit: "100kb" }));
  app.use(express.urlencoded({
        extended: false,
        limit: "100kb",
        parameterLimit: 100,
    }));

  app.post("/probe", (req, res) => {
    handlerCalls++;

    res.status(200).json({
      accepted: true,
      body: req.body
    });
  });

  const parserErrorHandler: ErrorRequestHandler =
    (error, _req, res, _next) => {
      res.status(error.status ?? 500).json({
        type: error.type ?? "unknown"
      });
    };

  app.use(parserErrorHandler);

  return {
    client: request(app),
    getHandlerCalls: () => handlerCalls
  };
}

function jsonBodyOfSize(bytes: number): string {
  const overhead = Buffer.byteLength(
    JSON.stringify({ value: "" }),
    "utf8"
  );

  const body = JSON.stringify({
    value: "a".repeat(bytes - overhead)
  });

  expect(
    Buffer.byteLength(body, "utf8")
  ).toBe(bytes);

  return body;
}

function formBodyOfSize(bytes: number): string {
  const prefix = "value=";
  const body = prefix +
    "a".repeat(bytes - prefix.length);

  expect(
    Buffer.byteLength(body, "utf8")
  ).toBe(bytes);

  return body;
}

describe("Valid JSON parsing", () => {
  const inputs = [
    "{}",
    "[]",
    '{"title":"test"}',
    '{"nested":{"value":1}}',
    '{"value":null}',
    '{"value":false}'
  ];

  for (const input of inputs) {
    it("accepts " + input, async () => {
      const probe = createParserProbe();

      const response = await probe.client
        .post("/probe")
        .set("Content-Type", "application/json")
        .send(input);

      expect(response.status).toBe(200);

      expect(response.body.body).toEqual(
        JSON.parse(input)
      );

      expect(probe.getHandlerCalls()).toBe(1);
    });
  }
});

describe("Malformed JSON rejection", () => {
  const inputs = [
    { name: "unclosed object", body: '{"a":1' },
    { name: "unclosed array", body: '[1,2' },
    { name: "trailing comma", body: '{"a":1,}' },
    { name: "missing colon", body: '{"a" 1}' },
    { name: "missing comma", body: '{"a":1 "b":2}' },
    { name: "unquoted key", body: '{a:1}' },
    { name: "single quotes", body: "{'a':1}" },
    { name: "undefined value", body: '{"a":undefined}' },
    { name: "NaN value", body: '{"a":NaN}' },
    { name: "Infinity value", body: '{"a":Infinity}' },
    { name: "trailing text", body: '{} invalid' },
    { name: "multiple documents", body: '{}{}' },
    { name: "unterminated string", body: '{"a":"test}' },
    { name: "invalid escape", body: '{"a":"\\q"}' },
    { name: "invalid number", body: '{"a":01}' },
    { name: "JSON comment", body: '{/*x*/"a":1}' },
    { name: "whitespace only", body: '   ' }
  ];

  for (const input of inputs) {
    it("rejects " + input.name, async () => {
      const probe = createParserProbe();

      const response = await probe.client
        .post("/probe")
        .set("Content-Type", "application/json")
        .send(input.body);

      expect(response.status).toBe(400);

      expect(response.body.type).toBe(
        "entity.parse.failed"
      );

      expect(probe.getHandlerCalls()).toBe(0);
    });
  }
});

describe("Strict JSON top-level policy", () => {
  const inputs = [
    "null",
    "true",
    "false",
    "123",
    '"hello"'
  ];

  for (const input of inputs) {
    it("rejects primitive " + input, async () => {
      const probe = createParserProbe();

      const response = await probe.client
        .post("/probe")
        .set("Content-Type", "application/json")
        .send(input);

      expect(response.status).toBe(400);

      expect(response.body.type).toBe(
        "entity.parse.failed"
      );

      expect(probe.getHandlerCalls()).toBe(0);
    });
  }
});

describe("JSON body size boundaries", () => {
  for (const bytes of [
    BODY_LIMIT - 1,
    BODY_LIMIT
  ]) {
    it("accepts " + bytes + " bytes", async () => {
      const probe = createParserProbe();

      const response = await probe.client
        .post("/probe")
        .set("Content-Type", "application/json")
        .send(jsonBodyOfSize(bytes));

      expect(response.status).toBe(200);
      expect(probe.getHandlerCalls()).toBe(1);
    });
  }

  for (const bytes of [
    BODY_LIMIT + 1,
    BODY_LIMIT * 2
  ]) {
    it("rejects " + bytes + " bytes", async () => {
      const probe = createParserProbe();

      const response = await probe.client
        .post("/probe")
        .set("Content-Type", "application/json")
        .send(jsonBodyOfSize(bytes));

      expect(response.status).toBe(413);

      expect(response.body.type).toBe(
        "entity.too.large"
      );

      expect(probe.getHandlerCalls()).toBe(0);
    });
  }

  it("accepts Korean text below the byte limit", async () => {
    const probe = createParserProbe();

    const body = JSON.stringify({
      value: "\uAC00".repeat(30000)
    });

    expect(
      Buffer.byteLength(body, "utf8")
    ).toBeLessThan(BODY_LIMIT);

    const response = await probe.client
      .post("/probe")
      .set("Content-Type", "application/json")
      .send(body);

    expect(response.status).toBe(200);
    expect(probe.getHandlerCalls()).toBe(1);
  });

  it("rejects multibyte overflow", async () => {
    const probe = createParserProbe();

    const body = JSON.stringify({
      value: "\uAC00".repeat(35000)
    });

    expect(body.length).toBeLessThan(BODY_LIMIT);

    expect(
      Buffer.byteLength(body, "utf8")
    ).toBeGreaterThan(BODY_LIMIT);

    const response = await probe.client
      .post("/probe")
      .set("Content-Type", "application/json")
      .send(body);

    expect(response.status).toBe(413);

    expect(response.body.type).toBe(
      "entity.too.large"
    );

    expect(probe.getHandlerCalls()).toBe(0);
  });
});

describe("URL-encoded body boundaries", () => {
  it("accepts a valid form", async () => {
    const probe = createParserProbe();

    const response = await probe.client
      .post("/probe")
      .type("form")
      .send("title=test&content=hello");

    expect(response.status).toBe(200);

    expect(response.body.body).toEqual({
      title: "test",
      content: "hello"
    });
  });

  for (const bytes of [
    BODY_LIMIT - 1,
    BODY_LIMIT
  ]) {
    it("accepts " + bytes + " form bytes", async () => {
      const probe = createParserProbe();

      const response = await probe.client
        .post("/probe")
        .type("form")
        .send(formBodyOfSize(bytes));

      expect(response.status).toBe(200);
      expect(probe.getHandlerCalls()).toBe(1);
    });
  }

  for (const bytes of [
    BODY_LIMIT + 1,
    BODY_LIMIT * 2
  ]) {
    it("rejects " + bytes + " form bytes", async () => {
      const probe = createParserProbe();

      const response = await probe.client
        .post("/probe")
        .type("form")
        .send(formBodyOfSize(bytes));

      expect(response.status).toBe(413);

      expect(response.body.type).toBe(
        "entity.too.large"
      );

      expect(probe.getHandlerCalls()).toBe(0);
    });
  }
});

describe("URL-encoded parameter count boundaries", () => {
  for (const count of [99, 100, 101, 200]) {
    it("validates " + count + " parameters", async () => {
      const probe = createParserProbe();

      const body = Array.from(
        { length: count },
        (_, index) => "field" + index + "=1"
      ).join("&");

      const response = await probe.client
        .post("/probe")
        .type("form")
        .send(body);

      if (count <= 100) {
        expect(response.status).toBe(200);

        expect(
          Object.keys(response.body.body)
        ).toHaveLength(count);

        expect(probe.getHandlerCalls()).toBe(1);
      } else {
        expect(response.status).toBe(413);

        expect(response.body.type).toBe(
          "parameters.too.many"
        );

        expect(probe.getHandlerCalls()).toBe(0);
      }
    });
  }
});

describe("Parser recovery", () => {
  it("accepts a valid request after malformed JSON", async () => {
    const probe = createParserProbe();

    const invalid = await probe.client
      .post("/probe")
      .type("json")
      .send('{"value":');

    expect(invalid.status).toBe(400);
    expect(probe.getHandlerCalls()).toBe(0);

    const valid = await probe.client
      .post("/probe")
      .send({ value: "valid" });

    expect(valid.status).toBe(200);
    expect(probe.getHandlerCalls()).toBe(1);
  });

  it("accepts a valid request after body overflow", async () => {
    const probe = createParserProbe();

    const invalid = await probe.client
      .post("/probe")
      .type("json")
      .send(jsonBodyOfSize(BODY_LIMIT + 1));

    expect(invalid.status).toBe(413);
    expect(probe.getHandlerCalls()).toBe(0);

    const valid = await probe.client
      .post("/probe")
      .send({ value: "valid" });

    expect(valid.status).toBe(200);
    expect(probe.getHandlerCalls()).toBe(1);
  });
});
