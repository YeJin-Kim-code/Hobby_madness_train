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

import {
  readSetCookieHeaders,
  parseSetCookie,
  extractAccessToken
} from "../../helpers/auth-cookie.helper";

describe("Refresh cookie security attributes", () => {
  const runtime = useRealTestApplication();

  const ttlSeconds = 604800;

  async function login() {
    const fixture = createUserFixture();
    const client = runtime.createClient();

    const signup = await client.post(
      "/api/auth/signup",
      { body: fixture }
    );

    expect(signup.status).toBe(201);

    const startedAt = Date.now();

    const response = await client.post(
      "/api/auth/login",
      {
        body: {
          email: fixture.email,
          password: fixture.password
        }
      }
    );

    const finishedAt = Date.now();

    expect(response.status).toBe(200);

    const headers = readSetCookieHeaders(response);

    expect(headers).toHaveLength(1);

    const header = headers[0];

    if (!header) {
      throw new Error("Refresh cookie missing");
    }

    const cookie = parseSetCookie(header);

    expect(cookie.value.length)
      .toBeGreaterThan(0);

    return {
      client,
      fixture,
      response,
      cookie,
      header,
      startedAt,
      finishedAt,
      accessToken: extractAccessToken(response)
    };
  }

  it("issues exactly one refresh session cookie", async () => {
    const result = await login();

    expect(result.cookie.name)
      .toBe("refreshToken");

    expect(
      result.cookie.value === result.accessToken
    ).toBe(false);

    console.log("Cookie name: " + result.cookie.name);
    console.log("PASS: Separate refresh session cookie");
  });

  it("sets HttpOnly on the refresh cookie", async () => {
    const result = await login();

    expect(result.cookie.httpOnly)
      .toBe(true);

    console.log("PASS: HttpOnly attribute");
  });

  it("uses the expected local HTTP Secure policy", async () => {
    const result = await login();

    expect(process.env.NODE_ENV)
      .toBe("test");

    expect(result.cookie.secure)
      .toBe(false);

    console.log("PASS: Local HTTP cookie policy");
  });

  it("restricts cross-site cookie transmission", async () => {
    const result = await login();

    const sameSite = String(
      result.cookie.sameSite
    ).toLowerCase();

    expect(sameSite)
      .toBe("strict");

    console.log("SameSite: " + sameSite);
    console.log("PASS: SameSite protection");
  });

  it("restricts the refresh cookie to authentication routes", async () => {
    const result = await login();

    expect(result.cookie.path)
      .toBe("/api/auth");

    console.log("PASS: Authentication cookie path");
  });

  it("does not set a broad Domain attribute", async () => {
    const result = await login();

    expect(
      /(?:^|;)\s*Domain\s*=/i.test(result.header)
    ).toBe(false);

    console.log("PASS: Host-only cookie");
  });

  it("sets a seven-day maximum cookie lifetime", async () => {
    const result = await login();

    expect(process.env.REFRESH_TOKEN_TTL_SECONDS)
      .toBe(String(ttlSeconds));

    const maxAge = result.cookie.maxAge;

    if (
      typeof maxAge !== "number" ||
      !Number.isSafeInteger(maxAge)
    ) {
      throw new Error("Invalid cookie Max-Age");
    }

    expect(maxAge)
      .toBeGreaterThanOrEqual(ttlSeconds - 2);

    expect(maxAge)
      .toBeLessThanOrEqual(ttlSeconds);

    console.log(
      "Configured TTL: " + ttlSeconds
    );

    console.log(
      "Actual cookie Max-Age: " + maxAge
    );

    console.log(
      "TTL difference: " + (ttlSeconds - maxAge)
    );

    console.log(
      "PASS: Seven-day cookie lifetime within issuance tolerance"
    );
  });

  it("sets a consistent absolute expiration timestamp", async () => {
    const result = await login();

    const match = result.header.match(
      /(?:^|;)\s*Expires=([^;]+)/i
    );

    const rawExpires = match?.[1];

    if (!rawExpires) {
      throw new Error("Cookie Expires missing");
    }

    const expiresAt = Date.parse(rawExpires);

    expect(Number.isFinite(expiresAt))
      .toBe(true);

    const earliest =
      result.startedAt +
      ttlSeconds * 1000 -
      2000;

    const latest =
      result.finishedAt +
      ttlSeconds * 1000 +
      2000;

    expect(expiresAt)
      .toBeGreaterThanOrEqual(earliest);

    expect(expiresAt)
      .toBeLessThanOrEqual(latest);

    console.log("PASS: Consistent cookie expiration");
  });

  it("does not expose refresh credentials in the response body", async () => {
    const result = await login();

    expect(
      result.response.text.includes(
        result.cookie.value
      )
    ).toBe(false);

    expect(result.response.body)
      .not.toHaveProperty("refreshToken");

    expect(result.response.body.data)
      .not.toHaveProperty("refreshToken");

    console.log("PASS: Refresh credential disclosure prevented");
  });

  it("issues independent cookies for different users", async () => {
    const first = await login();
    const second = await login();

    expect(first.cookie.name)
      .toBe(second.cookie.name);

    expect(
      first.cookie.value === second.cookie.value
    ).toBe(false);

    console.log("PASS: Independent user refresh cookies");
  });

  it("issues independent cookies for repeated login sessions", async () => {
    const first = await login();

    const secondClient =
      runtime.createClient();

    const response = await secondClient.post(
      "/api/auth/login",
      {
        body: {
          email: first.fixture.email,
          password: first.fixture.password
        }
      }
    );

    expect(response.status).toBe(200);

    const headers = readSetCookieHeaders(response);

    expect(headers).toHaveLength(1);

    const header = headers[0];

    if (!header) {
      throw new Error("Second refresh cookie missing");
    }

    const second = parseSetCookie(header);

    expect(
      first.cookie.value === second.value
    ).toBe(false);

    console.log("PASS: Independent login session cookies");
  });

  it("prevents caching of authentication responses", async () => {
    const result = await login();

    const cacheControl = String(
      result.response.headers["cache-control"]
    );

    expect(
      cacheControl.toLowerCase()
    ).toContain("no-store");

    console.log("PASS: Authentication cache prevention");
  });
});
