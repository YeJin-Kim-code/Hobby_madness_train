import { ErrorCode } from "../../../src/errors/ErrorCode";

import {
  describe,
  expect,
  it
} from "vitest";

import express from "express";
import request from "supertest";

import {
  requestIdMiddleware
} from "../../../src/middlewares/request-id.middleware";

import {
  errorHandler
} from "../../../src/middlewares/error.middleware";

import {
  notFoundHandler
} from "../../../src/middlewares/not-found.middleware";

import {
  AppError
} from "../../../src/errors/AppError";

const REQUEST_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

type ErrorResponse = {
  status: number;
  headers: Record<string, unknown>;
  body: Record<string, unknown>;
};

function expectErrorResponse(
  response: ErrorResponse,
  status: number,
  code?: string
): void {
  expect(response.status).toBe(status);

  expect(
    response.headers["content-type"]
  ).toMatch(/application\/json/);

  expect(response.body.success).toBe(false);

  expect(typeof response.body.code).toBe("string");
  expect(String(response.body.code).length)
    .toBeGreaterThan(0);

  if (code !== undefined) {
    expect(response.body.code).toBe(code);
  }

  expect(typeof response.body.message).toBe("string");

  expect(String(response.body.message).length)
    .toBeGreaterThan(0);

  expect(response.body.requestId)
    .toMatch(REQUEST_ID_PATTERN);

  expect(response.headers["x-request-id"])
    .toBe(response.body.requestId);
}

function createErrorProbe() {
  const app = express();

  app.use(requestIdMiddleware);

  app.use((req, res, next): void => {
    const contentLength = req.headers["content-length"];

    const hasBody =
        req.headers["transfer-encoding"] !== undefined ||
        (
            contentLength !== undefined &&
            Number(contentLength) > 0
        );

    if (
        hasBody &&
        !req.is([
            "application/json",
            "application/x-www-form-urlencoded",
        ])
    ) {
        res.status(415).json({
            success: false,
            code: "UNSUPPORTED_MEDIA_TYPE",
            message: "Unsupported request content type.",
            requestId: req.requestId,
        });

        return;
    }

    next();
});

  app.use(express.json({ limit: "100kb" }));

  app.use(express.urlencoded({
        extended: false,
        limit: "100kb",
        parameterLimit: 100,
    }));

  app.use((
        error: unknown,
        req: express.Request,
        res: express.Response,
        next: express.NextFunction,
    ): void => {
        if (
            typeof error === "object" &&
            error !== null &&
            "type" in error &&
            (
                error.type === "entity.too.large" ||
                error.type === "parameters.too.many"
            )
        ) {
            res.status(413).json({
                success: false,
                code: "PAYLOAD_TOO_LARGE",
                message: "Request body exceeds the allowed size.",
                requestId: req.requestId,
            });

            return;
        }

        if (
            typeof error === "object" &&
            error !== null &&
            "type" in error
        ) {
            if (error.type === "entity.parse.failed") {
                res.status(400).json({
                    success: false,
                    code: "INVALID_JSON",
                    message: "Invalid JSON request body.",
                    requestId: req.requestId,
                });

                return;
            }

            if (
                error.type === "charset.unsupported" ||
                error.type === "encoding.unsupported"
            ) {
                res.status(415).json({
                    success: false,
                    code: "UNSUPPORTED_MEDIA_TYPE",
                    message: "Unsupported request encoding.",
                    requestId: req.requestId,
                });

                return;
            }
        }

        next(error);
    });

  app.post("/probe", (_req, res) => {
    res.status(200).json({ success: true });
  });

  app.get("/error/:status", (req, _res, next) => {
    const status = Number(req.params.status);

    next(
      new AppError(
        status,
        ErrorCode.BAD_REQUEST,
        "Expected test error"
      )
    );
  });

  app.get("/unexpected", (_req, _res, next) => {
    next(new Error("Synthetic internal error"));
  });

  app.use(notFoundHandler);
  app.use(errorHandler);

  return request(app);
}

