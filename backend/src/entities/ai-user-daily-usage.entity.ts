import {
    Entity,
    PrimaryColumn,
    Column,
    ManyToOne,
    JoinColumn,
    Index,
    CreateDateColumn,
    UpdateDateColumn,
} from "typeorm";

import { User } from "./user.entity";

import type {
    AiOperation,
} from "../services/ai-provider.types";

@Entity("ai_user_daily_usage")
@Index(
    "IDX_ai_user_daily_usage_date",
    ["usageDate"],
)
export class AiUserDailyUsage {
    @PrimaryColumn({
        name: "user_id",
        type: "int",
    })
    userId!: number;

    @ManyToOne(() => User, {
        nullable: false,
        onDelete: "CASCADE",
    })
    @JoinColumn({
        name: "user_id",
        referencedColumnName: "id",
        foreignKeyConstraintName:
            "FK_ai_user_daily_usage_user",
    })
    user!: User;

    @PrimaryColumn({
        name: "usage_date",
        type: "date",
    })
    usageDate!: string;

    @PrimaryColumn({
        type: "enum",
        enum: [
            "POST_SUMMARY",
            "HOBBY_ANALYSIS",
        ],
    })
    operation!: AiOperation;

    @Column({
        name: "request_count",
        type: "int",
        unsigned: true,
        default: 0,
    })
    requestCount!: number;

    @CreateDateColumn({
        name: "created_at",
        type: "datetime",
        precision: 3,
        default: () => "CURRENT_TIMESTAMP(3)",
    })
    createdAt!: Date;

    @UpdateDateColumn({
        name: "updated_at",
        type: "datetime",
        precision: 3,
        default: () => "CURRENT_TIMESTAMP(3)",
        onUpdate: "CURRENT_TIMESTAMP(3)",
    })
    updatedAt!: Date;
}