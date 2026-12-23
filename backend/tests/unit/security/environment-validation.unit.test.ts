import { describe, it, expect } from "vitest";

import {
  parseEnvironment,
  parseJwtEnvironment,
  parseDatabaseEnvironment,
  validateStartupEnvironment,
  EnvironmentValidationError
} from "../../../src/config/env.config";

const TEST_SECRET =
  "0123456789abcdefghijklmnopqrstuvwxyz";

function commonEnv(): NodeJS.ProcessEnv {
  return {
    NODE_ENV: "development",
    FRONTEND_URL: "http://localhost:5173"
  };
}

function jwtEnv(): NodeJS.ProcessEnv {
  return {
    JWT_SECRET: TEST_SECRET,
    JWT_ISSUER: "hobbystamp-unit-test",
    JWT_AUDIENCE: "hobbystamp-test-client"
  };
}

function databaseEnv(): NodeJS.ProcessEnv {
  return {
    DB_HOST: "localhost",
    DB_USERNAME: "unit_test_user",
    DB_PASSWORD: "synthetic-unit-test-password",
    DB_DATABASE: "hobbystamp_test"
  };
}

function startupEnv(): NodeJS.ProcessEnv {
  return {
    ...commonEnv(),
    ...jwtEnv(),
    ...databaseEnv()
  };
}

type InvalidCase = {
  field: string;
  label: string;
  value: string | undefined;
};

function cases(
  field: string,
  values: Array<[string, string | undefined]>
): InvalidCase[] {
  return values.map(
    ([label, value]) => ({
      field,
      label,
      value
    })
  );
}

function expectEnvironmentError(
  operation: () => unknown,
  expectedFields: string[]
) {
  let caught: unknown;

  try {
    operation();
  } catch (error) {
    caught = error;
  }

  expect(caught)
    .toBeInstanceOf(EnvironmentValidationError);

  if (!(caught instanceof EnvironmentValidationError)) {
    throw new Error(
      "Expected EnvironmentValidationError"
    );
  }

  expect(caught.name)
    .toBe("EnvironmentValidationError");

  expect([...caught.fields].sort())
    .toEqual([...expectedFields].sort());

  expect(
    new Set(caught.fields).size
  ).toBe(caught.fields.length);

  expect(
    Object.isFrozen(caught.fields)
  ).toBe(true);

  return caught;
}

describe("Common environment validation", () => {
  it("defaults to development and returns immutable parsed configuration", () => {
    const input = {
      FRONTEND_URL: "http://localhost:5173",
      UNRECOGNIZED_ENV: "ignored"
    };

    const result = parseEnvironment(input);

    expect(result).toEqual({
      NODE_ENV: "development",
      FRONTEND_URL: "http://localhost:5173"
    });

    expect(Object.isFrozen(result))
      .toBe(true);

    expect(input).toEqual({
      FRONTEND_URL: "http://localhost:5173",
      UNRECOGNIZED_ENV: "ignored"
    });
  });

  it.each([
    {
      mode: "development",
      origin: "http://localhost:5173"
    },
    {
      mode: "test",
      origin: "http://127.0.0.1:5173"
    },
    {
      mode: "production",
      origin: "https://frontend.example.test"
    }
  ])("accepts valid $mode configuration", ({ mode, origin }) => {
    expect(
      parseEnvironment({
        NODE_ENV: mode,
        FRONTEND_URL: origin
      })
    ).toEqual({
      NODE_ENV: mode,
      FRONTEND_URL: origin
    });
  });

  const invalidCases = [
    ...cases("NODE_ENV", [
      ["empty environment", ""],
      ["unsupported staging environment", "staging"],
      ["incorrect case", "Production"],
      ["surrounding whitespace", " production"]
    ]),

    ...cases("FRONTEND_URL", [
      ["missing origin", undefined],
      ["empty origin", ""],
      ["whitespace origin", " "],
      ["malformed URL", "not-an-origin"],
      ["unsupported protocol", "ftp://frontend.example.test"],
      ["trailing slash", "https://frontend.example.test/"],
      ["URL path", "https://frontend.example.test/path"],
      ["query string", "https://frontend.example.test?x=1"],
      ["URL fragment", "https://frontend.example.test#fragment"],
      ["embedded credentials", "https://test:fake@frontend.example.test"],
      ["explicit default port", "https://frontend.example.test:443"],
      ["noncanonical hostname", "https://FRONTEND.example.test"],
      ["leading whitespace", " https://frontend.example.test"],
      ["trailing whitespace", "https://frontend.example.test "],
      ["protocol-relative origin", "//frontend.example.test"]
    ])
  ];

  it.each(invalidCases)(
    "rejects $field: $label",
    ({ field, value }) => {
      expectEnvironmentError(
        () => parseEnvironment({
          ...commonEnv(),
          [field]: value
        }),
        [field]
      );
    }
  );
});

