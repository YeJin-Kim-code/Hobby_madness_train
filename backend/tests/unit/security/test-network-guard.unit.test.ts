import { describe, expect, it } from "vitest";

import {
    assertSafeTestFetch
} from "../../setup/test-network-guard.setup";

describe("Test external HTTP guard", () => {
    it.each([
        "https://api.groq.com/openai/v1/chat/completions",
        "https://example.com",
        "http://169.254.169.254",
        "http://192.168.1.1",
        "http://localhost.example.com",
        "http://localhost",
        "file:///tmp/test",
        "not-a-url",
        "http://user:password@127.0.0.1"
    ])("rejects unsafe URL %s", url => {
        expect(
            () => assertSafeTestFetch(url)
        ).toThrow("TEST_EXTERNAL_HTTP_BLOCKED");
    });

    it.each([
        "http://127.0.0.1:3000/health",
        "http://[::1]:3000/health"
    ])("allows loopback URL %s", url => {
        expect(
            () => assertSafeTestFetch(url)
        ).not.toThrow();
    });

    it("validates URL objects", () => {
        expect(() => assertSafeTestFetch(
            new URL("https://api.groq.com")
        )).toThrow("TEST_EXTERNAL_HTTP_BLOCKED");
    });

    it("validates Request objects", () => {
        expect(() => assertSafeTestFetch(
            new Request("https://api.groq.com")
        )).toThrow("TEST_EXTERNAL_HTTP_BLOCKED");
    });

    it("blocks external fetch", async () => {
        await expect(
            fetch("https://api.groq.com")
        ).rejects.toThrow("TEST_EXTERNAL_HTTP_BLOCKED");
    });
});
