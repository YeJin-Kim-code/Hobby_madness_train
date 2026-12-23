const DEFAULT_RETURN_PATH = "/dashboard";
const MAX_RETURN_LENGTH = 2048;

const ALLOWED_STATIC_PATHS = new Set([
    "/dashboard",
    "/hobbies",
    "/records",
    "/stamps",
    "/posts",
    "/posts/write",
    "/ai",
    "/mypage"
]);

function isRecord(
    value: unknown
): value is Record<string, unknown> {
    return (
        typeof value === "object" &&
        value !== null &&
        !Array.isArray(value)
    );
}

function isAllowedPath(pathname: string): boolean {
    if (ALLOWED_STATIC_PATHS.has(pathname)) {
        return true;
    }

    const match =
        /^\/posts\/([1-9][0-9]*)\/(?:edit|comments)$/
            .exec(pathname);

    if (!match) {
        return false;
    }

    const postId = Number(match[1]);

    return (
        Number.isSafeInteger(postId) &&
        postId > 0 &&
        postId <= 2147483647
    );
}

export function getReturnLocation(
    state: unknown
): string {
    if (!isRecord(state) || !isRecord(state.from)) {
        return DEFAULT_RETURN_PATH;
    }

    const { pathname, search, hash } = state.from;

    if (
        typeof pathname !== "string" ||
        typeof search !== "string" ||
        typeof hash !== "string"
    ) {
        return DEFAULT_RETURN_PATH;
    }

    if (!isAllowedPath(pathname)) {
        return DEFAULT_RETURN_PATH;
    }

    if (
        (search !== "" && !search.startsWith("?")) ||
        (hash !== "" && !hash.startsWith("#")) ||
        search.includes("#") ||
        // eslint-disable-next-line no-control-regex -- Intentionally reject control characters in return locations.
        /[\\\u0000-\u001f\u007f]/.test(search + hash)
    ) {
        return DEFAULT_RETURN_PATH;
    }

    const destination = pathname + search + hash;

    if (destination.length > MAX_RETURN_LENGTH) {
        return DEFAULT_RETURN_PATH;
    }

    return destination;
}
