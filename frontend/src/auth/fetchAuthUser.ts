import authClient from "./authClient";

import type { AuthUser } from "./auth.types";
import type { MyPageResponse } from "../api/mypage";

export async function fetchAuthUser(
    accessToken: string
): Promise<AuthUser> {
    const response = await authClient.get<MyPageResponse>(
        "/mypage",
        {
            headers: {
                Authorization: `Bearer ${accessToken}`
            }
        }
    );

    const user = response.data?.data?.user;

    if (
        !user ||
        !Number.isSafeInteger(user.id) ||
        user.id < 1 ||
        user.id > 2147483647 ||
        typeof user.email !== "string" ||
        user.email.trim().length === 0 ||
        user.email.length > 254 ||
        typeof user.nickname !== "string" ||
        user.nickname.trim().length === 0 ||
        user.nickname.length > 30
    ) {
        throw new Error(
            "Invalid authenticated user response."
        );
    }

    return {
        id: user.id,
        email: user.email,
        nickname: user.nickname
    };
}
