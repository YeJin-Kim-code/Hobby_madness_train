const LEGACY_AUTH_KEYS = [
    "token",
    "user"
] as const;

type CleanupStorage = Pick<Storage, "removeItem">;

export function removeLegacyAuthData(
    storage: CleanupStorage
): boolean {
    let succeeded = true;

    for (const key of LEGACY_AUTH_KEYS) {
        try {
            storage.removeItem(key);
        } catch {
            succeeded = false;
        }
    }

    return succeeded;
}

export function cleanupLegacyAuthData(): boolean {
    try {
        return removeLegacyAuthData(
            window.localStorage
        );
    } catch {
        return false;
    }
}
