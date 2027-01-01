import "reflect-metadata";
import { MigrationExecutor } from "typeorm";
import type { QueryRunner } from "typeorm";
import path from "node:path";
import { DataSource } from "typeorm";
import { resolveDatabaseTls } from "./database-tls";
import { SafeTypeOrmLogger } from "../utils/typeorm-logger";

class MigrationGuardError extends Error {
    constructor(message: string) {
        super(message);
        this.name = "MigrationGuardError";
    }
}

function ensure(condition: unknown, message: string): asserts condition {
    if (!condition) {
        throw new MigrationGuardError(message);
    }
}

function required(name: string): string {
    const value = process.env[name];

    ensure(value && value.trim(), `Missing required configuration: ${name}`);

    return value;
}

function createDeploymentDataSource(): DataSource {
    const mode = required("NODE_ENV");
    const host = required("DB_HOST");
    const port = Number(required("DB_PORT"));
    const username = required("DB_USERNAME");
    const password = required("DB_PASSWORD");
    const database = required("DB_DATABASE");

    ensure(port === 3306, "Unexpected database port");

    ensure(
        /^[A-Za-z0-9_.-]+$/.test(username),
        "Invalid database username format",
    );

    required("DB_SSL_CA_PATH");

    if (mode === "production") {
        const expectedHost = required(
            "DEPLOY_MIGRATION_EXPECTED_DB_HOST",
        );

        ensure(
            host === expectedHost &&
            /^[A-Za-z0-9.-]+\.ap-northeast-2\.rds\.amazonaws\.com$/.test(host),
            "Unexpected production database host",
        );

        ensure(
            database === "hobbystamp",
            "Unexpected production database name",
        );
    } else if (mode === "test") {
        ensure(
            host === "127.0.0.1" &&
            database === "hobbystamp_test" &&
            username === "hobbystamp_test_user" &&
            password === required("TEST_DB_PASSWORD"),
            "Dedicated test database required",
        );
    } else {
        throw new MigrationGuardError(
            "Unsupported deployment migration environment",
        );
    }

    const ssl = resolveDatabaseTls(host);

    ensure(ssl.rejectUnauthorized === true, "TLS verification required");

    if (mode === "production") {
        ensure(
            ssl.verifyIdentity === true,
            "Production TLS identity verification required",
        );
    }

    return new DataSource({
        type: "mysql",
        host,
        port,
        username,
        password,
        database,
        ssl,

        synchronize: false,
        migrationsRun: false,
        dropSchema: false,

        logger: new SafeTypeOrmLogger(),
        logging: false,

        entities: [
            path.join(__dirname, "../entities/*.entity.js"),
        ],

        migrations: [
            path.join(__dirname, "../migrations/*.js"),
        ],

        migrationsTableName: "migrations",
        migrationsTransactionMode: "none",
    });
}

const LOCK_TIMEOUT_SECONDS = 10;

// Enable execution only after the remaining recovery and lock tests.
const MIGRATION_EXECUTION_ENABLED: boolean = false;

type MigrationHistoryItem = {
    name: string;
    timestamp: number;
};

async function inspectHistory(
    source: DataSource,
    runner: QueryRunner,
): Promise<{
    expected: MigrationHistoryItem[];
    appliedCount: number;
}> {
    const expected = source.migrations
        .map(migration => {
            const name =
                migration.name ?? migration.constructor.name;

            const match = name.match(/(\d{13})$/);

            ensure(match, "Invalid migration timestamp");

            return {
                name,
                timestamp: Number(match[1]),
            };
        })
        .sort((a, b) => a.timestamp - b.timestamp);

    ensure(expected.length > 0, "No compiled migrations found");

    ensure(
        new Set(expected.map(item => item.timestamp)).size
            === expected.length,
        "Duplicate migration timestamp",
    );

    ensure(
        new Set(expected.map(item => item.name)).size
            === expected.length,
        "Duplicate migration name",
    );

    const identity = await runner.query(
        "SELECT DATABASE() AS db_name, " +
        "CURRENT_USER() AS db_account",
    );

    ensure(
        identity[0]?.db_name === source.options.database,
        "Database identity mismatch",
    );

    ensure(
        String(identity[0]?.db_account)
            .startsWith(required("DB_USERNAME") + "@"),
        "Database account mismatch",
    );

    const tls = await runner.query(
        "SHOW SESSION STATUS LIKE 'Ssl_cipher'",
    );

    ensure(tls[0]?.Value, "Active TLS required");

    const existence = await runner.query(
        "SELECT COUNT(*) AS n " +
        "FROM information_schema.tables " +
        "WHERE table_schema = DATABASE() " +
        "AND table_name = 'migrations' " +
        "AND table_type = 'BASE TABLE'",
    );

    ensure(
        Number(existence[0]?.n) === 1,
        "Migration history table missing; no automatic creation",
    );

    const applied = await runner.query(
        "SELECT timestamp, name FROM migrations ORDER BY id ASC",
    ) as Array<{
        timestamp: string | number;
        name: string;
    }>;

    ensure(
        applied.length <= expected.length,
        "Unknown database migration history",
    );

    for (const [index, actual] of applied.entries()) {
        const planned = expected[index];

        ensure(
            planned !== undefined &&
            actual.name === planned.name &&
            Number(actual.timestamp) === planned.timestamp,
            "Migration history mismatch",
        );
    }

    return {
        expected,
        appliedCount: applied.length,
    };
}

