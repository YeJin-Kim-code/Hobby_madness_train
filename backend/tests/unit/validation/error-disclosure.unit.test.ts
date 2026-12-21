import {
  describe,
  expect,
  it
} from "vitest";

import express from "express";
import request from "supertest";

import {
  AppError
} from "../../../src/errors/AppError";

import {
  ErrorCode
} from "../../../src/errors/ErrorCode";

import {
  errorHandler
} from "../../../src/middlewares/error.middleware";

import {
  requestIdMiddleware
} from "../../../src/middlewares/request-id.middleware";

const sensitiveValues = [
  {
    name: "SQL query",
    value: "SELECT password_hash FROM users"
  },
  {
    name: "database connection",
    value: "mysql://fake_user:fake_secret@db.invalid"
  },
  {
    name: "database password",
    value: "FAKE_DB_PASSWORD_ST708"
  },
  {
    name: "JWT secret",
    value: "FAKE_JWT_SECRET_ST708"
  },
  {
    name: "access token",
    value: "FAKE_ACCESS_TOKEN_ST708"
  },
  {
    name: "refresh token",
    value: "FAKE_REFRESH_TOKEN_ST708"
  },
  {
    name: "user password",
    value: "FAKE_USER_PASSWORD_ST708"
  },
  {
    name: "AI provider API key",
    value: "FAKE_GROQ_API_KEY_ST708"
  },
  {
    name: "internal AI prompt",
    value: "FAKE_PRIVATE_SYSTEM_PROMPT_ST708"
  },
  {
    name: "Windows source path",
    value: "C:\\private\\backend\\src\\auth.ts"
  },
  {
    name: "Linux source path",
    value: "/private/backend/src/auth.ts"
  },
  {
    name: "stack trace",
    value: "at privateFunction (internal.ts:99:10)"
  }
];

const SERVER_MESSAGE =
  "\uC11C\uBC84 \uC624\uB958\uAC00 \uBC1C\uC0DD\uD588\uC2B5\uB2C8\uB2E4.";

const REQUEST_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function createErrorProbe(error: unknown) {
  const app = express();

  app.use(requestIdMiddleware);

  app.get("/probe", (_req, _res, next) => {
    next(error);
  });

  app.use(errorHandler);

  return request(app);
}

function expectSafeServerResponse(
  response: {
    status: number;
    headers: Record<string, unknown>;
    body: Record<string, unknown>;
    text: string;
  },
  status: number,
  code: string,
  forbiddenValues: readonly string[] = []
): void {
  expect(response.status).toBe(status);

  expect(response.body).toEqual({
    success: false,
    code,
    message: SERVER_MESSAGE,
    requestId: expect.stringMatching(
      REQUEST_ID_PATTERN
    )
  });

  expect(response.headers["x-request-id"])
    .toBe(response.body.requestId);

  const exposed = JSON.stringify({
    headers: response.headers,
    body: response.body
  });

  for (const value of forbiddenValues) {
    expect(exposed).not.toContain(
      JSON.stringify(value).slice(1, -1)
    );
  }

  for (const field of [
    "stack",
    "cause",
    "details",
    "query",
    "parameters",
    "driverError",
    "password",
    "token",
    "apiKey",
    "sql"
  ]) {
    expect(response.body)
      .not.toHaveProperty(field);
  }
}

describe("Unexpected error information disclosure", () => {
  for (const entry of sensitiveValues) {
    it("hides " + entry.name, async () => {
      const error = new Error(entry.value);

      error.stack =
        "Error: " + entry.value +
        "\n at internalFunction (private.ts:1:1)";

      const response = await createErrorProbe(error)
        .get("/probe");

      expectSafeServerResponse(
        response,
        500,
        ErrorCode.INTERNAL_SERVER_ERROR,
        [
          entry.value,
          "internalFunction",
          "private.ts"
        ]
      );
    });
  }
});

