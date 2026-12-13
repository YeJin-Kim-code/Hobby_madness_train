import {
    Entity,
    PrimaryColumn,
    Column,
    OneToOne,
    JoinColumn,
    Index,
} from "typeorm";

import { User } from "./user.entity";

import {
    AI_HOBBY_TYPES,
    type AiHobbyType,
} from "../config/ai-policy.config";

@Entity("ai_hobby_analysis_cache")
@Index(
    "IDX_ai_analysis_cache_expires_at",
    ["expiresAt"],
)
export class AiHobbyAnalysisCache {
    @PrimaryColumn({
        name: "user_id",
        type: "int",
    })
    userId!: number;

    @OneToOne(() => User, {
        nullable: false,
        onDelete: "CASCADE",
    })
    @JoinColumn({
        name: "user_id",
        referencedColumnName: "id",
        foreignKeyConstraintName:
            "FK_ai_analysis_cache_user",
    })
    user!: User;

    @Column({
        name: "analysis_type",
        type: "enum",
        enum: [...AI_HOBBY_TYPES],
    })
    type!: AiHobbyType;

    @Column({
        type: "text",
    })
    description!: string;

    @Column({
        name: "source_hash",
        type: "char",
        length: 64,
        select: false,
    })
    sourceHash!: string;

    @Column({
        name: "source_revision",
        type: "bigint",
        unsigned: true,
        select: false,
    })
    sourceRevision!: string;

    @Column({
        name: "cache_hash",
        type: "char",
        length: 64,
        select: false,
    })
    cacheHash!: string;

    @Column({
        type: "varchar",
        length: 100,
    })
    model!: string;

    @Column({
        name: "sampled_record_count",
        type: "int",
        unsigned: true,
    })
    sampledRecordCount!: number;

    @Column({
        name: "generated_at",
        type: "datetime",
        precision: 3,
    })
    generatedAt!: Date;

    @Column({
        name: "expires_at",
        type: "datetime",
        precision: 3,
    })
    expiresAt!: Date;
}