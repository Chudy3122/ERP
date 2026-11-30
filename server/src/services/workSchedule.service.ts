import type { EntityManager } from 'typeorm';
import { User } from '../models/User.model';
import { WorkScheduleChange } from '../models/WorkScheduleChange.model';
import { employmentFractionForHours, resolveWorkingHours, roundLeaveDays, warsawDateKey } from '../utils/workSchedule';

export async function applyWorkScheduleChange(
  manager: EntityManager, user: User,
  data: { workingHoursPerDay?: number; employmentFraction?: string | null },
  now = new Date(),
): Promise<boolean> {
  const previous = Number(user.working_hours_per_day) || 8;
  const next = resolveWorkingHours(data.workingHoursPerDay, data.employmentFraction, previous);
  const changed = next !== previous;
  if (changed) {
    const repository = manager.getRepository(WorkScheduleChange);
    const effective_from = warsawDateKey(now);
    const existing = await repository.findOne({ where: { user_id: user.id, effective_from } });
    await repository.upsert({ user_id: user.id, effective_from,
      previous_hours: existing?.previous_hours ?? previous, hours_per_day: next,
      employment_fraction: data.employmentFraction || employmentFractionForHours(next),
    }, ['user_id', 'effective_from']);
    // Zmieniamy jednostkę dni, ale nie zwiększamy ani nie zmniejszamy puli godzin.
    for (const field of ['annual_leave_days', 'carried_over_days', 'used_leave_days'] as const) {
      user[field] = roundLeaveDays(Number(user[field] || 0) * previous / next);
    }
  }
  user.working_hours_per_day = next;
  if (data.employmentFraction !== undefined || changed) {
    user.employment_fraction = data.employmentFraction || employmentFractionForHours(next);
  }
  return changed;
}
