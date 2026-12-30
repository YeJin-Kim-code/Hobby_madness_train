import {
    Entity,
    PrimaryColumn,
    Column,
    Index,
} from "typeorm";

@Entity("ai_request_locks")
@Index(
    "IDX_ai_request_locks_expires_at",
    ["expiresAt"],
)
export class AiRequestLock {
    @PrimaryColumn({
        name: "lock_key",
        type: "varchar",
        length: 128,
    })
    lockKey!: string;

    @Column({
        name: "owner_token",
        type: "char",
        length: 36,
        select: false,
    })
    ownerToken!: string;

    @Column({
        name: "acquired_at",
        type: "datetime",
        precision: 3,
    })
    acquiredAt!: Date;

    @Column({
        name: "expires_at",
        type: "datetime",
        precision: 3,
    })
    expiresAt!: Date;
}