describe("JWT environment validation", () => {
  it("applies default JWT TTL values and freezes the result", () => {
    const result = parseJwtEnvironment(
      jwtEnv()
    );

    expect(result).toEqual({
      JWT_SECRET: TEST_SECRET,
      JWT_ISSUER: "hobbystamp-unit-test",
      JWT_AUDIENCE: "hobbystamp-test-client",
      ACCESS_TOKEN_TTL_SECONDS: 900,
      REFRESH_TOKEN_TTL_SECONDS: 604800
    });

    expect(Object.isFrozen(result))
      .toBe(true);
  });

  it("accepts the minimum byte length and a valid multibyte secret", () => {
    const minimumSecret =
      TEST_SECRET.slice(0, 32);

    const multibyteSecret =
      "\uAC00\uB098\uB2E4\uB77C\uB9C8\uBC14\uC0AC\uC544\uC790\uCC28\uCE74";

    expect(
      Buffer.byteLength(minimumSecret, "utf8")
    ).toBe(32);

    expect(
      parseJwtEnvironment({
        ...jwtEnv(),
        JWT_SECRET: minimumSecret
      }).JWT_SECRET
    ).toBe(minimumSecret);

    expect(
      Buffer.byteLength(multibyteSecret, "utf8")
    ).toBe(33);

    expect(
      parseJwtEnvironment({
        ...jwtEnv(),
        JWT_SECRET: multibyteSecret
      }).JWT_SECRET
    ).toBe(multibyteSecret);
  });

  it("accepts the minimum and maximum JWT TTL boundaries", () => {
    const minimum = parseJwtEnvironment({
      ...jwtEnv(),
      ACCESS_TOKEN_TTL_SECONDS: "60",
      REFRESH_TOKEN_TTL_SECONDS: "1"
    });

    expect(minimum.ACCESS_TOKEN_TTL_SECONDS)
      .toBe(60);

    expect(minimum.REFRESH_TOKEN_TTL_SECONDS)
      .toBe(1);

    const maximum = parseJwtEnvironment({
      ...jwtEnv(),
      ACCESS_TOKEN_TTL_SECONDS: "900",
      REFRESH_TOKEN_TTL_SECONDS: "604800"
    });

    expect(maximum.ACCESS_TOKEN_TTL_SECONDS)
      .toBe(900);

    expect(maximum.REFRESH_TOKEN_TTL_SECONDS)
      .toBe(604800);
  });

  it.each([
    "JWT_ISSUER",
    "JWT_AUDIENCE"
  ])("accepts a 256-character %s", field => {
    const input = {
      ...jwtEnv(),
      [field]: "x".repeat(256)
    };

    const result = parseJwtEnvironment(input);

    expect(result).toHaveProperty(
      field,
      "x".repeat(256)
    );
  });

  const ttlCases: Array<
    [string, string | undefined]
  > = [
    ["zero", "0"],
    ["negative number", "-1"],
    ["decimal number", "1.5"],
    ["scientific notation", "1e2"],
    ["leading zero", "01"],
    ["leading whitespace", " 1"],
    ["trailing whitespace", "1 "],
    ["empty string", ""],
    ["infinity", "Infinity"]
  ];

  const invalidCases = [
    ...cases("JWT_SECRET", [
      ["missing secret", undefined],
      ["empty secret", ""],
      ["31-byte secret", TEST_SECRET.slice(0, 31)],
      ["low-entropy secret", "a".repeat(32)],
      ["weak secret prefix", "secret-" + TEST_SECRET],
      ["weak JWT prefix", "jwtsecret_" + TEST_SECRET],
      ["uppercase weak prefix", "PASSWORD-" + TEST_SECRET],
      ["leading whitespace", " " + TEST_SECRET],
      ["trailing whitespace", TEST_SECRET + " "],
      [
        "multibyte secret below 32 bytes",
        "\uAC00\uB098\uB2E4\uB77C\uB9C8\uBC14\uC0AC\uC544\uC790\uCC28"
      ]
    ]),

    ...cases("JWT_ISSUER", [
      ["missing issuer", undefined],
      ["empty issuer", ""],
      ["issuer above 256 characters", "x".repeat(257)],
      ["leading whitespace", " issuer"],
      ["trailing whitespace", "issuer "],
      ["whitespace-only issuer", " "]
    ]),

    ...cases("JWT_AUDIENCE", [
      ["missing audience", undefined],
      ["empty audience", ""],
      ["audience above 256 characters", "x".repeat(257)],
      ["leading whitespace", " audience"],
      ["trailing whitespace", "audience "],
      ["whitespace-only audience", " "]
    ]),

    ...cases(
      "ACCESS_TOKEN_TTL_SECONDS",
      [
        ...ttlCases,
        ["above maximum TTL", "901"]
      ]
    ),

    ...cases(
      "REFRESH_TOKEN_TTL_SECONDS",
      [
        ...ttlCases,
        ["above maximum TTL", "604801"]
      ]
    )
  ];

  it.each(invalidCases)(
    "rejects $field: $label",
    ({ field, value }) => {
      expectEnvironmentError(
        () => parseJwtEnvironment({
          ...jwtEnv(),
          [field]: value
        }),
        [field]
      );
    }
  );
});

