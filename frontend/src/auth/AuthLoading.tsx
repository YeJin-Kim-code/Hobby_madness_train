export function AuthLoading() {
    return (
        <main
            className="flex min-h-screen items-center justify-center px-6"
            aria-busy="true"
        >
            <div
                className="flex flex-col items-center gap-4 text-center"
                role="status"
                aria-live="polite"
            >
                <div
                    className="h-9 w-9 rounded-full border-4 border-gray-200 border-t-gray-700 motion-safe:animate-spin"
                    aria-hidden="true"
                />

                <p className="text-base font-medium">
                    인증 상태를 확인하고 있습니다.
                </p>

                <p className="text-sm text-gray-500">
                    잠시만 기다려 주세요.
                </p>
            </div>
        </main>
    );
}
