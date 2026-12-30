import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { usePendingHobbyRequests }
    from "../../../src/hooks/usePendingHobbyRequests";

describe("Per-target hobby request concurrency", () => {
    it("blocks synchronous duplicate acquisition before rerender", () => {
        const { result } = renderHook(
            () => usePendingHobbyRequests(),
        );

        act(() => {
            expect(result.current.begin(201)).toBe(true);
            expect(result.current.begin(201)).toBe(false);
        });

        expect(result.current.pendingIds).toEqual(new Set([201]));
    });

    it("allows independent requests while blocking both duplicate targets", () => {
        const { result } = renderHook(
            () => usePendingHobbyRequests(),
        );

        act(() => {
            expect(result.current.begin(201)).toBe(true);
            expect(result.current.begin(202)).toBe(true);
            expect(result.current.begin(201)).toBe(false);
            expect(result.current.begin(202)).toBe(false);
        });

        expect(result.current.pendingIds).toEqual(
            new Set([201, 202]),
        );
    });

    it("releases only the completed target and preserves another pending request", () => {
        const { result } = renderHook(
            () => usePendingHobbyRequests(),
        );

        act(() => {
            result.current.begin(201);
            result.current.begin(202);
        });

        const previousSnapshot = result.current.pendingIds;

        act(() => {
            result.current.finish(202);
        });

        expect(result.current.pendingIds).toEqual(new Set([201]));
        expect(previousSnapshot).toEqual(new Set([201, 202]));

        act(() => {
            expect(result.current.begin(201)).toBe(false);
        });
    });

    it("allows a completed or failed target to be retried independently", () => {
        const { result } = renderHook(
            () => usePendingHobbyRequests(),
        );

        act(() => {
            result.current.begin(201);
            result.current.begin(202);
            result.current.finish(201);

            expect(result.current.begin(201)).toBe(true);
            expect(result.current.begin(202)).toBe(false);
        });

        expect(result.current.pendingIds).toEqual(
            new Set([201, 202]),
        );
    });

    it("ignores unknown and already-released targets without affecting other targets", () => {
        const { result } = renderHook(
            () => usePendingHobbyRequests(),
        );

        act(() => {
            result.current.begin(201);
            result.current.begin(202);
            result.current.finish(999);
            result.current.finish(201);
            result.current.finish(201);
        });

        expect(result.current.pendingIds).toEqual(new Set([202]));

        act(() => {
            result.current.finish(202);
        });

        expect(result.current.pendingIds.size).toBe(0);
    });
});