describe("Structured internal errors", () => {
  it("hides database driver error fields", async () => {
    const error = Object.assign(
      new Error("FAKE_DATABASE_FAILURE"),
      {
        code: "ER_ACCESS_DENIED_ERROR",
        errno: 1045,
        sql: "SELECT private_column FROM users",
        parameters: ["FAKE_SQL_PARAMETER"],
        driverError: {
          message: "FAKE_DRIVER_MESSAGE",
          password: "FAKE_DRIVER_PASSWORD"
        }
      }
    );

    const response = await createErrorProbe(error)
      .get("/probe");

    expectSafeServerResponse(
      response,
      500,
      ErrorCode.INTERNAL_SERVER_ERROR,
      [
        "FAKE_DATABASE_FAILURE",
        "ER_ACCESS_DENIED_ERROR",
        "SELECT private_column FROM users",
        "FAKE_SQL_PARAMETER",
        "FAKE_DRIVER_MESSAGE",
        "FAKE_DRIVER_PASSWORD"
      ]
    );
  });

  it("hides nested error causes", async () => {
    const error = new Error(
      "FAKE_OUTER_ERROR",
      {
        cause: new Error("FAKE_INNER_SECRET")
      }
    );

    const response = await createErrorProbe(error)
      .get("/probe");

    expectSafeServerResponse(
      response,
      500,
      ErrorCode.INTERNAL_SERVER_ERROR,
      [
        "FAKE_OUTER_ERROR",
        "FAKE_INNER_SECRET"
      ]
    );
  });

  it("hides provider response data", async () => {
    const error = Object.assign(
      new Error("FAKE_PROVIDER_FAILURE"),
      {
        response: {
          status: 502,
          data: {
            apiKey: "FAKE_PROVIDER_KEY",
            prompt: "FAKE_PROVIDER_PROMPT"
          }
        },
        config: {
          headers: {
            Authorization: "Bearer FAKE_PROVIDER_TOKEN"
          }
        }
      }
    );

    const response = await createErrorProbe(error)
      .get("/probe");

    expectSafeServerResponse(
      response,
      500,
      ErrorCode.INTERNAL_SERVER_ERROR,
      [
        "FAKE_PROVIDER_FAILURE",
        "FAKE_PROVIDER_KEY",
        "FAKE_PROVIDER_PROMPT",
        "FAKE_PROVIDER_TOKEN"
      ]
    );
  });

  it("handles a circular error object safely", async () => {
    const error: Record<string, unknown> = {
      message: "FAKE_CIRCULAR_SECRET"
    };

    error.self = error;

    const response = await createErrorProbe(error)
      .get("/probe");

    expectSafeServerResponse(
      response,
      500,
      ErrorCode.INTERNAL_SERVER_ERROR,
      ["FAKE_CIRCULAR_SECRET"]
    );
  });
});

describe("Server AppError disclosure policy", () => {
  const cases = [
    {
      status: 500,
      code: ErrorCode.INTERNAL_SERVER_ERROR
    },
    {
      status: 502,
      code: ErrorCode.AI_PROVIDER_ERROR
    },
    {
      status: 503,
      code: ErrorCode.SERVICE_UNAVAILABLE
    },
    {
      status: 504,
      code: ErrorCode.AI_TIMEOUT
    },
    {
      status: 599,
      code: ErrorCode.INTERNAL_SERVER_ERROR
    }
  ];

  for (const entry of cases) {
    it("sanitizes server error " + entry.status, async () => {
      const error = new AppError(
        entry.status,
        entry.code,
        "FAKE_INTERNAL_MESSAGE",
        [
          {
            field: "database",
            message: "FAKE_INTERNAL_DETAIL"
          }
        ]
      );

      const response = await createErrorProbe(error)
        .get("/probe");

      expectSafeServerResponse(
        response,
        entry.status,
        entry.code,
        [
          "FAKE_INTERNAL_MESSAGE",
          "FAKE_INTERNAL_DETAIL"
        ]
      );
    });
  }

  it("hides validation details on a server error", async () => {
    const error = new AppError(
      500,
      ErrorCode.VALIDATION_ERROR,
      "FAKE_INTERNAL_VALIDATION_ERROR",
      [
        {
          field: "password",
          message: "FAKE_INTERNAL_PASSWORD"
        }
      ]
    );

    const response = await createErrorProbe(error)
      .get("/probe");

    expectSafeServerResponse(
      response,
      500,
      ErrorCode.VALIDATION_ERROR,
      [
        "FAKE_INTERNAL_VALIDATION_ERROR",
        "FAKE_INTERNAL_PASSWORD"
      ]
    );
  });
});

describe("Nonstandard error values", () => {
  const cases = [
    {
      name: "string",
      value: "FAKE_STRING_SECRET"
    },
    {
      name: "number",
      value: 987654321
    },
    {
      name: "boolean",
      value: true
    },
    {
      name: "plain object",
      value: {
        message: "FAKE_OBJECT_SECRET",
        stack: "FAKE_OBJECT_STACK"
      }
    },
    {
      name: "array",
      value: ["FAKE_ARRAY_SECRET"]
    }
  ];

  for (const entry of cases) {
    it("sanitizes a thrown " + entry.name, async () => {
      const response = await createErrorProbe(
        entry.value
      ).get("/probe");

      expectSafeServerResponse(
        response,
        500,
        ErrorCode.INTERNAL_SERVER_ERROR
      );

      expect(response.text).not.toContain("FAKE_");
    });
  }
});

