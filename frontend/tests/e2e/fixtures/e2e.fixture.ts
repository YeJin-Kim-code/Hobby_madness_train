import {
    test as base,
    expect,
    request as playwrightRequest,
} from "@playwright/test";

import type {
    APIRequestContext,
    BrowserContext,
} from "@playwright/test";

import { randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import path from "node:path";

export const FRONTEND_URL =
    "http://localhost:5173";

export const BACKEND_URL =
    "http://localhost:3101";

const allowedOrigins = new Set([
    FRONTEND_URL,
    BACKEND_URL,
    "http://127.0.0.1:3101",
]);

const execute = promisify(execFile);

export interface E2EAccount {
    readonly email: string;
    readonly password: string;
    readonly nickname: string;
}

export interface RegisteredE2EAccount
    extends E2EAccount {
    readonly id: number;
}

export interface E2ESession {
    readonly accessToken: string;

    readonly user: {
        readonly id: number;
        readonly email: string;
        readonly nickname: string;
    };
}

export function createSyntheticAccount():
    E2EAccount {

    const identifier = randomUUID();

    return Object.freeze({
        email:
            `e2e-${identifier}@example.test`,

        password:
            `E2e!${identifier}`,

        nickname:
            `E2E-${identifier.slice(0, 12)}`,
    });
}

export async function resetE2EDatabase():
    Promise<void> {

    const backendRoot = path.resolve(
        process.cwd(),
        "../backend",
    );

    const launcher = path.join(
        backendRoot,
        "tests/e2e/e2e-server.cjs",
    );

    const result = await execute(
        process.execPath,
        [
            launcher,
            "--reset-fixtures",
        ],
        {
            cwd: backendRoot,
            timeout: 90000,
            windowsHide: true,
        },
    );

    if (
        !result.stdout.includes(
            "PASS: Dedicated E2E fixture reset",
        )
    ) {
        throw new Error(
            "E2E database reset verification failed",
        );
    }
}

export async function createLocalApiContext():
    Promise<APIRequestContext> {

    return playwrightRequest.newContext({
        baseURL: BACKEND_URL,

        extraHTTPHeaders: {
            Origin: FRONTEND_URL,
        },
    });
}

export async function signupAccount(
    api: APIRequestContext,
    account: E2EAccount,
): Promise<RegisteredE2EAccount> {

    const response = await api.post(
        "/api/auth/signup",
        {
            data: {
                email: account.email,
                password: account.password,
                nickname: account.nickname,
            },
            maxRedirects: 0,
        },
    );

    expect(response.status()).toBe(201);

    const body = await response.json();

    expect(
        Number.isSafeInteger(body.data?.id),
    ).toBe(true);

    expect(body.data.id)
        .toBeGreaterThan(0);

    expect(body.data.email)
        .toBe(account.email);

    expect(body.data.nickname)
        .toBe(account.nickname);

    expect(body.data.password)
        .toBeUndefined();

    return Object.freeze({
        ...account,
        id: body.data.id,
    });
}

export async function loginAccount(
    api: APIRequestContext,
    account: E2EAccount,
): Promise<E2ESession> {

    const response = await api.post(
        "/api/auth/login",
        {
            data: {
                email: account.email,
                password: account.password,
            },
            maxRedirects: 0,
        },
    );

    expect(response.status()).toBe(200);

    const body = await response.json();

    expect(typeof body.data?.accessToken)
        .toBe("string");

    expect(body.data.accessToken.length)
        .toBeGreaterThan(0);

    expect(body.data.user.email)
        .toBe(account.email);

    expect(body.data.user.nickname)
        .toBe(account.nickname);

    return {
        accessToken: body.data.accessToken,

        user: {
            id: body.data.user.id,
            email: body.data.user.email,
            nickname: body.data.user.nickname,
        },
    };
}

export async function installLocalNetworkGuard(
    context: BrowserContext,
): Promise<void> {

    await context.route(
        "**/*",

        async route => {
            const url = new URL(
                route.request().url(),
            );

            if (
                !allowedOrigins.has(url.origin)
            ) {
                await route.abort();
                return;
            }

            await route.continue();
        },
    );
}

interface E2EFixtures {
    databaseIsolation: void;

    localNetworkGuard: void;

    api: APIRequestContext;

    newAccount: E2EAccount;

    registeredAccount: RegisteredE2EAccount;

    accountFactory:
        () => Promise<RegisteredE2EAccount>;
}

export const test = base.extend<E2EFixtures>({
    databaseIsolation: [
        async ({}, use) => {
            await resetE2EDatabase();

            try {
                await use(undefined);
            } finally {
                await resetE2EDatabase();
            }
        },
        {
            auto: true,
            timeout: 120000,
        },
    ],

    localNetworkGuard: [
        async (
            {
                context,
                databaseIsolation,
            },
            use,
        ) => {
            void databaseIsolation;

            await installLocalNetworkGuard(
                context,
            );

            await use(undefined);
        },
        {
            auto: true,
        },
    ],

    api: async (
        { databaseIsolation },
        use,
    ) => {
        void databaseIsolation;

        const api = await createLocalApiContext();

        try {
            await use(api);
        } finally {
            await api.dispose();
        }
    },

    newAccount: async ({}, use) => {
        await use(
            createSyntheticAccount(),
        );
    },

    registeredAccount: async (
        { api, newAccount },
        use,
    ) => {
        const account = await signupAccount(
            api,
            newAccount,
        );

        await use(account);
    },

    accountFactory: async (
        { api },
        use,
    ) => {
        await use(
            () => signupAccount(
                api,
                createSyntheticAccount(),
            ),
        );
    },
});

test.use({
    serviceWorkers: "block",
});

export { expect };