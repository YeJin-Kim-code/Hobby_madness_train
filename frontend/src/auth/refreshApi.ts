import client from "../api/client";

import type {
    RefreshResponse
} from "./authApi.types";

export async function requestRefresh(): Promise<string> {
    const response = await client.post<RefreshResponse>(
        "/auth/refresh",
        {},
        {
            withCredentials: true
        }
    );

    const accessToken = response.data?.data?.accessToken;

    if (
        typeof accessToken !== "string" ||
        accessToken.length === 0 ||
        accessToken.length > 4096 ||
        /\s/.test(accessToken)
    ) {
        throw new Error("Invalid refresh response.");
    }

    return accessToken;
}
