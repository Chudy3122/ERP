import { Column, CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn, Unique } from 'typeorm';
import { User } from './User.model';

@Entity('work_schedule_changes')
@Unique('UQ_work_schedule_changes_user_date', ['user_id', 'effective_from'])
export class WorkScheduleChange {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column('uuid')
  user_id: string;

  @Column('date')
  effective_from: string;

  @Column('double precision')
  previous_hours: number;

  @Column('double precision')
  hours_per_day: number;

  @Column({ type: 'varchar', length: 10, nullable: true })
  employment_fraction: string | null;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user: User;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;
}