describe("Common application error responses", () => {
  const statuses = [
    400,
    401,
    403,
    404,
    409,
    422,
    429,
    500,
    502,
    503,
    504
  ];

  for (const status of statuses) {
    it("preserves HTTP status " + status, async () => {
      const response = await createErrorProbe()
        .get("/error/" + status);

      expectErrorResponse(response, status);

      if (status < 500) {
        expect(response.body.code)
          .toBe(ErrorCode.BAD_REQUEST);

        expect(response.body.message)
          .toBe("Expected test error");
      }
    });
  }

  it("returns a common response for an unexpected error", async () => {
    const response = await createErrorProbe()
      .get("/unexpected");

    expectErrorResponse(response, 500);
  });

  it("returns a common response for an unknown route", async () => {
    const response = await createErrorProbe()
      .get("/missing-route");

    expectErrorResponse(response, 404);
  });

  it("assigns different IDs to different requests", async () => {
    const client = createErrorProbe();

    const first = await client.get("/error/400");
    const second = await client.get("/error/400");

    expectErrorResponse(first, 400);
    expectErrorResponse(second, 400);

    expect(first.body.requestId)
      .not.toBe(second.body.requestId);
  });

  it("keeps request IDs isolated during concurrent errors", async () => {
    const client = createErrorProbe();

    const responses = await Promise.all(
      Array.from(
        { length: 10 },
        () => client.get("/error/400")
      )
    );

    for (const response of responses) {
      expectErrorResponse(response, 400);
    }

    expect(
      new Set(
        responses.map(
          response => response.body.requestId
        )
      ).size
    ).toBe(10);
  });
});

describe("Production parser error responses", () => {
  it("returns INVALID_JSON for malformed JSON", async () => {
    const response = await createErrorProbe()
      .post("/probe")
      .type("json")
      .send('{"value":');

    expectErrorResponse(
      response,
      400,
      "INVALID_JSON"
    );
  });

  it("returns PAYLOAD_TOO_LARGE for oversized JSON", async () => {
    const response = await createErrorProbe()
      .post("/probe")
      .send({
        value: "a".repeat(102401)
      });

    expectErrorResponse(
      response,
      413,
      "PAYLOAD_TOO_LARGE"
    );
  });

  it("returns PAYLOAD_TOO_LARGE for oversized form data", async () => {
    const response = await createErrorProbe()
      .post("/probe")
      .type("form")
      .send("value=" + "a".repeat(102401));

    expectErrorResponse(
      response,
      413,
      "PAYLOAD_TOO_LARGE"
    );
  });

  it("returns PAYLOAD_TOO_LARGE for excessive parameters", async () => {
    const body = Array.from(
      { length: 101 },
      (_, index) => "field" + index + "=1"
    ).join("&");

    const response = await createErrorProbe()
      .post("/probe")
      .type("form")
      .send(body);

    expectErrorResponse(
      response,
      413,
      "PAYLOAD_TOO_LARGE"
    );
  });

  it("rejects unsupported media types", async () => {
    const response = await createErrorProbe()
      .post("/probe")
      .type("text")
      .send("plain text");

    expectErrorResponse(
      response,
      415,
      "UNSUPPORTED_MEDIA_TYPE"
    );
  });

  it("rejects unsupported character sets", async () => {
    const response = await createErrorProbe()
      .post("/probe")
      .set(
        "Content-Type",
        "application/json; charset=iso-8859-1"
      )
      .send("{}");

    expectErrorResponse(
      response,
      415,
      "UNSUPPORTED_MEDIA_TYPE"
    );
  });

  it("rejects unsupported content encodings", async () => {
    const response = await createErrorProbe()
      .post("/probe")
      .type("json")
      .set("Content-Encoding", "unsupported")
      .send("{}");

    expectErrorResponse(
      response,
      415,
      "UNSUPPORTED_MEDIA_TYPE"
    );
  });

  it("preserves normal success responses", async () => {
    const response = await createErrorProbe()
      .post("/probe")
      .send({ value: "valid" });

    expect(response.status).toBe(200);

    expect(response.body).toEqual({
      success: true
    });
  });

  it("recovers after an error response", async () => {
    const client = createErrorProbe();

    const invalid = await client
      .post("/probe")
      .type("json")
      .send('{"value":');

    expectErrorResponse(
      invalid,
      400,
      "INVALID_JSON"
    );

    const valid = await client
      .post("/probe")
      .send({ value: "valid" });

    expect(valid.status).toBe(200);
    expect(valid.body.success).toBe(true);
  });
});