function printHistory(
    history: Awaited<ReturnType<typeof inspectHistory>>,
): void {
    console.log("Database identity: PASS");
    console.log("TLS verification: PASS");
    console.log("Migration history: PASS");
    console.log(`Expected migrations: ${history.expected.length}`);
    console.log(`Applied migrations: ${history.appliedCount}`);
    console.log(
        `Pending migrations: ${
            history.expected.length - history.appliedCount
        }`,
    );

    history.expected.forEach((item, index) => {
        const state =
            index < history.appliedCount ? "APPLIED" : "PENDING";

        console.log(`${state}: ${item.name}`);
    });
}

async function showStatus(): Promise<void> {
    const source = createDeploymentDataSource();

    try {
        await source.initialize();

        const runner = source.createQueryRunner();

        try {
            await runner.connect();
            await runner.query("START TRANSACTION READ ONLY");

            try {
                const history = await inspectHistory(source, runner);

                await runner.query("COMMIT");

                printHistory(history);
            } catch (error) {
                await runner.query("ROLLBACK").catch(() => undefined);
                throw error;
            }
        } finally {
            await runner.release();
        }
    } finally {
        if (source.isInitialized) {
            await source.destroy();
        }
    }
}

function getLockName(): string {
    const database = required("DB_DATABASE");

    ensure(
        database === "hobbystamp" ||
        database === "hobbystamp_test",
        "Unexpected migration lock database",
    );

    const name = "hobbystamp:backend:migrations:" + database;

    ensure(
        Buffer.byteLength(name, "utf8") <= 64,
        "Invalid migration lock name length",
    );

    return name;
}

type ConnectionHandle = {
    destroy(): void;
};

type LockState = {
    session: string;
    owner: string | null;
};

function parseSessionId(value: unknown): string {
    ensure(
        value !== null &&
        value !== undefined &&
        /^[1-9]\d*$/.test(String(value)),
        "Invalid database session identity",
    );

    return String(value);
}

async function readLockState(
    runner: QueryRunner,
    lockName: string,
): Promise<LockState> {
    const rows = await runner.query(
        "SELECT CONNECTION_ID() AS session_id, " +
        "IS_USED_LOCK(?) AS lock_owner",
        [lockName],
    );

    const row = rows[0];

    ensure(row, "Database lock state unavailable");

    return {
        session: parseSessionId(row.session_id),
        owner: row.lock_owner === null
            ? null
            : parseSessionId(row.lock_owner),
    };
}

async function verifyLockOwnership(
    runner: QueryRunner,
    lockName: string,
    session: string,
): Promise<void> {
    const state = await readLockState(runner, lockName);

    ensure(
        state.session === session,
        "Migration database session changed",
    );

    ensure(
        state.owner === session,
        "Migration lock ownership lost",
    );
}

function classifyMigrationFailure(
    error: unknown,
    fallback: string,
): MigrationGuardError {
    if (error instanceof MigrationGuardError) {
        return error;
    }

    const detail = error as {
        code?: unknown;
        driverError?: { code?: unknown };
    } | null | undefined;

    const code = detail?.driverError?.code ?? detail?.code;

    const connectionErrors = new Set([
        "PROTOCOL_CONNECTION_LOST",
        "PROTOCOL_ENQUEUE_AFTER_FATAL_ERROR",
        "PROTOCOL_ENQUEUE_AFTER_QUIT",
        "ECONNRESET",
        "ECONNREFUSED",
        "EPIPE",
        "ETIMEDOUT",
        "ER_SERVER_SHUTDOWN",
        "ER_CONNECTION_KILLED",
    ]);

    if (
        typeof code === "string" &&
        connectionErrors.has(code)
    ) {
        return new MigrationGuardError(
            "Migration database connection lost; no automatic retry",
        );
    }

    return new MigrationGuardError(fallback);
}

