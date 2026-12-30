import "@testing-library/jest-dom/vitest";

import {
    cleanup,
} from "@testing-library/react";

import {
    afterAll,
    afterEach,
    beforeAll,
    vi,
} from "vitest";

import {
    mockServer,
} from "./mocks/server";

beforeAll(() => {
    mockServer.listen({
        onUnhandledFrame: "error",
    });
});

afterAll(() => {
    mockServer.close();
});

afterEach(() => {
    try {
        cleanup();

        if (typeof window !== "undefined") {
            window.localStorage.clear();
            window.sessionStorage.clear();
        }
    } finally {
        try {
            mockServer.resetHandlers();
        } finally {
            vi.useRealTimers();
        }
    }
});