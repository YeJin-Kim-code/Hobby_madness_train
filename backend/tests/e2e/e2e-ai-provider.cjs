"use strict";

const path = require("node:path");

function installE2eAiProvider() {
    if (
        process.env.NODE_ENV !== "test" ||
        process.env.DB_DATABASE !== "hobbystamp_test" ||
        !["localhost", "127.0.0.1", "::1"].includes(
            process.env.DB_HOST,
        )
    ) {
        throw new Error(
            "Unsafe environment for E2E AI provider",
        );
    }

    if (process.env.AI_ENABLED !== "false") {
        throw new Error(
            "AI must remain disabled until mock installation",
        );
    }

    const providerPath = path.resolve(
        __dirname,
        "../../dist/services/groq.provider.js",
    );

    const { GroqProvider } =
        require(providerPath);

    if (
        typeof GroqProvider !== "function" ||
        typeof GroqProvider.prototype.generate !== "function"
    ) {
        throw new Error(
            "Compiled Groq provider contract mismatch",
        );
    }

    let summaryCalls = 0;
    let analysisCalls = 0;

    const consumedFaults = new Set();

    const { AiProviderError } = require(
        path.resolve(
            __dirname,
            "../../dist/services/ai-provider.error.js",
        ),
    );

    const mockGenerate = async function (request) {
        if (!request || request.signal?.aborted) {
            throw new Error(
                "Invalid E2E AI request",
            );
        }

        if (
            request.operation === "POST_SUMMARY" &&
            request.responseFormat === "text"
        ) {
            summaryCalls += 1;

            return {
                content:
                    "취미 활동을 완료했습니다. " +
                    `검증 번호 ${summaryCalls}.`,
                finishReason: "stop",
            };
        }

        if (
            request.operation === "HOBBY_ANALYSIS" &&
            request.responseFormat === "json"
        ) {
            analysisCalls += 1;

            // Only test records containing explicit synthetic
            // markers can trigger these one-time failures.

            const markers = String(
                request.userPrompt,
            ).matchAll(
                /ST850_(TIMEOUT|PROVIDER|FORMAT)_[a-f0-9]{8}/g,
            );

            for (const match of markers) {
                const marker = match[0];
                const failure = match[1];

                if (consumedFaults.has(marker)) {
                    continue;
                }

                consumedFaults.add(marker);

                switch (failure) {
                    case "TIMEOUT":
                        throw new AiProviderError(
                            "AI_TIMEOUT",
                        );

                    case "PROVIDER":
                        throw new AiProviderError(
                            "AI_PROVIDER_ERROR",
                        );

                    case "FORMAT":
                        return {
                            content: JSON.stringify({
                                type: "INVALID_E2E_TYPE",
                                description:
                                    "Invalid synthetic response",
                            }),
                            finishReason: "stop",
                        };
                }
            }

            return {
                content: JSON.stringify({
                    type: "Explorer",
                    description:
                        "새로운 취미를 탐색하는 성향입니다. " +
                        `검증 번호 ${analysisCalls}.`,
                }),
                finishReason: "stop",
            };
        }

        // Never fall back to the real Groq implementation.
        throw new Error(
            "Unsupported E2E AI provider operation",
        );
    };

    GroqProvider.prototype.generate = mockGenerate;

    if (
        GroqProvider.prototype.generate !== mockGenerate
    ) {
        throw new Error(
            "E2E AI provider installation failed",
        );
    }

    // Synthetic credentials only.
    // AI is enabled only after the real provider
    // implementation has been replaced in this process.

    process.env.GROQ_API_KEY =
        "synthetic-e2e-key-not-valid-for-groq";

    process.env.GROQ_MODEL =
        "hobbystamp-e2e-mock";

    process.env.AI_ENABLED = "true";

    const { loadAiConfig } = require(
        path.resolve(
            __dirname,
            "../../dist/config/ai.config.js",
        ),
    );

    const config = loadAiConfig(process.env);

    if (
        !config.available ||
        config.config.model !== "hobbystamp-e2e-mock"
    ) {
        process.env.AI_ENABLED = "false";

        throw new Error(
            "E2E mock AI configuration rejected",
        );
    }

    console.log(
        "PASS: E2E-only deterministic AI provider installed",
    );

    console.log(
        "PASS: Real Groq generate path replaced",
    );
}

module.exports = {
    installE2eAiProvider,
};