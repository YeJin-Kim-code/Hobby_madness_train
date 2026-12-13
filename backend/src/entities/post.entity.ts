import {
    Entity,
    PrimaryGeneratedColumn,
    Column,
    ManyToOne,
    JoinColumn,
    CreateDateColumn,
    UpdateDateColumn,
} from "typeorm"

import {User} from "./user.entity";
import {Hobby} from "./hobby.entity"

@Entity("posts")
export class Post {
    @PrimaryGeneratedColumn()
    id!: number;

    @ManyToOne(() => User, {nullable: false, onDelete: "CASCADE"})
    @JoinColumn({ name : "user_id"})
    user!: User;

    @ManyToOne(() => Hobby, {nullable: false, onDelete: "CASCADE"})
    @JoinColumn({ name: "hobby_id" })
    hobby!: Hobby;  

    @Column()
    title!: string;

    @Column({ type: "text" })
    content!: string;

    @Column({
    name: "ai_summary",
    type: "text",
    nullable: true,
    })
    aiSummary!: string | null;

    @Column({
        name: "ai_summary_source_hash",
        type: "char",
        length: 64,
        nullable: true,
        select: false,
    })
    aiSummarySourceHash!: string | null;

    @Column({
        name: "ai_summary_cache_hash",
        type: "char",
        length: 64,
        nullable: true,
        select: false,
    })
    aiSummaryCacheHash!: string | null;

    @Column({
        name: "ai_summary_model",
        type: "varchar",
        length: 100,
        nullable: true,
        select: false,
    })
    aiSummaryModel!: string | null;

    @Column({
        name: "ai_summary_generated_at",
        type: "datetime",
        precision: 3,
        nullable: true,
        select: false,
    })
    aiSummaryGeneratedAt!: Date | null;

    @Column({
        name: "ai_summary_expires_at",
        type: "datetime",
        precision: 3,
        nullable: true,
        select: false,
    })
    aiSummaryExpiresAt!: Date | null;

    @CreateDateColumn({ name: "created_at" })
    createdAt!: Date;

    @UpdateDateColumn({ name: "updated_at" })
    updatedAt!: Date;
}
