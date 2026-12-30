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


import {
  validateDatabaseSafety
} from "../../../src/config/env.config";

function productionEnv(): NodeJS.ProcessEnv {
  return {
    ...startupEnv(),
    NODE_ENV: "production",
    FRONTEND_URL: "https://frontend.example.test",
    AI_ENABLED: "false"
  };
}

function enabledProductionEnv(): NodeJS.ProcessEnv {
  return {
    ...productionEnv(),
    AI_ENABLED: "true",
    GROQ_API_KEY: "synthetic-st790-provider-key"
  };
}

describe("Production database safety policy", () => {
  type Flag = boolean | undefined;

  const possibleValues: Flag[] = [
    false,
    true,
    undefined
  ];

  const combinations = possibleValues.flatMap(
    synchronize => possibleValues.flatMap(
      dropSchema => possibleValues.map(
        migrationsRun => ({
          synchronize,
          dropSchema,
          migrationsRun,
          label:
            "synchronize=" + synchronize +
            ", dropSchema=" + dropSchema +
            ", migrationsRun=" + migrationsRun
        })
      )
    )
  );

  it.each(combinations)(
    "validates production flags: $label",
    ({
      synchronize,
      dropSchema,
      migrationsRun
    }) => {
      const options: Parameters<
        typeof validateDatabaseSafety
      >[0] = {};

      if (synchronize !== undefined) {
        options.synchronize = synchronize;
      }

      if (dropSchema !== undefined) {
        options.dropSchema = dropSchema;
      }

      if (migrationsRun !== undefined) {
        options.migrationsRun = migrationsRun;
      }

      const before = {
        ...options
      };

      const expectedFields: string[] = [];

      if (synchronize !== false) {
        expectedFields.push(
          "DB_SYNCHRONIZE"
        );
      }

      if (dropSchema !== false) {
        expectedFields.push(
          "DB_DROP_SCHEMA"
        );
      }

      if (migrationsRun !== false) {
        expectedFields.push(
          "DB_MIGRATIONS_RUN"
        );
      }

      if (expectedFields.length === 0) {
        expect(
          () => validateDatabaseSafety(
            options,
            "production"
          )
        ).not.toThrow();
      } else {
        expectEnvironmentError(
          () => validateDatabaseSafety(
            options,
            "production"
          ),
          expectedFields
        );
      }

      expect(options).toEqual(before);
    }
  );

  it.each([
    {
      label: "development",
      environment: "development"
    },
    {
      label: "test",
      environment: "test"
    },
    {
      label: "undefined environment",
      environment: undefined
    }
  ])(
    "does not incorrectly apply production-only database restrictions to $label",
    ({ environment }) => {
      expect(
        () => validateDatabaseSafety(
          {
            synchronize: true,
            dropSchema: true,
            migrationsRun: true
          },
          environment
        )
      ).not.toThrow();

      expect(
        () => validateDatabaseSafety(
          {},
          environment
        )
      ).not.toThrow();
    }
  );
});

describe("Production frontend HTTPS enforcement", () => {
  it.each([
    "http://localhost:5173",
    "http://frontend.example.test"
  ])(
    "rejects insecure production origin %s",
    origin => {
      const input = {
        ...productionEnv(),
        FRONTEND_URL: origin
      };

      expectEnvironmentError(
        () => validateStartupEnvironment(
          input
        ),
        ["FRONTEND_URL"]
      );
    }
  );

  it("accepts an HTTPS production frontend origin", () => {
    expect(
      parseEnvironment(
        productionEnv()
      )
    ).toEqual({
      NODE_ENV: "production",
      FRONTEND_URL: "https://frontend.example.test"
    });
  });
});

describe("Production AI startup safety policy", () => {
  it("accepts explicitly disabled AI without provider credentials", () => {
    const input = {
      ...productionEnv(),
      GROQ_API_KEY: undefined,
      GROQ_MODEL: "",
      AI_TIMEOUT_MS: "invalid"
    };

    expect(
      () => validateStartupEnvironment(
        input
      )
    ).not.toThrow();
  });

  it("accepts explicitly enabled AI with valid synthetic configuration", () => {
    expect(
      () => validateStartupEnvironment({
        ...enabledProductionEnv(),
        GROQ_MODEL: "unit-test-model",
        AI_TIMEOUT_MS: "30000",
        AI_SUMMARY_MAX_TOKENS: "512",
        AI_ANALYSIS_MAX_TOKENS: "1024"
      })
    ).not.toThrow();
  });

  it("accepts default AI enablement when valid synthetic credentials exist", () => {
    const input = {
      ...enabledProductionEnv(),
      AI_ENABLED: undefined
    };

    expect(
      () => validateStartupEnvironment(
        input
      )
    ).not.toThrow();
  });

  const unsafeAiCases = [
    ...cases("GROQ_API_KEY", [
      ["missing provider credential", undefined],
      ["blank provider credential", "   "]
    ]),

    ...cases("AI_ENABLED", [
      ["unsupported AI enablement setting", "yes"]
    ]),

    ...cases("AI_TIMEOUT_MS", [
      ["timeout below minimum", "999"],
      ["timeout above maximum", "60001"]
    ]),

    ...cases("AI_SUMMARY_MAX_TOKENS", [
      ["summary limit below minimum", "63"],
      ["summary limit above maximum", "4097"]
    ]),

    ...cases("AI_ANALYSIS_MAX_TOKENS", [
      ["analysis limit below minimum", "63"],
      ["analysis limit above maximum", "4097"]
    ]),

    ...cases("GROQ_MODEL", [
      ["empty model", ""],
      ["model name above 100 characters", "x".repeat(101)]
    ])
  ];

  it.each(unsafeAiCases)(
    "blocks production startup for unsafe AI configuration: $field - $label",
    ({ field, value }) => {
      const syntheticKey =
        "ST790-private-synthetic-provider-marker";

      const input: NodeJS.ProcessEnv = {
        ...enabledProductionEnv(),
        GROQ_API_KEY: syntheticKey,
        [field]: value
      };

      const before = {
        ...input
      };

      const error = expectEnvironmentError(
        () => validateStartupEnvironment(
          input
        ),
        ["AI_CONFIGURATION"]
      );

      expect(error.message)
        .toContain("AI_CONFIGURATION");

      expect(error.message)
        .not.toContain(syntheticKey);

      expect(JSON.stringify(error))
        .not.toContain(syntheticKey);

      expect(input).toEqual(before);
    }
  );
});

describe("Production mandatory configuration cannot be bypassed by disabling AI", () => {
  it("blocks invalid JWT configuration even when AI is disabled", () => {
    expectEnvironmentError(
      () => validateStartupEnvironment({
        ...productionEnv(),
        JWT_SECRET: "weak",
        AI_ENABLED: "false"
      }),
      ["JWT_SECRET"]
    );
  });

  it("blocks invalid database configuration even when AI is disabled", () => {
    expectEnvironmentError(
      () => validateStartupEnvironment({
        ...productionEnv(),
        DB_PASSWORD: undefined,
        AI_ENABLED: "false"
      }),
      ["DB_PASSWORD"]
    );
  });
});