import {
    Entity,
    PrimaryColumn,
    Column,
    CreateDateColumn,
    UpdateDateColumn,
} from "typeorm";

@Entity("ai_global_daily_usage")
export class AiGlobalDailyUsage {
    @PrimaryColumn({
        name: "usage_date",
        type: "date",
    })
    usageDate!: string;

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