describe("Database environment validation", () => {
  it("applies the default database port and freezes the result", () => {
    const result = parseDatabaseEnvironment(
      databaseEnv()
    );

    expect(result).toEqual({
      DB_HOST: "localhost",
      DB_PORT: 3306,
      DB_USERNAME: "unit_test_user",
      DB_PASSWORD: "synthetic-unit-test-password",
      DB_DATABASE: "hobbystamp_test"
    });

    expect(Object.isFrozen(result))
      .toBe(true);
  });

  it("accepts valid database port boundaries", () => {
    expect(
      parseDatabaseEnvironment({
        ...databaseEnv(),
        DB_PORT: "1"
      }).DB_PORT
    ).toBe(1);

    expect(
      parseDatabaseEnvironment({
        ...databaseEnv(),
        DB_PORT: "65535"
      }).DB_PORT
    ).toBe(65535);
  });

  it("preserves meaningful password whitespace", () => {
    const password = " synthetic-test-password ";

    expect(
      parseDatabaseEnvironment({
        ...databaseEnv(),
        DB_PASSWORD: password
      }).DB_PASSWORD
    ).toBe(password);
  });

  it("accepts configured maximum host and database name lengths", () => {
    const host = "a".repeat(253);
    const database = "x".repeat(64);

    const parsed = parseDatabaseEnvironment({
      ...databaseEnv(),
      DB_HOST: host,
      DB_DATABASE: database
    });

    expect(parsed.DB_HOST).toBe(host);

    expect(parsed.DB_DATABASE)
      .toBe(database);
  });

  const invalidCases = [
    ...cases("DB_HOST", [
      ["missing host", undefined],
      ["empty host", ""],
      ["host containing whitespace", "bad host"],
      ["URL instead of host", "https://db.example.test"],
      ["host containing path", "db.example.test/path"],
      ["host containing credentials", "user@db.example.test"],
      ["host exceeding 253 characters", "a".repeat(254)]
    ]),

    ...cases("DB_PORT", [
      ["zero port", "0"],
      ["port exceeding 65535", "65536"],
      ["negative port", "-1"],
      ["decimal port", "1.5"],
      ["scientific notation", "1e3"],
      ["leading whitespace", " 3306"],
      ["trailing whitespace", "3306 "],
      ["empty port", ""]
    ]),

    ...cases("DB_USERNAME", [
      ["missing username", undefined],
      ["empty username", ""],
      ["leading whitespace", " test_user"],
      ["trailing whitespace", "test_user "]
    ]),

    ...cases("DB_PASSWORD", [
      ["missing password", undefined],
      ["empty password", ""],
      ["whitespace-only password", "   "]
    ]),

    ...cases("DB_DATABASE", [
      ["missing database name", undefined],
      ["empty database name", ""],
      ["hyphen in database name", "invalid-name"],
      ["space in database name", "invalid name"],
      ["slash in database name", "invalid/name"],
      ["period in database name", "invalid.name"],
      ["database name exceeding 64 characters", "x".repeat(65)]
    ])
  ];

  it.each(invalidCases)(
    "rejects $field: $label",
    ({ field, value }) => {
      expectEnvironmentError(
        () => parseDatabaseEnvironment({
          ...databaseEnv(),
          [field]: value
        }),
        [field]
      );
    }
  );
});

