import client from "../api/client";

import type {
    LogoutResponse
} from "./authApi.types";

export async function requestLogout(): Promise<void> {
    const response = await client.post<LogoutResponse>(
        "/auth/logout",
        {},
        {
            withCredentials: true
        }
    );

    if (
        response.status !== 200 ||
        typeof response.data?.message !== "string" ||
        response.data.message.trim().length === 0
    ) {
        throw new Error("Invalid logout response.");
    }
}
