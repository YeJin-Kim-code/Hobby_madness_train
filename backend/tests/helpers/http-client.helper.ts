import request from "supertest";
import type { Application } from "express";
import type { Test } from "supertest";

export const TEST_ORIGIN =
  "http://localhost:5173";

export type HttpMethod =
  | "GET"
  | "POST"
  | "PUT"
  | "PATCH"
  | "DELETE"
  | "OPTIONS"
  | "HEAD";

export type HttpRequestOptions = {
  accessToken?: string;
  origin?: string | false;
  idempotencyKey?: string;
  headers?: Record<string, string>;
  query?: Record<string, unknown>;
  body?: object | string;
};

export function createHttpTestClient(
  app: Application
) {
  if (
    typeof app !== "function" ||
    typeof app.use !== "function" ||
    typeof app.set !== "function"
  ) {
    throw new Error(
      "An Express application is required"
    );
  }

  const agent = request.agent(app);

  function send(
    method: HttpMethod,
    path: string,
    options: HttpRequestOptions = {}
  ): Test {
    if (
      !path.startsWith("/") ||
      path.startsWith("//") ||
      path.includes("\\") ||
      /[\r\n]/.test(path)
    ) {
      throw new Error(
        "Only local application paths are allowed"
      );
    }

    let test: Test;

    switch (method) {
      case "GET":
        test = agent.get(path);
        break;

      case "POST":
        test = agent.post(path);
        break;

      case "PUT":
        test = agent.put(path);
        break;

      case "PATCH":
        test = agent.patch(path);
        break;

      case "DELETE":
        test = agent.delete(path);
        break;

      case "OPTIONS":
        test = agent.options(path);
        break;

      case "HEAD":
        test = agent.head(path);
        break;

      default:
        throw new Error(
          "Unsupported HTTP method"
        );
    }

    test
      .set("Accept", "application/json")
      .timeout({
        response: 5000,
        deadline: 10000
      });

    if (options.origin !== false) {
      test.set(
        "Origin",
        options.origin ?? TEST_ORIGIN
      );
    }

    if (options.accessToken !== undefined) {
      test.set(
        "Authorization",
        "Bearer " + options.accessToken
      );
    }

    if (options.idempotencyKey !== undefined) {
      test.set(
        "Idempotency-Key",
        options.idempotencyKey
      );
    }

    if (options.query !== undefined) {
      test.query(options.query);
    }

    if (options.body !== undefined) {
      test
        .set("Content-Type", "application/json")
        .send(options.body);
    }

    for (const [name, value] of Object.entries(
      options.headers ?? {}
    )) {
      test.set(name, value);
    }

    return test;
  }

  return Object.freeze({
    send,

    get: (
      path: string,
      options?: HttpRequestOptions
    ) => send("GET", path, options),

    post: (
      path: string,
      options?: HttpRequestOptions
    ) => send("POST", path, options),

    put: (
      path: string,
      options?: HttpRequestOptions
    ) => send("PUT", path, options),

    patch: (
      path: string,
      options?: HttpRequestOptions
    ) => send("PATCH", path, options),

    delete: (
      path: string,
      options?: HttpRequestOptions
    ) => send("DELETE", path, options),

    options: (
      path: string,
      options?: HttpRequestOptions
    ) => send("OPTIONS", path, options),

    head: (
      path: string,
      options?: HttpRequestOptions
    ) => send("HEAD", path, options)
  });
}

export type HttpTestClient =
  ReturnType<typeof createHttpTestClient>;
