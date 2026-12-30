import {
    Entity,
    PrimaryColumn,
    Column,
    OneToOne,
    JoinColumn,
    UpdateDateColumn,
} from "typeorm";

import { User } from "./user.entity";

@Entity("ai_hobby_data_revisions")
export class AiHobbyDataRevision {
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
            "FK_ai_hobby_data_revision_user",
    })
    user!: User;

    @Column({
        type: "bigint",
        unsigned: true,
        default: "0",
    })
    revision!: string;

    @UpdateDateColumn({
        name: "updated_at",
        type: "datetime",
        precision: 3,
        default: () => "CURRENT_TIMESTAMP(3)",
        onUpdate: "CURRENT_TIMESTAMP(3)",
    })
    updatedAt!: Date;
}