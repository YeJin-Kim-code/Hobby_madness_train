import {
  Entity,
  Check,
  PrimaryGeneratedColumn,
  Column,
  ManyToOne,
  JoinColumn,
  CreateDateColumn,
  UpdateDateColumn,
} from "typeorm";

import { User } from "./user.entity";
import { Hobby } from "./hobby.entity";

@Entity("hobby_records")
@Check("CHK_hobby_records_goal_achieved", "`goal_achieved` IN (0, 1)")
export class HobbyRecord {
  @PrimaryGeneratedColumn()
  id!: number;

  @ManyToOne(() => User, { nullable: false, onDelete: "RESTRICT" })
  @JoinColumn({ name: "user_id" })
  user!: User;

  @ManyToOne(() => Hobby, { nullable: false, onDelete: "RESTRICT" })
  @JoinColumn({ name: "hobby_id" })
  hobby!: Hobby;

  @Column()
  title!: string;

  @Column({ type: "text" })
  content!: string;

  @Column({ name: "activity_date", type: "date" })
  activityDate!: string;

  @Column({ name: "goal_achieved", default: false })
  goalAchieved!: boolean;

  @CreateDateColumn({ name: "created_at" })
  createdAt!: Date;

  @UpdateDateColumn({ name: "updated_at" })
  updatedAt!: Date;
}
