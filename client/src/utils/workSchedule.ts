export type WorkScheduleChange = {
  effective_from: string;
  previous_hours: number;
  hours_per_day: number;
};

export function getScheduledHours(changes: WorkScheduleChange[], date: string, fallback: number): number {
  const ordered = [...changes].sort((a, b) => a.effective_from.localeCompare(b.effective_from));
  let hours = Number(ordered[0]?.previous_hours ?? fallback);
  for (const change of ordered) {
    if (change.effective_from > date) break;
    hours = Number(change.hours_per_day);
  }
  return hours;
}

export function formatLeaveWorkdays(days: number | undefined, hoursPerDay: number): string {
  if (days == null) return '—';
  const dayMinutes = Math.round(hoursPerDay * 60);
  const minutes = Math.round(days * dayMinutes);
  const wholeDays = Math.floor(minutes / dayMinutes);
  const remainder = minutes % dayMinutes;
  if (!remainder) return String(wholeDays);
  return [wholeDays ? `${wholeDays} ${wholeDays === 1 ? 'dzień' : 'dni'}` : '',
    Math.floor(remainder / 60) ? `${Math.floor(remainder / 60)}h` : '', remainder % 60 ? `${remainder % 60}min` : '']
    .filter(Boolean).join(' ');
}
