import type {
    RequestHandler,
} from "msw";

/**
 * Shared default API handlers.
 *
 * Feature-specific responses are registered explicitly
 * by individual tests or shared fixture helpers.
 */
export const handlers: RequestHandler[] = [];