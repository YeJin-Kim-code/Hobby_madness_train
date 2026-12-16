import { isIP } from "node:net";
import type { Request } from "express";

export function normalizeClientIp(
    value: unknown,
): string | null {
    if (typeof value !== "string") {
        return null;
    }

    const ip = value.trim().toLowerCase();

    if (ip.includes("%")) {
        return null;
    }

    if (ip.startsWith("::ffff:")) {
        const mapped = ip.slice(7);

        if (isIP(mapped) === 4) {
            return mapped;
        }
    }

    if (isIP(ip) === 4) {
        return ip;
    }

    if (isIP(ip) === 6) {
        const canonical = new URL(
            "http://[" + ip + "]",
        ).hostname.slice(1, -1);

        const mapped = canonical.match(
            /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/,
        );

        if (mapped) {
            const highPart = mapped[1];
            const lowPart = mapped[2];

            if (
                highPart === undefined ||
                lowPart === undefined
            ) {
                return null;
            }

            const high = parseInt(highPart, 16);
            const low = parseInt(lowPart, 16);

            return [
                high >> 8,
                high & 255,
                low >> 8,
                low & 255,
            ].join(".");
        }

        return canonical;
    }

    return null;
}

export function getClientIp(
    req: Request,
): string | null {
    return normalizeClientIp(req.ip);
}
