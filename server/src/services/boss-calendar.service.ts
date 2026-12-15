import { EntityManager, In, Repository } from 'typeorm';
import { AppDataSource } from '../config/database';
import { BossCalendar, BossCalendarEntryType } from '../models/BossCalendar.model';
import { User } from '../models/User.model';
import { BossCalendarHistory, BossCalendarHistoryAction, BossCalendarSnapshot } from '../models/BossCalendarHistory.model';
import notificationService from './notification.service';

// The boss — always a participant of boss-calendar meetings (the module is about him)
const BOSS_EMAIL = 'marcin.rokoszewski@itcomplete.pl';

interface CreateEntryDto {
  date: string;
  end_date?: string | null;
  start_time: string;
  end_time: string;
  title: string;
  description?: string;
  type?: BossCalendarEntryType;
  location?: string;
  participant_ids?: string[];
  created_by: string;
}

interface UpdateEntryDto {
  date?: string;
  end_date?: string | null;
  start_time?: string;
  end_time?: string;
  title?: string;
  description?: string;
  type?: BossCalendarEntryType;
  location?: string;
  participant_ids?: string[];
  updated_by: string;
}

const EDITABLE_FIELDS = [
  'date', 'end_date', 'start_time', 'end_time', 'title', 'description', 'type', 'location',
] as const;

function snapshot(entry: BossCalendar): BossCalendarSnapshot {
  return {
    date: entry.date,
    end_date: entry.end_date && entry.end_date !== entry.date ? entry.end_date : null,
    start_time: entry.start_time.slice(0, 5),
    end_time: entry.end_time.slice(0, 5),
    title: entry.title,
    description: entry.description || null,
    type: entry.type,
    location: entry.location || null,
    participant_ids: [...new Set(entry.participant_ids || [])].sort(),
    completed: !!entry.completed,
    completed_at: entry.completed_at?.toISOString() || null,
  };
}

export class BossCalendarService {
  private repo: Repository<BossCalendar>;

  constructor() {
    this.repo = AppDataSource.getRepository(BossCalendar);
  }

  async getByDateRange(from: string, to: string): Promise<BossCalendar[]> {
    // Overlap: entry starts on/before the range end AND ends (end_date or date)
    // on/after the range start — so multi-day entries show on every covered day.
    return this.repo
      .createQueryBuilder('e')
      .leftJoinAndSelect('e.creator', 'creator')
      .where('e.date <= :to', { to })
      .andWhere('COALESCE(e.end_date, e.date) >= :from', { from })
      .orderBy('e.date', 'ASC')
      .addOrderBy('e.start_time', 'ASC')
      .getMany();
  }

  async getById(id: string): Promise<BossCalendar | null> {
    return this.repo.findOne({ where: { id }, relations: ['creator'] });
  }

  /** The boss is always kept in a meeting's participant list. */
  private async withBoss(manager: EntityManager, ids: string[]): Promise<string[]> {
    const boss = await manager.getRepository(User).findOne({
      where: { email: BOSS_EMAIL },
      select: ['id'],
    });
    return Array.from(new Set([...ids, ...(boss ? [boss.id] : [])]));
  }

  private async recordHistory(
    manager: EntityManager,
    entryId: string,
    actorId: string,
    action: BossCalendarHistoryAction,
    before: BossCalendarSnapshot | null,
    after: BossCalendarSnapshot | null,
  ): Promise<void> {
    const actor = await manager.getRepository(User).findOne({
      where: { id: actorId }, select: ['id', 'first_name', 'last_name'],
    });
    const repo = manager.getRepository(BossCalendarHistory);
    await repo.save(repo.create({
      entry_id: entryId,
      actor_id: actorId,
      actor_name: actor ? `${actor.last_name} ${actor.first_name}`.trim() : 'Usunięty użytkownik',
      action, before, after,
    }));
  }

  async getHistory(page: number, pageSize: number, search: string) {
    const query = AppDataSource.getRepository(BossCalendarHistory).createQueryBuilder('history');
    if (search) {
      const term = `%${search.replace(/[\\%_]/g, '\\$&')}%`;
      query.where(`(history.actor_name ILIKE :term OR history.before ->> 'title' ILIKE :term OR history.after ->> 'title' ILIKE :term)`, { term });
    }
    const total = await query.getCount();
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const currentPage = Math.min(page, totalPages);
    const items = await query
      .orderBy('history.created_at', 'DESC')
      .addOrderBy('history.id', 'DESC')
      .skip((currentPage - 1) * pageSize)
      .take(pageSize)
      .getMany();
    return { items, total, page: currentPage, pageSize, totalPages };
  }

