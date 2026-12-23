import { useCallback, useRef, useState } from "react";

export function usePendingHobbyRequests() {
    const pendingRef = useRef(new Set<number>());

    const [pendingIds, setPendingIds] =
        useState<ReadonlySet<number>>(
            () => new Set<number>(),
        );

    const begin = useCallback((hobbyId: number): boolean => {
        if (pendingRef.current.has(hobbyId)) {
            return false;
        }

        pendingRef.current.add(hobbyId);

        setPendingIds(new Set(pendingRef.current));

        return true;
    }, []);

    const finish = useCallback((hobbyId: number): void => {
        if (!pendingRef.current.delete(hobbyId)) {
            return;
        }

        setPendingIds(new Set(pendingRef.current));
    }, []);

    return {
        pendingIds,
        begin,
        finish,
    };
}
