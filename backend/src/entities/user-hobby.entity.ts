import {
  Entity,
  Unique,
  Check,
  PrimaryGeneratedColumn,
  ManyToOne,
  JoinColumn,
  Column,
  CreateDateColumn,
} from 'typeorm';
import { User } from './user.entity';
import { Hobby } from './hobby.entity';

@Entity('user_hobbies')
@Unique('UQ_user_hobbies_user_hobby', ['user', 'hobby'])
@Check('CHK_user_hobbies_is_pinned', '`is_pinned` IN (0, 1)')
export class UserHobby {
  @PrimaryGeneratedColumn()
  id!: number;

  @ManyToOne(() => User, { nullable: false, onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user!: User;

  @ManyToOne(() => Hobby, { nullable: false, onDelete: 'CASCADE' })
  @JoinColumn({ name: 'hobby_id' })
  hobby!: Hobby;

  @Column({ name: 'is_pinned', default: true })
  isPinned!: boolean;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;
}