export async function withDatabaseMigrationLock(
    source: DataSource,
    lockName: string,
    operation: (
        runner: QueryRunner,
        verify: () => Promise<void>,
    ) => Promise<void>,
): Promise<void> {
    let runner: QueryRunner | undefined;
    let physical: ConnectionHandle | undefined;
    let session: string | undefined;

    let acquired = false;
    let suspectConnection = false;
    let operationStarted = false;

    let failure: MigrationGuardError | undefined;
    let phase = "Database initialization failed";

    function recordCleanupFailure(message: string): void {
        console.error(message);

        if (!failure) {
            failure = new MigrationGuardError(message);
        }
    }

    function discardPhysicalConnection(): void {
        if (!physical) return;

        try {
            physical.destroy();

            console.log("Suspect database connection discarded");
        } catch {
            recordCleanupFailure(
                "Physical connection discard failed",
            );
        }

        physical = undefined;
    }

    try {
        await source.initialize();

        phase = "Database session connection failed";

        runner = source.createQueryRunner();

        const connection = await runner.connect();

        ensure(
            connection &&
            typeof connection.destroy === "function",
            "Unsupported database connection handle",
        );

        physical = connection as ConnectionHandle;

        phase = "Initial database session inspection failed";

        const initial = await readLockState(runner, lockName);

        session = initial.session;

        ensure(
            initial.owner !== session,
            "Migration lock already held by current session",
        );

        phase = "Migration lock acquisition failed";

        // A lost response may leave the lock state uncertain.
        suspectConnection = true;

        const result = await runner.query(
            "SELECT GET_LOCK(?, ?) AS acquired",
            [lockName, LOCK_TIMEOUT_SECONDS],
        );

        const value = result[0]?.acquired;

        if (value === 0 || value === "0") {
            suspectConnection = false;

            throw new MigrationGuardError(
                "Migration lock acquisition timed out",
            );
        }

        if (value === null) {
            throw new MigrationGuardError(
                "Migration lock acquisition returned NULL",
            );
        }

        ensure(
            value === 1 || value === "1",
            "Unexpected migration lock acquisition result",
        );

        acquired = true;

        const lockedRunner = runner;
        const lockedSession = session;

        const verify = async (): Promise<void> => {
            await verifyLockOwnership(
                lockedRunner,
                lockName,
                lockedSession,
            );
        };

        phase = "Migration lock verification failed";

        await verify();

        console.log("Database migration lock: ACQUIRED");

        phase = "Migration execution failed";

        operationStarted = true;

        await operation(lockedRunner, verify);
        await verify();

    } catch (error) {
        failure = classifyMigrationFailure(error, phase);

    } finally {
        if (acquired && runner && session !== undefined) {
            try {
                await verifyLockOwnership(
                    runner,
                    lockName,
                    session,
                );

                const released = await runner.query(
                    "SELECT RELEASE_LOCK(?) AS released",
                    [lockName],
                );

                ensure(
                    released[0]?.released === 1 ||
                    released[0]?.released === "1",
                    "Migration lock release rejected",
                );

                const final = await readLockState(
                    runner,
                    lockName,
                );

                ensure(
                    final.session === session,
                    "Migration session changed during release",
                );

                ensure(
                    final.owner !== session,
                    "Migration lock is still held",
                );

                suspectConnection = false;

                console.log("Database migration lock: RELEASED");

            } catch {
                suspectConnection = true;

                recordCleanupFailure(
                    "Migration lock release verification failed",
                );
            }
        }

        if (suspectConnection) {
            discardPhysicalConnection();
        }

        if (runner) {
            try {
                await runner.release();
            } catch {
                recordCleanupFailure(
                    "Migration query runner release failed",
                );

                discardPhysicalConnection();
            }
        }

        if (source.isInitialized) {
            try {
                await source.destroy();

                console.log("Migration database connection: CLOSED");
            } catch {
                recordCleanupFailure(
                    "Migration data source cleanup failed",
                );

                discardPhysicalConnection();
            }
        }
    }

    if (failure) {
        if (operationStarted) {
            console.error(
                "Migration state may require inspection before retry",
            );
        }

        throw failure;
    }
}

async function runUnderDatabaseLock(): Promise<void> {
    const source = createDeploymentDataSource();
    const lockName = getLockName();

    await withDatabaseMigrationLock(
        source,
        lockName,
        async (runner, verify) => {
            const before = await inspectHistory(source, runner);

            const pending =
                before.expected.length - before.appliedCount;

            await verify();

            if (pending === 0) {
                console.log("Pending migrations: 0");
            } else {
                const executor =
                    new MigrationExecutor(source, runner);

                executor.transaction = "none";

                const executed =
                    await executor.executePendingMigrations();

                ensure(
                    executed.length === pending,
                    "Unexpected executed migration count",
                );
            }

            await verify();

            const after = await inspectHistory(source, runner);

            ensure(
                after.appliedCount === after.expected.length,
                "Migration history incomplete after execution",
            );

            printHistory(after);
        },
    );
}

async function main(): Promise<void> {
    const command = process.argv[2];

    if (command === "--help" && process.argv.length === 3) {
        console.log("Usage: deployment-migration-runner <status|run>");
        console.log("status: inspect existing migration history");
        console.log("run: locked execution; currently disabled");
        return;
    }

    ensure(
        process.argv.length === 3,
        "Invalid migration command",
    );

    if (command === "run") {
        if (!MIGRATION_EXECUTION_ENABLED) {
            console.error("Migration execution disabled pending validation");
            process.exitCode = 2;
            return;
        }

        await runUnderDatabaseLock();
        return;
    }

    ensure(command === "status", "Invalid migration command");

    await showStatus();
}

if (require.main === module) {
void main().catch((error: unknown) => {
    if (error instanceof MigrationGuardError) {
        console.error(error.message);
    } else {
        console.error("Deployment migration command failed");
    }

    process.exitCode = 1;
});

}
