import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn } from 'typeorm';
import type { BossCalendarEntryType } from './BossCalendar.model';

export type BossCalendarHistoryAction = 'created' | 'updated' | 'deleted' | 'completed' | 'reopened';

export interface BossCalendarSnapshot {
  date: string;
  end_date: string | null;
  start_time: string;
  end_time: string;
  title: string;
  description: string | null;
  type: BossCalendarEntryType;
  location: string | null;
  participant_ids: string[];
  completed: boolean;
  completed_at: string | null;
}

@Entity('boss_calendar_history')
export class BossCalendarHistory {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  // Bez relacji kasujacej: historia musi przetrwac usuniecie wpisu lub konta.
  @Column({ type: 'uuid' })
  entry_id: string;

  @Column({ type: 'uuid' })
  actor_id: string;

  @Column({ type: 'varchar', length: 255 })
  actor_name: string;

  @Column({ type: 'varchar', length: 20 })
  action: BossCalendarHistoryAction;

  @Column({ type: 'jsonb', nullable: true })
  before: BossCalendarSnapshot | null;

  @Column({ type: 'jsonb', nullable: true })
  after: BossCalendarSnapshot | null;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;
}
