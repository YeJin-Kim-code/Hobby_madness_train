import {
    useCallback,
    useEffect,
    useRef,
    useState,
} from "react";

import {
    getAuthGeneration,
} from "../auth/authGeneration";

import {
    MutationSubmission,
} from "../utils/mutationSubmission";

import type {
    MutationPayload,
} from "../utils/mutationSubmission";

export function useIdempotentMutation() {
    const submissionRef =
        useRef<MutationSubmission | null>(null);

    if (submissionRef.current === null) {
        submissionRef.current =
            new MutationSubmission(getAuthGeneration);
    }

    const mounted = useRef(true);

    const [isSubmitting, setIsSubmitting] =
        useState(false);

    const [hasPendingOperation, setHasPendingOperation] =
        useState(false);

    useEffect(() => {
        mounted.current = true;

        return () => {
            mounted.current = false;
        };
    }, []);

    const submit = useCallback(
        async <T,>(
            scope: string,
            payload: MutationPayload,
            request: (
                key: string,
                snapshot: MutationPayload,
            ) => Promise<T>,
        ): Promise<T> => {
            const submission = submissionRef.current!;

            try {
                const pending = submission.submit(
                    scope,
                    payload,
                    request,
                );

                if (mounted.current) {
                    setIsSubmitting(
                        submission.isSubmitting(),
                    );
                }

                return await pending;
            } finally {
                if (mounted.current) {
                    setIsSubmitting(
                        submission.isSubmitting(),
                    );

                    setHasPendingOperation(
                        submission.hasPendingOperation(),
                    );
                }
            }
        },
        [],
    );

    const discardPending = useCallback(() => {
        const submission = submissionRef.current!;

        const discarded = submission.discardPending();

        if (mounted.current) {
            setHasPendingOperation(
                submission.hasPendingOperation(),
            );
        }

        return discarded;
    }, []);

    return {
        submit,
        isSubmitting,
        hasPendingOperation,
        discardPending,
    };
}
