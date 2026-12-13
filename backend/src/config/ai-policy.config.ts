export const AI_INPUT_LIMITS = Object.freeze({
    postTitleMaxChars: 200,
    postContentMaxChars: 5000,

    hobbyRecordMaxCount: 50,
    hobbyRecordTitleMaxChars: 200,
    hobbyRecordContentMaxChars: 500,
    hobbyNameMaxChars: 50,

    totalUserInputMaxChars: 20000,
} as const);

export const AI_OUTPUT_LIMITS = Object.freeze({
    summaryMaxChars: 500,
    summaryMaxLines: 3,

    analysisDescriptionMaxChars: 500,
} as const);

export const AI_HOBBY_TYPES = Object.freeze([
    "Deep Digger",
    "Explorer",
    "Connector",
    "Achiever",
    "Healing",
] as const);

export type AiHobbyType =
    (typeof AI_HOBBY_TYPES)[number];

export const AI_POLICY_VERSIONS = Object.freeze({
    input: 1,
    summaryPrompt: 1,
    analysisPrompt: 1,
    summaryValidation: 1,
    analysisValidation: 1,
} as const);