import type {
    Hobby,
} from "../../src/api/hobby";

import type {
    HobbyRecord,
    CreateRecordRequest,
} from "../../src/api/recordApi";

import type {
    Stamp,
    StampSummary,
} from "../../src/api/stamp";

import type {
    Post,
    CreatePostRequest,
} from "../../src/api/post";

import type {
    Comment,
} from "../../src/api/comment";

import type {
    HobbyAnalysisResponse,
} from "../../src/api/aiTypes";

import type {
    DashboardData,
} from "../../src/api/dashboard";

import type {
    MyPageResponse,
    MyPageData,
} from "../../src/api/mypage";

import type {
    AuthErrorResponse,
} from "../../src/auth/authApi.types";

import {
    createUser,
    FIXTURE_TIMESTAMP,
} from "./user";

export const TEST_API_BASE_URL =
    "http://localhost:5173/api";

export const TEST_REQUEST_ID =
    "12345678-1234-4123-8123-123456789abc";

export function apiUrl(path: string): string {
    if (
        !path.startsWith("/") ||
        path.startsWith("//")
    ) {
        throw new Error(
            "API fixture paths must start with a single slash.",
        );
    }

    return `${TEST_API_BASE_URL}${path}`;
}

export interface ApiResponse<T> {
    message: string;
    data: T;
}

export function createApiResponse<T>(
    data: T,
    message = "Request successful",
): ApiResponse<T> {
    return {
        message,
        data,
    };
}

export function createHobby(
    overrides: Partial<Hobby> = {},
): Hobby {
    return {
        id: 201,
        name: "Reading",
        description: "Reading books",
        isPinned: true,
        ...overrides,
    };
}

export function createRecord(
    overrides: Partial<HobbyRecord> = {},
): HobbyRecord {
    const hobby = createHobby();

    return {
        id: 301,
        title: "Reading record",
        content: "Completed a reading activity.",
        activityDate: "2026-12-01",
        goalAchieved: false,
        hobby: {
            id: hobby.id,
            name: hobby.name,
        },
        createdAt: FIXTURE_TIMESTAMP,
        updatedAt: FIXTURE_TIMESTAMP,
        ...overrides,
    };
}

export function createRecordRequest(
    record = createRecord(),
): CreateRecordRequest {
    return {
        hobbyId: record.hobby.id,
        title: record.title,
        content: record.content,
        activityDate: record.activityDate,
        goalAchieved: record.goalAchieved,
    };
}

export function createStamp(
    overrides: Partial<Stamp> = {},
): Stamp {
    const record = createRecord();

    return {
        id: 401,
        stampType: "RECORD_CREATED",
        createdAt: FIXTURE_TIMESTAMP,
        hobby: { ...record.hobby },
        record: {
            id: record.id,
            title: record.title,
        },
        ...overrides,
    };
}

export function createStampSummary(): StampSummary {
    return {
        [createHobby().name]: 1,
    };
}

export function createPost(
    overrides: Partial<Post> = {},
): Post {
    const hobby = createHobby();

    return {
        id: 501,
        title: "Hobby activity post",
        content: "Sharing a reading activity.",
        aiSummary: null,
        createdAt: FIXTURE_TIMESTAMP,
        updatedAt: FIXTURE_TIMESTAMP,
        user: createUser(),
        hobby: {
            id: hobby.id,
            name: hobby.name,
        },
        commentCount: 1,
        ...overrides,
    };
}

export function createPostRequest(
    post = createPost(),
): CreatePostRequest {
    return {
        hobbyId: post.hobby.id,
        title: post.title,
        content: post.content,
    };
}

export function createComment(
    overrides: Partial<Comment> = {},
): Comment {
    return {
        id: 601,
        content: "Great hobby activity!",
        createdAt: FIXTURE_TIMESTAMP,
        updatedAt: FIXTURE_TIMESTAMP,
        user: createUser(),
        ...overrides,
    };
}

export function createHobbyAnalysisResponse():
    HobbyAnalysisResponse {
    return {
        message: "Hobby analysis successful",
        data: {
            type: "Explorer",
            description: "Enjoys exploring hobbies.",
            sampledRecordCount: 1,
            stats: {
                totalRecords: 1,
                mostActiveHobby: createHobby().name,
                thisMonthCount: 1,
            },
        },
    };
}

export function createPostSummaryResponse(
    summary = "Completed a reading activity.",
): ApiResponse<{ summary: string }> {
    return createApiResponse(
        { summary },
        "Post summary successful",
    );
}

export function createDashboardData():
    DashboardData {
    const record = createRecord();
    const stamp = createStamp();

    return {
        stats: {
            hobbyCount: 1,
            recordCount: 1,
            stampCount: 1,
        },
        recentRecords: [
            {
                id: record.id,
                title: record.title,
                content: record.content,
                createdAt: record.createdAt,
                hobby: { ...record.hobby },
            },
        ],
        recentStamps: [
            {
                id: stamp.id,
                createdAt: stamp.createdAt,
            },
        ],
    };
}

export function createEmptyDashboardData():
    DashboardData {
    return {
        stats: {
            hobbyCount: 0,
            recordCount: 0,
            stampCount: 0,
        },
        recentRecords: [],
        recentStamps: [],
    };
}

export function createMyPageData(): MyPageData {
    return {
        user: {
            ...createUser(),
            createdAt: FIXTURE_TIMESTAMP,
        },
        stats: {
            hobbyCount: 1,
            recordCount: 1,
            stampCount: 1,
            postCount: 1,
            commentCount: 1,
        },
    };
}

export function createMyPageResponse():
    MyPageResponse {
    return createApiResponse(
        createMyPageData(),
        "MyPage retrieval successful",
    );
}

export function createErrorResponse(
    code: string,
    message: string,
    requestId = TEST_REQUEST_ID,
): AuthErrorResponse {
    return {
        success: false,
        code,
        message,
        requestId,
    };
}