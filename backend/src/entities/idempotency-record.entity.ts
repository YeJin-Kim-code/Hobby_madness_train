import {
    Entity,
    PrimaryGeneratedColumn,
    Unique,
    Index,
    ManyToOne,
    JoinColumn,
    Column,
} from "typeorm";

import { User } from "./user.entity";

import { IdempotencyStatus } from "./idempotency-status.enum";

@Entity("idempotency_records")
@Index("IDX_idempotency_expires_at", ["expiresAt"])
@Unique("UQ_idempotency_scope", [
    "userId",
    "apiScope",
    "idempotencyKey",
])
export class IdempotencyRecord {
    @PrimaryGeneratedColumn({
        type: "bigint",
    })
    id!: string;

    @Column({
        name: "user_id",
        type: "int",
        nullable: false,
    })
    userId!: number;

    @ManyToOne(() => User, {
        nullable: false,
        onDelete: "CASCADE",
        onUpdate: "NO ACTION",
    })
    @JoinColumn({
        name: "user_id",
        referencedColumnName: "id",
        foreignKeyConstraintName: "FK_idempotency_user",
    })
    user!: User;

    @Column({
        name: "api_scope",
        type: "varchar",
        length: 64,
        nullable: false,
    })
    apiScope!: string;

    @Column({
        name: "idempotency_key",
        type: "varchar",
        length: 36,
        nullable: false,
    })
    idempotencyKey!: string;

    @Column({
        name: "request_fingerprint",
        type: "char",
        length: 64,
        nullable: false,
    })
    requestFingerprint!: string;

    @Column({
        type: "enum",
        enum: IdempotencyStatus,
        default: IdempotencyStatus.PROCESSING,
        nullable: false,
    })
    status!: IdempotencyStatus;

    @Column({
        name: "response_status_code",
        type: "smallint",
        unsigned: true,
        nullable: true,
    })
    responseStatusCode!: number | null;

    @Column({
        name: "response_body",
        type: "json",
        nullable: true,
        select: false,
    })
    responseBody!: unknown;

    @Column({
        name: "owner_token",
        type: "char",
        length: 36,
        nullable: true,
        select: false,
    })
    ownerToken!: string | null;

    @Column({
        name: "lease_expires_at",
        type: "datetime",
        precision: 3,
        nullable: true,
    })
    leaseExpiresAt!: Date | null;

    @Column({
        name: "created_at",
        type: "datetime",
        precision: 3,
        nullable: false,
    })
    createdAt!: Date;

    @Column({
        name: "updated_at",
        type: "datetime",
        precision: 3,
        nullable: false,
    })
    updatedAt!: Date;

    @Column({
        name: "expires_at",
        type: "datetime",
        precision: 3,
        nullable: false,
    })
    expiresAt!: Date;
}
