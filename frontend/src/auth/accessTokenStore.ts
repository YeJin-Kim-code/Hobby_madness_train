let accessToken: string | null = null;

export function getAccessToken(): string | null {
    return accessToken;
}

export function setAccessToken(token: string): void {
    if (
        typeof token !== "string" ||
        token.length === 0 ||
        token.length > 4096 ||
        /\s/.test(token)
    ) {
        throw new Error("Invalid access token.");
    }

    accessToken = token;
}

export function clearAccessToken(): void {
    accessToken = null;
}