describe("Startup environment validation", () => {
  it.each([
    "development",
    "test"
  ])("accepts valid %s startup configuration", mode => {
    const input = {
      ...startupEnv(),
      NODE_ENV: mode
    };

    const before = {
      ...input
    };

    expect(
      () => validateStartupEnvironment(input)
    ).not.toThrow();

    expect(input).toEqual(before);
  });

  it("rejects startup when the common configuration is missing", () => {
    expectEnvironmentError(
      () => validateStartupEnvironment({
        ...startupEnv(),
        FRONTEND_URL: undefined
      }),
      ["FRONTEND_URL"]
    );
  });

  it("rejects startup when JWT configuration is invalid", () => {
    expectEnvironmentError(
      () => validateStartupEnvironment({
        ...startupEnv(),
        JWT_SECRET: "weak"
      }),
      ["JWT_SECRET"]
    );
  });

  it("rejects startup when database configuration is invalid", () => {
    expectEnvironmentError(
      () => validateStartupEnvironment({
        ...startupEnv(),
        DB_DATABASE: "invalid/database"
      }),
      ["DB_DATABASE"]
    );
  });

  it("reports field names without revealing invalid secret values", () => {
    const invalidSecret =
      "secret-ST789-private-synthetic-marker";

    const invalidIssuer =
      " ST789-private-issuer ";

    const caught = expectEnvironmentError(
      () => parseJwtEnvironment({
        ...jwtEnv(),
        JWT_SECRET: invalidSecret,
        JWT_ISSUER: invalidIssuer
      }),
      [
        "JWT_SECRET",
        "JWT_ISSUER"
      ]
    );

    expect(caught.message)
      .toContain("JWT_SECRET");

    expect(caught.message)
      .toContain("JWT_ISSUER");

    expect(caught.message)
      .not.toContain(invalidSecret);

    expect(caught.message)
      .not.toContain(invalidIssuer);

    expect(JSON.stringify(caught))
      .not.toContain(invalidSecret);

    expect(JSON.stringify(caught))
      .not.toContain(invalidIssuer);
  });
});