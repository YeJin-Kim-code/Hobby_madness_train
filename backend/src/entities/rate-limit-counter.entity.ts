import {
    Entity,
    PrimaryGeneratedColumn,
    Column,
    Unique,
    Index,
} from "typeorm";

import type {
    RateLimitScope,
} from "../config/rate-limit.config";

@Entity("rate_limit_counters")
@Index("IDX_rate_limit_expires_at", ["expiresAt"])
@Unique(
    "UQ_rate_limit_scope_subject_window",
    ["scope", "subjectHash", "windowStart"],
)
export class RateLimitCounter {
    @PrimaryGeneratedColumn({
        type: "bigint",
        unsigned: true,
    })
    id!: string;

    @Column({
        type: "varchar",
        length: 32,
    })
    scope!: RateLimitScope;

    @Column({
        name: "subject_hash",
        type: "char",
        length: 64,
    })
    subjectHash!: string;

    @Column({
        name: "window_start",
        type: "bigint",
        unsigned: true,
    })
    windowStart!: string;

    @Column({
        name: "request_count",
        type: "int",
        unsigned: true,
        default: 0,
    })
    requestCount!: number;

    @Column({
        name: "expires_at",
        type: "datetime",
        precision: 3,
    })
    expiresAt!: Date;
}