  async create(dto: CreateEntryDto): Promise<BossCalendar> {
    // The creator is NOT auto-added — they can create a meeting for others they
    // don't attend. The boss, however, is always included.
    return AppDataSource.transaction(async manager => {
      const repo = manager.getRepository(BossCalendar);
      const participant_ids = await this.withBoss(manager, dto.participant_ids || []);
      const entry = repo.create({
        date: dto.date, end_date: dto.end_date, start_time: dto.start_time, end_time: dto.end_time,
        title: dto.title, description: dto.description, type: dto.type, location: dto.location,
        created_by: dto.created_by, participant_ids,
      });
      const saved = await repo.save(entry);
      await this.recordHistory(manager, saved.id, dto.created_by, 'created', null, snapshot(saved));
      return saved;
    });
  }

  async update(id: string, dto: UpdateEntryDto): Promise<{ entry: BossCalendar; changed: boolean } | null> {
    return AppDataSource.transaction(async manager => {
      const repo = manager.getRepository(BossCalendar);
      const entry = await repo.findOne({ where: { id }, lock: { mode: 'pessimistic_write' } });
      if (!entry) return null;
      const before = snapshot(entry);
      for (const field of EDITABLE_FIELDS) {
        if (dto[field] !== undefined) Object.assign(entry, { [field]: dto[field] });
      }
      if (dto.participant_ids !== undefined) {
        entry.participant_ids = await this.withBoss(manager, dto.participant_ids);
      }
      if (JSON.stringify(before) === JSON.stringify(snapshot(entry))) return { entry, changed: false };
      entry.updated_by = dto.updated_by;
      const saved = await repo.save(entry);
      await this.recordHistory(manager, id, dto.updated_by, 'updated', before, snapshot(saved));
      return { entry: saved, changed: true };
    });
  }

  async setCompleted(id: string, completed: boolean, actorId: string): Promise<BossCalendar | null> {
    return AppDataSource.transaction(async manager => {
      const repo = manager.getRepository(BossCalendar);
      const entry = await repo.findOne({ where: { id }, lock: { mode: 'pessimistic_write' } });
      if (!entry) return null;
      if (entry.completed === completed) return entry;
      const before = snapshot(entry);
      entry.completed = completed;
      entry.completed_at = completed ? new Date() : null;
      entry.updated_by = actorId;
      const saved = await repo.save(entry);
      await this.recordHistory(manager, id, actorId, completed ? 'completed' : 'reopened', before, snapshot(saved));
      return saved;
    });
  }

  async delete(id: string, actorId: string): Promise<boolean> {
    return AppDataSource.transaction(async manager => {
      const repo = manager.getRepository(BossCalendar);
      const entry = await repo.findOne({ where: { id }, lock: { mode: 'pessimistic_write' } });
      if (!entry) return false;
      await this.recordHistory(manager, id, actorId, 'deleted', snapshot(entry), null);
      await repo.delete(id);
      return true;
    });
  }

  /**
   * Notify meeting participants on create ('new') or change ('update').
   * The person performing the action is never notified about their own action.
   */
  async notifyParticipants(entry: BossCalendar, actorId: string, kind: 'new' | 'update'): Promise<void> {
    const ids = (Array.isArray(entry.participant_ids) ? entry.participant_ids : []).filter(
      (id) => id && id !== actorId,
    );
    if (ids.length === 0) return;

    const userRepo = AppDataSource.getRepository(User);
    const recipients = await userRepo.find({ where: { id: In(ids), is_active: true } });
    if (recipients.length === 0) return;

    const actor = await userRepo.findOne({ where: { id: actorId } });
    const actorName = actor ? `${actor.first_name} ${actor.last_name}` : 'Ktoś';
    const dateLabel =
      entry.end_date && entry.end_date !== entry.date ? `${entry.date} – ${entry.end_date}` : entry.date;
    const timeLabel = `${entry.start_time}–${entry.end_time}`;

    for (const r of recipients) {
      await notificationService.notifyBossCalendarParticipant(
        r.id,
        kind,
        entry.title,
        dateLabel,
        timeLabel,
        entry.id,
        actorName,
        actorId,
      );
    }
  }
}
