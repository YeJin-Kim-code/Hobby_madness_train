import {
    cleanup,
    render,
} from "@testing-library/react";

import type {
    RenderOptions,
} from "@testing-library/react";

import userEvent from "@testing-library/user-event";

import {
    MemoryRouter,
} from "react-router-dom";

import type {
    ComponentProps,
    ReactElement,
    ReactNode,
} from "react";

import {
    afterEach,
} from "vitest";

import {
    AuthProvider,
} from "../../src/auth/AuthProvider";

import {
    setAuthenticated,
    setInitializing,
    setUnauthenticated,
} from "../../src/auth/authStore";

import {
    closeAuthChannel,
} from "../../src/auth/authChannel";

import type {
    AuthUser,
} from "../../src/auth/auth.types";

export type TestAuthSession =
    | {
        readonly status: "unauthenticated";
    }
    | {
        readonly status: "authenticated";
        readonly user: AuthUser;
        readonly accessToken: string;
    }
    | {
        readonly status: "initializing";
    };

type RouterEntries = NonNullable<
    ComponentProps<typeof MemoryRouter>["initialEntries"]
>;

export interface RenderWithProvidersOptions
    extends Omit<RenderOptions, "wrapper"> {
    readonly initialEntries?: RouterEntries;
    readonly initialIndex?: number;
    readonly auth?: TestAuthSession;
}

export function initializeTestAuth(
    session: TestAuthSession,
): void {
    switch (session.status) {
        case "authenticated":
            setAuthenticated(
                session.user,
                session.accessToken,
            );
            return;

        case "initializing":
            setInitializing();
            return;

        case "unauthenticated":
            setUnauthenticated();
            return;
    }
}

export function resetTestAuth(): void {
    try {
        setInitializing();
    } finally {
        closeAuthChannel();
    }
}

afterEach(() => {
    try {
        cleanup();
    } finally {
        resetTestAuth();
    }
});

export function renderWithProviders(
    ui: ReactElement,
    options: RenderWithProvidersOptions = {},
) {
    const {
        initialEntries = ["/"],
        initialIndex,
        auth = {
            status: "unauthenticated",
        },
        ...renderOptions
    } = options;

    initializeTestAuth(auth);

    function Wrapper({
        children,
    }: {
        readonly children: ReactNode;
    }) {
        return (
            <MemoryRouter
                initialEntries={initialEntries}
                {...(
                    initialIndex === undefined
                        ? {}
                        : { initialIndex }
                )}
            >
                <AuthProvider>
                    {children}
                </AuthProvider>
            </MemoryRouter>
        );
    }

    const user = userEvent.setup();

    const result = render(
        ui,
        {
            ...renderOptions,
            wrapper: Wrapper,
        },
    );

    return {
        ...result,
        user,
    };
}