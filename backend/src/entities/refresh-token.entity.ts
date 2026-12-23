import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  ManyToOne,
  JoinColumn,
  CreateDateColumn,
  Index,
} from "typeorm";

import { User } from "./user.entity";

@Entity("refresh_tokens")
@Index("UQ_refresh_tokens_token_hash", ["tokenHash"], {
  unique: true,
})
@Index("IDX_refresh_tokens_session_id", ["sessionId"])
@Index("IDX_refresh_tokens_user_id", ["user"])
@Index("IDX_refresh_tokens_expires_at", ["expiresAt"])
export class RefreshToken {
  @PrimaryGeneratedColumn({
    type: "bigint",
  })
  id!: string;

  @ManyToOne(() => User, {
    nullable: false,
    onDelete: "CASCADE",
  })
  @JoinColumn({
    name: "user_id",
  })
  user!: User;

  @Column({
    name: "session_id",
    type: "char",
    length: 36,
    nullable: false,
  })
  sessionId!: string;

  @Column({
    name: "token_hash",
    type: "char",
    length: 64,
    nullable: false,
    select: false,
  })
  tokenHash!: string;

  @Column({
    name: "expires_at",
    type: "datetime",
    precision: 3,
    nullable: false,
  })
  expiresAt!: Date;

  @CreateDateColumn({
    name: "created_at",
    type: "datetime",
    precision: 3,
    default: () => "CURRENT_TIMESTAMP(3)",
  })
  createdAt!: Date;

  @Column({
    name: "used_at",
    type: "datetime",
    precision: 3,
    nullable: true,
  })
  usedAt!: Date | null;

  @Column({
    name: "revoked_at",
    type: "datetime",
    precision: 3,
    nullable: true,
  })
  revokedAt!: Date | null;
}
