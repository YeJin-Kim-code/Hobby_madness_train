import { Router } from "express";
import { AppDataSource } from "../config/data-source";

const router = Router();

let pendingProbe: Promise<boolean> | undefined;

function probeDatabase(): Promise<boolean> {
    if (!AppDataSource.isInitialized) {
        return Promise.resolve(false);
    }

    if (pendingProbe) {
        return pendingProbe;
    }

    pendingProbe = Promise.resolve()
        .then(() => AppDataSource.query("SELECT 1"))
        .then(() => true, () => false)
        .finally(() => {
            pendingProbe = undefined;
        });

    return pendingProbe;
}

async function checkReadiness(): Promise<boolean> {
    let timer: ReturnType<typeof setTimeout> | undefined;

    try {
        return await Promise.race([
            probeDatabase(),
            new Promise<boolean>(resolve => {
                timer = setTimeout(
                    () => resolve(false),
                    2000,
                );
            }),
        ]);
    } finally {
        if (timer !== undefined) {
            clearTimeout(timer);
        }
    }
}

router.get("/health", (_req, res): void => {
    res.setHeader("Cache-Control", "no-store");

    res.status(200).json({
        status: "ok",
    });
});

router.get("/ready", async (_req, res): Promise<void> => {
    res.setHeader("Cache-Control", "no-store");

    const ready = await checkReadiness();

    res.status(ready ? 200 : 503).json({
        status: ready ? "ready" : "not_ready",
    });
});

export default router;
