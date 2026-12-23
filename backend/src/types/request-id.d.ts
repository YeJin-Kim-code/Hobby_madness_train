import type { Logger } from "pino";
export {};

declare global {
    namespace Express {
        interface Request {
            requestId?: string;
            logger?: Logger;
        }
    }
}
