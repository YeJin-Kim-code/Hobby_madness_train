import { describe, expect, it } from "vitest";

import {
    EnvironmentValidationError,
    parseJwtEnvironment,
} from "../../../src/config/env.config";

function createJwtEnvironment(
    overrides: NodeJS.ProcessEnv = {},
): NodeJS.ProcessEnv {
    return {
        JWT_SECRET: "synthetic-fixture-JWT-AbCdEf0123456789",
        JWT_ISSUER: "hobbystamp-test",
        JWT_AUDIENCE: "hobbystamp-test-client",
        ...overrides,
    };
}

describe("JWT TTL configuration and issuance policy alignment", () => {
    it.each([
        "0",
        "1",
        "15",
        "59",
        "901",
    ])(
        "rejects an invalid access token TTL of %s seconds",
        (ttl) => {
            const environment = createJwtEnvironment({
                ACCESS_TOKEN_TTL_SECONDS: ttl,
            });

            expect(() =>
                parseJwtEnvironment(environment),
            ).toThrow(EnvironmentValidationError);

            expect(() =>
                parseJwtEnvironment(environment),
            ).toThrow(/ACCESS_TOKEN_TTL_SECONDS/);
        },
    );

    it.each([
        ["60", 60],
        ["61", 61],
        ["900", 900],
    ])(
        "accepts an access token TTL of %s seconds",
        (raw, expected) => {
            const environment = createJwtEnvironment({
                ACCESS_TOKEN_TTL_SECONDS: raw,
            });

            expect(
                parseJwtEnvironment(environment)
                    .ACCESS_TOKEN_TTL_SECONDS,
            ).toBe(expected);
        },
    );

    it("preserves both default JWT TTL values", () => {
        const config = parseJwtEnvironment(
            createJwtEnvironment(),
        );

        expect(config.ACCESS_TOKEN_TTL_SECONDS).toBe(900);
        expect(config.REFRESH_TOKEN_TTL_SECONDS).toBe(604800);
    });

    it("does not change the refresh token minimum TTL", () => {
        const config = parseJwtEnvironment(
            createJwtEnvironment({
                ACCESS_TOKEN_TTL_SECONDS: "60",
                REFRESH_TOKEN_TTL_SECONDS: "1",
            }),
        );

        expect(config.ACCESS_TOKEN_TTL_SECONDS).toBe(60);
        expect(config.REFRESH_TOKEN_TTL_SECONDS).toBe(1);
    });
});