describe("Invalid AppError status handling", () => {
  for (const status of [
    200,
    399,
    600,
    999,
    400.5,
    NaN,
    Infinity
  ]) {
    it("normalizes invalid status " + status, async () => {
      const error = new AppError(
        status,
        ErrorCode.BAD_REQUEST,
        "FAKE_INVALID_STATUS_SECRET"
      );

      const response = await createErrorProbe(error)
        .get("/probe");

      expectSafeServerResponse(
        response,
        500,
        ErrorCode.INTERNAL_SERVER_ERROR,
        ["FAKE_INVALID_STATUS_SECRET"]
      );
    });
  }
});

describe("Expected client error disclosure policy", () => {
  it("preserves safe validation details", async () => {
    const details = [
      {
        field: "email",
        message: "Email is required"
      },
      {
        field: "nickname",
        message: "Nickname is required"
      }
    ];

    const error = new AppError(
      400,
      ErrorCode.VALIDATION_ERROR,
      "Invalid input",
      details
    );

    const response = await createErrorProbe(error)
      .get("/probe");

    expect(response.status).toBe(400);

    expect(response.body).toEqual({
      success: false,
      code: ErrorCode.VALIDATION_ERROR,
      message: "Invalid input",
      details,
      requestId: expect.stringMatching(
        REQUEST_ID_PATTERN
      )
    });
  });

  it("omits details from non-validation client errors", async () => {
    const error = new AppError(
      403,
      ErrorCode.FORBIDDEN,
      "Access denied",
      [
        {
          field: "internal",
          message: "FAKE_FORBIDDEN_DETAIL"
        }
      ]
    );

    const response = await createErrorProbe(error)
      .get("/probe");

    expect(response.status).toBe(403);
    expect(response.body.success).toBe(false);
    expect(response.body.code).toBe(
      ErrorCode.FORBIDDEN
    );
    expect(response.body.message).toBe(
      "Access denied"
    );

    expect(response.body)
      .not.toHaveProperty("details");

    expect(response.text)
      .not.toContain("FAKE_FORBIDDEN_DETAIL");
  });

  it("omits stack and cause from expected errors", async () => {
    const error = Object.assign(
      new AppError(
        404,
        ErrorCode.NOT_FOUND,
        "Resource not found"
      ),
      {
        stack: "FAKE_CLIENT_STACK",
        cause: new Error("FAKE_CLIENT_CAUSE")
      }
    );

    const response = await createErrorProbe(error)
      .get("/probe");

    expect(response.status).toBe(404);

    expect(response.body.message)
      .toBe("Resource not found");

    expect(response.body)
      .not.toHaveProperty("stack");

    expect(response.body)
      .not.toHaveProperty("cause");

    expect(response.text).not.toContain("FAKE_");
  });
});

describe("Global parser error fallback disclosure", () => {
  it("hides malformed JSON error internals", async () => {
    const error = Object.assign(
      new SyntaxError("FAKE_JSON_PARSE_SECRET"),
      {
        type: "entity.parse.failed",
        status: 400,
        body: "FAKE_RAW_REQUEST_BODY"
      }
    );

    const response = await createErrorProbe(error)
      .get("/probe");

    expect(response.status).toBe(400);
    expect(response.body.success).toBe(false);
    expect(response.body.code).toBe(
      ErrorCode.BAD_REQUEST
    );

    expect(response.text).not.toContain("FAKE_");

    expect(response.body)
      .not.toHaveProperty("stack");

    expect(response.body)
      .not.toHaveProperty("body");
  });

  it("hides oversized body error internals", async () => {
    const error = Object.assign(
      new Error("FAKE_OVERSIZED_BODY_SECRET"),
      {
        type: "entity.too.large",
        status: 413,
        body: "FAKE_PRIVATE_BODY",
        limit: 102400,
        length: 102401
      }
    );

    const response = await createErrorProbe(error)
      .get("/probe");

    expect(response.status).toBe(413);
    expect(response.body.success).toBe(false);
    expect(response.body.code).toBe(
      ErrorCode.PAYLOAD_TOO_LARGE
    );

    expect(response.text).not.toContain("FAKE_");

    for (const field of [
      "stack",
      "body",
      "limit",
      "length"
    ]) {
      expect(response.body)
        .not.toHaveProperty(field);
    }
  });
});
