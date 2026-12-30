export interface HobbyAnalysisStats {
    totalRecords: number;
    mostActiveHobby: string;
    thisMonthCount: number;
}

export const AI_HOBBY_TYPES = Object.freeze([
  "Deep Digger",
  "Explorer",
  "Connector",
  "Achiever",
  "Healing",
] as const);

export type AiHobbyType =
  (typeof AI_HOBBY_TYPES)[number];

export interface HobbyAnalysisData {
    type: AiHobbyType;
    description: string;
    sampledRecordCount: number;
    stats: HobbyAnalysisStats;
}

export interface HobbyAnalysisResponse {
    message: string;
    data: HobbyAnalysisData;
}
