import { compareUsersByLastName, formatUserName } from '../utils/userSorting';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import MainLayout from '../components/layout/MainLayout';
import ConfirmDialog from '../components/common/ConfirmDialog';
import BossCalendarHistory from '../components/calendar/BossCalendarHistory';
import { useAuth } from '../contexts/AuthContext';
import * as api from '../api/boss-calendar.api';
import * as calendarApi from '../api/calendar.api';
import * as userApi from '../api/user.api';
import type { AdminUser } from '../types/admin.types';
import { BossCalendarEntry, CreateEntryPayload, EntryType } from '../types/boss-calendar.types';
import { findMeetingConflict, getConflictDate } from '../utils/calendarConflicts';
import { getPolishHoliday } from '../utils/polishHolidays';
import {
  AlignLeft,
  BarChart3,
  CalendarDays,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock3,
  Edit3,
  Flag,
  Home,
  History,
  Loader2,
  MapPin,
  Plane,
  Plus,
  Stethoscope,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { toast } from 'react-toastify';

const HOUR_START = 7;
const HOUR_END = 20;
const TOTAL_MINUTES = (HOUR_END - HOUR_START) * 60;
const SLOT_PX = 60;

const DAYS_PL = ['Pon', 'Wt', 'Śr', 'Czw', 'Pt', 'Sob', 'Nd'];
const MONTHS_PL = [
  'stycznia',
  'lutego',
  'marca',
  'kwietnia',
  'maja',
  'czerwca',
  'lipca',
  'sierpnia',
  'września',
  'października',
  'listopada',
  'grudnia',
];

const TYPE_CONFIG: Record<EntryType, { label: string; bg: string; border: string; text: string; dot: string }> = {
  meeting: {
    label: 'Spotkanie',
    bg: 'bg-[#F7941D]/10 dark:bg-[#F7941D]/15',
    border: 'border-[#F7941D]',
    text: 'text-[#b76612] dark:text-orange-200',
    dot: 'bg-[#F7941D]',
  },
  available: {
    label: 'Dostępny',
    bg: 'bg-emerald-50 dark:bg-emerald-900/20',
    border: 'border-emerald-400',
    text: 'text-emerald-800 dark:text-emerald-200',
    dot: 'bg-emerald-400',
  },
  blocked: {
    label: 'Niedostępny',
    bg: 'bg-gray-100 dark:bg-gray-700/60',
    border: 'border-gray-400',
    text: 'text-gray-700 dark:text-gray-200',
    dot: 'bg-gray-400',
  },
};

function toMinutes(time: string): number {
  const [h, m] = time.split(':').map(Number);
  return h * 60 + m;
}

type CalendarTimeSlot = Pick<BossCalendarEntry, 'date' | 'start_time' | 'end_time'>;

function isSameTimeSlot(first: CalendarTimeSlot, second: CalendarTimeSlot): boolean {
  return first.date === second.date
    && toMinutes(first.start_time) === toMinutes(second.start_time)
    && toMinutes(first.end_time) === toMinutes(second.end_time);
}

function formatTimeSlot(slot: CalendarTimeSlot): string {
  const date = parseLocalDate(slot.date).toLocaleDateString('pl-PL', {
    day: '2-digit', month: '2-digit', year: 'numeric',
  });
  return `${date}, ${slot.start_time.slice(0, 5)}–${slot.end_time.slice(0, 5)}`;
}

function formatDate(d: Date): string {
  // Use LOCAL date parts — toISOString() converts to UTC and shifts the day
  // (e.g. local midnight in CEST becomes the previous day at 22:00 UTC).
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function getMondayOf(date: Date): Date {
  const d = new Date(date);
  const day = d.getDay();
  const diff = day === 0 ? -6 : 1 - day;
  d.setDate(d.getDate() + diff);
  d.setHours(0, 0, 0, 0);
  return d;
}

function addDays(date: Date, n: number): Date {
  const d = new Date(date);
  d.setDate(d.getDate() + n);
  return d;
}

function parseLocalDate(date: string): Date {
  const [year, month, day] = date.split('-').map(Number);
  return new Date(year, month - 1, day);
}

function formatShortDate(date: string): string {
  return parseLocalDate(date).toLocaleDateString('pl-PL', {
    day: '2-digit',
    month: '2-digit',
  });
}

function getRangeDays(startDate: string, endDate?: string | null): number {
  const start = parseLocalDate(startDate);
  const end = parseLocalDate(endDate || startDate);
  const diff = end.getTime() - start.getTime();
  return Math.max(1, Math.round(diff / 86400000) + 1);
}

function getEntryDurationMinutes(entry: BossCalendarEntry): number {
  return Math.max(0, toMinutes(entry.end_time) - toMinutes(entry.start_time));
}

function formatDuration(minutes: number): string {
  if (minutes <= 0) return '0 min';

  const hours = Math.floor(minutes / 60);
  const restMinutes = minutes % 60;

  if (hours === 0) return `${restMinutes} min`;
  if (restMinutes === 0) return `${hours}h`;
  return `${hours}h ${String(restMinutes).padStart(2, '0')}min`;
}

const CAN_EDIT_ROLES = ['szef', 'sekretariat', 'admin', 'kierownik', 'kadry'];
// Person pre-selected by default on new meetings (the boss)
const DEFAULT_PARTICIPANT_EMAIL = 'marcin.rokoszewski@itcomplete.pl';
// Marking a meeting as finished is limited to the boss, secretariat and admins
const CAN_COMPLETE_ROLES = ['szef', 'sekretariat', 'admin'];

type BossLeaveStatus = 'pending' | 'approved';

type BossLeaveMarker = {
  id: string;
  start: string;
  end: string;
  status: BossLeaveStatus;
  title: string;
  leaveType: string | null;
};

const BOSS_LEAVE_LABELS: Record<string, { label: string; icon: React.ReactNode; color: string }> = {
  vacation: {
    label: 'Urlop wypoczynkowy',
    icon: <Plane className="h-3.5 w-3.5" />,
    color: 'border-blue-300 bg-blue-50 text-blue-700 dark:border-blue-800/70 dark:bg-blue-900/20 dark:text-blue-200',
  },
  personal: {
    label: 'Urlop na żądanie',
    icon: <CalendarDays className="h-3.5 w-3.5" />,
    color: 'border-blue-300 bg-blue-50 text-blue-700 dark:border-blue-800/70 dark:bg-blue-900/20 dark:text-blue-200',
  },
  sick_leave: {
    label: 'L4',
    icon: <Stethoscope className="h-3.5 w-3.5" />,
    color: 'border-red-300 bg-red-50 text-red-700 dark:border-red-800/70 dark:bg-red-900/20 dark:text-red-200',
  },
  remote_work: {
    label: 'Praca zdalna',
    icon: <Home className="h-3.5 w-3.5" />,
    color: 'border-purple-300 bg-purple-50 text-purple-700 dark:border-purple-800/70 dark:bg-purple-900/20 dark:text-purple-200',
  },
  default: {
    label: 'Nieobecność',
    icon: <CalendarDays className="h-3.5 w-3.5" />,
    color: 'border-orange-300 bg-orange-50 text-orange-700 dark:border-orange-800/70 dark:bg-orange-900/20 dark:text-orange-200',
  },
};

function normalizeBossLeaveStatus(status?: string | null): BossLeaveStatus | null {
  if (status === 'pending' || status === 'approved') return status;
  return null;
}

function normalizeBossLeaveType(value?: string | null): string | null {
  if (!value) return null;
  if (Object.prototype.hasOwnProperty.call(BOSS_LEAVE_LABELS, value)) return value;

  const text = value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

  if (text.includes('praca zdalna')) return 'remote_work';
  if (text.includes('na zadanie')) return 'personal';
  if (text.includes('wypoczynkowy')) return 'vacation';
  if (text.includes('l4') || text.includes('lekarskie')) return 'sick_leave';
  return null;
}

function getBossLeaveConfig(marker: BossLeaveMarker) {
  return BOSS_LEAVE_LABELS[marker.leaveType || ''] || BOSS_LEAVE_LABELS.default;
}

function getBossLeaveStatusLabel(status: BossLeaveStatus) {
  return status === 'pending' ? 'oczekuje' : 'zatwierdzone';
}

function getBossLeaveStatusClass(status: BossLeaveStatus) {
  return status === 'pending'
    ? 'text-amber-700 dark:text-amber-300'
    : 'text-emerald-700 dark:text-emerald-300';
}

function isDateInRange(date: string, start: string, end: string) {
  return date >= start && date <= end;
}

function isWeekendDate(date: string) {
  const day = parseLocalDate(date).getDay();
  return day === 0 || day === 6;
}

function getDatePart(value?: string | null) {
  return value?.match(/^\d{4}-\d{2}-\d{2}/)?.[0] || '';
}

const EMPTY_FORM: CreateEntryPayload = {
  date: formatDate(new Date()),
  start_time: '09:00',
  end_time: '10:00',
  title: '',
  description: '',
  participant_ids: [],
  type: 'meeting',
  location: '',
};

export default function BossCalendar() {
  const { user } = useAuth();
  const canViewHistory = user?.role === 'admin';
  const [view, setView] = useState<'calendar' | 'history'>('calendar');
  const canEdit = CAN_EDIT_ROLES.includes(user?.role || '') || !!user?.can_edit_boss_calendar;
  const canComplete = CAN_COMPLETE_ROLES.includes(user?.role || '');
  // Drag-and-drop rescheduling — boss and admins only
  const canDrag = ['szef', 'admin'].includes(user?.role || '');
  const dragRef = useRef<{ id: string; durationMin: number; grabOffsetPx: number } | null>(null);

  const [weekStart, setWeekStart] = useState<Date>(getMondayOf(new Date()));
  const [selectedDay, setSelectedDay] = useState<string>(formatDate(new Date()));
  const [entries, setEntries] = useState<BossCalendarEntry[]>([]);
  const [monthEntries, setMonthEntries] = useState<BossCalendarEntry[]>([]);
  const [bossLeaves, setBossLeaves] = useState<BossLeaveMarker[]>([]);
  const [loading, setLoading] = useState(false);

  const [modalOpen, setModalOpen] = useState(false);
  const [editingEntry, setEditingEntry] = useState<BossCalendarEntry | null>(null);
  const [selectedEntry, setSelectedEntry] = useState<BossCalendarEntry | null>(null);
  const [form, setForm] = useState<CreateEntryPayload>(EMPTY_FORM);
  const [multiDay, setMultiDay] = useState(false);
  const [saving, setSaving] = useState(false);
  const [deleteConfirm, setDeleteConfirm] = useState<string | null>(null);
  const [pendingReschedule, setPendingReschedule] = useState<{
    entry: BossCalendarEntry;
    next: CalendarTimeSlot;
  } | null>(null);
  const [rescheduling, setRescheduling] = useState(false);
  const rescheduleInFlight = useRef(false);

  // Directory for the participant picker; boss(es) are pre-selected on new meetings
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [participantSearch, setParticipantSearch] = useState('');
  useEffect(() => {
    userApi.getDirectory().then((u) => setUsers(u.filter((x) => x.is_active).sort(compareUsersByLastName))).catch(() => {});
  }, []);
  // Only this person is pre-selected on new meetings (other szef-role users aren't)
  const defaultParticipantIds = users.filter((u) => u.email === DEFAULT_PARTICIPANT_EMAIL).map((u) => u.id);
  const isSzef = (id: string) => users.find((u) => u.id === id)?.role === 'szef';
  const userName = (id: string) => {
    const u = users.find((x) => x.id === id);
    return u ? formatUserName(u) : id;
  };
  const bossUser = users.find((u) => u.email === DEFAULT_PARTICIPANT_EMAIL)
    || users.find((u) => `${u.first_name} ${u.last_name}`.toLowerCase() === 'marcin rokoszewski');

  const weekDays = Array.from({ length: 7 }, (_, i) => addDays(weekStart, i));
  const from = formatDate(weekDays[0]);
  const to = formatDate(weekDays[6]);

  useEffect(() => {
    if (selectedDay < from || selectedDay > to) {
      const today = formatDate(new Date());
      setSelectedDay(today >= from && today <= to ? today : from);
    }
  }, [from, selectedDay, to]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await api.getEntries(from, to);
      setEntries(data);
    } catch {
      toast.error('Nie udało się załadować kalendarza');
    } finally {
      setLoading(false);
    }
  }, [from, to]);

  useEffect(() => {
    load();
  }, [load]);

  const loadBossLeaves = useCallback(async () => {
    if (!bossUser?.id) {
      setBossLeaves([]);
      return;
    }

    try {
      const events = await calendarApi.getTeamCalendarEvents(from, to);
      const markers = events
        .filter((event) => event.type === 'leave' && event.userId === bossUser.id)
        .map((event) => {
          const status = normalizeBossLeaveStatus(event.status);
          const leaveType = normalizeBossLeaveType(
            event.details?.leaveType
            || event.details?.leave_type
            || event.details?.type
            || event.title
          );

          if (!status) return null;

          return {
            id: event.id,
            start: getDatePart(event.start),
            end: getDatePart(event.end) || getDatePart(event.start),
            status,
            title: event.title,
            leaveType,
          };
        })
        .filter((marker): marker is BossLeaveMarker => Boolean(marker?.start && marker.end));

      setBossLeaves(markers);
    } catch {
      setBossLeaves([]);
    }
  }, [bossUser?.id, from, to]);

  useEffect(() => {
    loadBossLeaves();
  }, [loadBossLeaves]);

  const monthKey = selectedDay.slice(0, 7); // YYYY-MM of the selected day

  const loadMonth = useCallback(async () => {
    const [y, m] = monthKey.split('-').map(Number);
    const first = `${monthKey}-01`;
    const lastDay = new Date(y, m, 0).getDate();
    const last = `${monthKey}-${String(lastDay).padStart(2, '0')}`;
    try {
      const data = await api.getEntries(first, last);
      setMonthEntries(data);
    } catch {
      // stats are non-critical — ignore load errors
    }
  }, [monthKey]);

  useEffect(() => {
    loadMonth();
  }, [loadMonth]);

  const applyCompleted = (id: string, completed: boolean, completedAt: string | null) => {
    const patch = (e: BossCalendarEntry) => (e.id === id ? { ...e, completed, completed_at: completedAt } : e);
    setEntries((prev) => prev.map(patch));
    setMonthEntries((prev) => prev.map(patch));
    setSelectedEntry((prev) => (prev && prev.id === id ? { ...prev, completed, completed_at: completedAt } : prev));
  };

  const toggleEntryCompleted = async (entryId: string, completed: boolean) => {
    try {
      const updated = await api.setCompleted(entryId, completed);
      applyCompleted(entryId, updated.completed, updated.completed_at);
    } catch {
      toast.error('Nie udało się zaktualizować statusu spotkania');
    }
  };

  const openCreate = (date?: string) => {
    setEditingEntry(null);
    setMultiDay(false);
    setParticipantSearch('');
    // Boss is included by default on new meetings
    setForm({ ...EMPTY_FORM, date: date ?? formatDate(new Date()), participant_ids: defaultParticipantIds });
    setModalOpen(true);
  };

  const openEdit = (entry: BossCalendarEntry) => {
    setSelectedEntry(null);
    setEditingEntry(entry);
    setMultiDay(!!entry.end_date && entry.end_date !== entry.date);
    setParticipantSearch('');
    setForm({
      date: entry.date,
      end_date: entry.end_date ?? undefined,
      start_time: entry.start_time,
      end_time: entry.end_time,
      title: entry.title,
      description: entry.description ?? '',
      type: entry.type,
      location: entry.location ?? '',
      participant_ids: Array.isArray(entry.participant_ids) ? entry.participant_ids : [],
    });
    setModalOpen(true);
  };

  const openDetails = (entry: BossCalendarEntry) => {
    setSelectedEntry(entry);
  };

  const closeModal = () => {
    setModalOpen(false);
    setEditingEntry(null);
  };

  const showMeetingConflict = (conflict: BossCalendarEntry, candidate: CreateEntryPayload) => {
    const conflictDate = getConflictDate(conflict, candidate);
    toast.warning(
      `Termin koliduje ze spotkaniem „${conflict.title}” (${formatShortDate(conflictDate)}, ${conflict.start_time}–${conflict.end_time}).`,
    );
  };

  const handleSave = async () => {
    if (!form.title.trim()) {
      toast.warning('Tytuł jest wymagany');
      return;
    }
    if (!form.description?.trim()) {
      toast.warning('Opis jest wymagany - wskaż temat spotkania');
      return;
    }
    if (!form.date || !form.start_time || !form.end_time) {
      toast.warning('Uzupełnij datę i godziny');
      return;
    }
    if (toMinutes(form.start_time) >= toMinutes(form.end_time)) {
      toast.warning('Godzina końca musi być późniejsza niż start');
      return;
    }
    if (multiDay && form.end_date && form.end_date < form.date) {
      toast.warning('Data końcowa nie może być wcześniejsza niż początkowa');
      return;
    }

    const payload: CreateEntryPayload = {
      ...form,
      end_date: multiDay && form.end_date && form.end_date !== form.date ? form.end_date : null,
      description: form.description || undefined,
      location: form.location || undefined,
    };

    setSaving(true);
    try {
      if (payload.type === 'meeting') {
        const entriesInRange = await api.getEntries(payload.date, payload.end_date || payload.date);
        const conflict = findMeetingConflict(entriesInRange, payload, editingEntry?.id);
        if (conflict) {
          showMeetingConflict(conflict, payload);
          return;
        }
      }

      if (editingEntry) {
        await api.updateEntry(editingEntry.id, payload);
        toast.success('Wpis zaktualizowany');
      } else {
        await api.createEntry(payload);
        toast.success('Wpis dodany');
      }
      closeModal();
      load();
      loadMonth();
    } catch {
      toast.error('Nie udało się sprawdzić terminu lub zapisać wpisu');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await api.deleteEntry(id);
      setDeleteConfirm(null);
      setSelectedEntry(null);
      toast.success('Wpis usunięty');
      load();
      loadMonth();
    } catch {
      toast.error('Nie udało się usunąć wpisu');
    }
  };

  // ── Drag & drop rescheduling (boss/admin) ────────────────────────────────
  const fmtHM = (min: number) => {
    const h = Math.floor(min / 60);
    const m = min % 60;
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  };

  const handleDragStart = (event: React.DragEvent<HTMLDivElement>, entry: BossCalendarEntry) => {
    const rect = event.currentTarget.getBoundingClientRect();
    dragRef.current = {
      id: entry.id,
      durationMin: Math.max(5, toMinutes(entry.end_time) - toMinutes(entry.start_time)),
      grabOffsetPx: event.clientY - rect.top,
    };
    event.dataTransfer.effectAllowed = 'move';
  };

  const handleDropOnDay = (event: React.DragEvent<HTMLDivElement>, dayStr: string) => {
    const drag = dragRef.current;
    dragRef.current = null;
    if (!drag || pendingReschedule || rescheduling) return;
    event.preventDefault();

    const rect = event.currentTarget.getBoundingClientRect();
    const topPx = event.clientY - rect.top - drag.grabOffsetPx;
    // Snap the start to the nearest 5 minutes, keep it inside the visible hours
    let minutesFromTop = Math.round((topPx / SLOT_PX) * 60 / 5) * 5;
    minutesFromTop = Math.max(0, Math.min(minutesFromTop, TOTAL_MINUTES - drag.durationMin));
    const startMin = HOUR_START * 60 + minutesFromTop;
    const start_time = fmtHM(startMin);
    const end_time = fmtHM(startMin + drag.durationMin);
    const draggedEntry = entries.find(entry => entry.id === drag.id);
    const next = { date: dayStr, start_time, end_time };

    if (!draggedEntry || isSameTimeSlot(draggedEntry, next)) return;

    setPendingReschedule({ entry: draggedEntry, next });
  };

  const closeRescheduleConfirmation = useCallback(() => {
    if (!rescheduleInFlight.current) setPendingReschedule(null);
  }, []);

  const confirmReschedule = async () => {
    if (!pendingReschedule || rescheduleInFlight.current) return;
    const { entry, next } = pendingReschedule;
    if (isSameTimeSlot(entry, next)) {
      setPendingReschedule(null);
      return;
    }

    rescheduleInFlight.current = true;
    setRescheduling(true);

    try {
      if (entry.type === 'meeting') {
        const entriesOnTargetDay = await api.getEntries(next.date, next.date);
        const candidate: CreateEntryPayload = {
          ...next,
          end_date: null,
          title: entry.title,
          type: 'meeting',
        };
        const conflict = findMeetingConflict(entriesOnTargetDay, candidate, entry.id);
        if (conflict) {
          showMeetingConflict(conflict, candidate);
          setPendingReschedule(null);
          return;
        }
      }

      await api.updateEntry(entry.id, next);
      setPendingReschedule(null);
      toast.success('Przeniesiono spotkanie');
      load();
      loadMonth();
    } catch {
      toast.error('Nie udało się sprawdzić terminu lub przenieść spotkania');
    } finally {
      rescheduleInFlight.current = false;
      setRescheduling(false);
    }
  };

  const entriesByDay = (dayStr: string) =>
    entries
      .filter((entry) => dayStr >= entry.date && dayStr <= (entry.end_date || entry.date))
      .sort((a, b) => a.start_time.localeCompare(b.start_time));

  const bossLeavesByDay = (dayStr: string) =>
    bossLeaves.filter((leave) =>
      isDateInRange(dayStr, leave.start, leave.end)
      && !(isWeekendDate(dayStr) && leave.leaveType !== 'remote_work')
    );

  const hours = Array.from({ length: HOUR_END - HOUR_START }, (_, i) => HOUR_START + i);

  const weekLabel = () => {
    const start = weekDays[0];
    const end = weekDays[6];
    if (start.getMonth() === end.getMonth()) {
      return `${start.getDate()}-${end.getDate()} ${MONTHS_PL[start.getMonth()]} ${start.getFullYear()}`;
    }
    return `${start.getDate()} ${MONTHS_PL[start.getMonth()]} - ${end.getDate()} ${MONTHS_PL[end.getMonth()]} ${end.getFullYear()}`;
  };

  const todayStr = formatDate(new Date());
  const meetingsCount = entries.filter((entry) => entry.type === 'meeting').length;
  const availableCount = entries.filter((entry) => entry.type === 'available').length;
  const blockedCount = entries.filter((entry) => entry.type === 'blocked').length;
  const multiDayCount = entries.filter((entry) => entry.end_date && entry.end_date !== entry.date).length;
  const hiddenOutsideHoursCount = entries.filter((entry) => {
    const start = toMinutes(entry.start_time);
    const end = toMinutes(entry.end_time);
    return end <= HOUR_START * 60 || start >= HOUR_END * 60;
  }).length;
  const formRangeEnd = multiDay ? (form.end_date || form.date) : form.date;
  const formRangeDays = form.date ? getRangeDays(form.date, formRangeEnd) : 1;
  const formTypeConfig = TYPE_CONFIG[form.type];
  const selectedDayEntries = entriesByDay(selectedDay);
  const selectedDayMeetingEntries = selectedDayEntries.filter((entry) => entry.type === 'meeting');
  const selectedDayCompletedMeetingEntries = selectedDayMeetingEntries.filter((entry) => entry.completed);
  const selectedDayMeetingsMinutes = selectedDayMeetingEntries.reduce(
    (sum, entry) => sum + getEntryDurationMinutes(entry),
    0
  );
  const selectedDayTotalMinutes = selectedDayEntries.reduce(
    (sum, entry) => sum + getEntryDurationMinutes(entry),
    0
  );
  const selectedDayLabel = parseLocalDate(selectedDay).toLocaleDateString('pl-PL', {
    weekday: 'long',
    day: '2-digit',
    month: 'long',
  });
  const selectedDayHoliday = getPolishHoliday(selectedDay);
  const weekHolidayCount = weekDays.reduce(
    (count, day) => count + (getPolishHoliday(formatDate(day)) ? 1 : 0),
    0
  );

  const summarize = (list: BossCalendarEntry[]) => {
    const meetings = list.filter((e) => e.type === 'meeting');
    return {
      meetings: meetings.length,
      completed: meetings.filter((e) => e.completed).length,
      minutes: meetings.reduce((sum, e) => sum + getEntryDurationMinutes(e), 0),
    };
  };

  const daySummary = summarize(selectedDayEntries);
  const weekSummary = summarize(entries);
  const monthSummary = summarize(monthEntries);
  const monthLabel = parseLocalDate(`${monthKey}-01`).toLocaleDateString('pl-PL', {
    month: 'long',
    year: 'numeric',
  });

  const periodSummaries = [
    { key: 'day', label: 'Dzień', sub: selectedDayLabel, data: daySummary },
    { key: 'week', label: 'Tydzień', sub: weekLabel(), data: weekSummary },
    { key: 'month', label: 'Miesiąc', sub: monthLabel, data: monthSummary },
  ];

  const statCards = [
    { label: 'Wpisy w tygodniu', value: entries.length, dot: 'bg-[#F7941D]' },
    { label: 'Spotkania', value: meetingsCount, dot: 'bg-[#F7941D]' },
    { label: 'Dostępność', value: availableCount, dot: 'bg-emerald-400' },
    { label: 'Blokady', value: blockedCount, dot: 'bg-gray-400' },
    { label: 'Wielodniowe', value: multiDayCount, dot: 'bg-blue-400' },
    { label: 'Urlopy szefa', value: bossLeaves.length, dot: 'bg-sky-400' },
  ];

  return (
    <MainLayout title="Kalendarz Szefa">
      <div className="mx-auto flex max-w-[1600px] flex-col space-y-6">
        <section className="rounded-xl border border-gray-200 bg-white p-5 shadow-sm shadow-gray-200/60 dark:border-gray-700 dark:bg-gray-800 dark:shadow-black/20">
          <div className="flex flex-col gap-5 xl:flex-row xl:items-center xl:justify-between">
            <div className="max-w-3xl">
              <p className="text-xs font-semibold uppercase tracking-wide text-[#F7941D]">Plan tygodnia</p>
              <div className="mt-2 flex items-center gap-3">
                <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#F7941D]/10 text-[#F7941D] dark:bg-[#F7941D]/15 dark:text-orange-300">
                  <CalendarDays className="h-5 w-5" />
                </div>
                <div>
                  <h1 className="text-2xl font-semibold text-gray-950 dark:text-white">Kalendarz Szefa</h1>
                  <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
                    Widok tygodniowy spotkań, dostępności i blokad czasowych.
                  </p>
                </div>
              </div>
            </div>

            {canEdit && view === 'calendar' && (
              <button
                type="button"
                onClick={() => openCreate()}
                className="module-create-button inline-flex h-10 items-center justify-center gap-2 rounded-lg bg-[#F7941D] px-4 text-sm font-semibold text-white transition-colors hover:bg-[#e08317] focus:outline-none focus:ring-2 focus:ring-[#F7941D]/40"
              >
                <Plus className="h-4 w-4" />
                Dodaj wpis
              </button>
            )}
          </div>
        </section>

        {canViewHistory && (
          <div className="flex gap-1 border-b border-gray-200 dark:border-gray-700" role="tablist" aria-label="Widok kalendarza szefa">
            {([
              { id: 'calendar', label: 'Kalendarz', icon: CalendarDays },
              { id: 'history', label: 'Historia zmian', icon: History },
            ] as const).map(tab => (
              <button
                key={tab.id} id={`boss-tab-${tab.id}`} type="button" role="tab" aria-selected={view === tab.id}
                aria-controls="boss-calendar-panel" onClick={() => setView(tab.id)}
                tabIndex={view === tab.id ? 0 : -1}
                onKeyDown={event => {
                  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
                  event.preventDefault();
                  const nextView = event.key === 'Home' ? 'calendar' : event.key === 'End' ? 'history'
                    : view === 'calendar' ? 'history' : 'calendar';
                  setView(nextView);
                  document.getElementById(`boss-tab-${nextView}`)?.focus();
                }}
                className={`inline-flex items-center gap-2 border-b-2 px-4 py-3 text-sm font-semibold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#F7941D] ${view === tab.id ? 'border-[#F7941D] text-[#b76612] dark:text-orange-300' : 'border-transparent text-gray-500 hover:text-gray-800 dark:text-gray-400 dark:hover:text-white'}`}
              >
                <tab.icon className="h-4 w-4" />{tab.label}
              </button>
            ))}
          </div>
        )}

        <div id="boss-calendar-panel" role={canViewHistory ? 'tabpanel' : undefined} aria-labelledby={canViewHistory ? `boss-tab-${view}` : undefined} className="min-w-0 space-y-6">
        {canViewHistory && view === 'history' ? <BossCalendarHistory userName={userName} /> : <>
        <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-6">
          {statCards.map((card) => (
            <div
              key={card.label}
              className="rounded-xl border border-gray-200 bg-white p-4 shadow-sm shadow-gray-200/60 dark:border-gray-700 dark:bg-gray-800 dark:shadow-black/20"
            >
              <div className="flex items-center gap-3">
                <span className={`h-3 w-3 rounded-full ${card.dot}`} />
                <div>
                  <p className="text-2xl font-semibold text-gray-950 dark:text-white">{card.value}</p>
                  <p className="text-sm text-gray-500 dark:text-gray-400">{card.label}</p>
                </div>
              </div>
            </div>
          ))}
        </section>

        <section className="rounded-xl border border-gray-200 bg-white p-4 shadow-sm shadow-gray-200/60 dark:border-gray-700 dark:bg-gray-800 dark:shadow-black/20">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-[#F7941D]">
                Podsumowanie dnia
              </p>
              <h2 className="mt-1 text-lg font-bold capitalize text-gray-950 dark:text-white">
                {selectedDayLabel}
              </h2>
              {selectedDayHoliday && (
                <div className="mt-2 inline-flex items-center gap-1.5 rounded-full border border-red-200 bg-red-50 px-2.5 py-1 text-xs font-semibold text-red-700 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-200">
                  <Flag className="h-3.5 w-3.5" />
                  {selectedDayHoliday.name} · dzień ustawowo wolny
                </div>
              )}
            </div>
            <div className="grid flex-1 grid-cols-2 gap-3 md:grid-cols-5">
              <div className="rounded-lg bg-gray-50 px-3 py-2 dark:bg-gray-900/40">
                <p className="text-xs font-medium text-gray-500 dark:text-gray-400">Wpisy</p>
                <p className="mt-1 text-xl font-bold text-gray-950 dark:text-white">
                  {selectedDayEntries.length}
                </p>
              </div>
              <div className="rounded-lg bg-orange-50 px-3 py-2 dark:bg-orange-900/20">
                <p className="text-xs font-medium text-[#b76612] dark:text-orange-200">Spotkania</p>
                <p className="mt-1 text-xl font-bold text-gray-950 dark:text-white">
                  {selectedDayMeetingEntries.length}
                </p>
              </div>
              <div className="rounded-lg bg-emerald-50 px-3 py-2 dark:bg-emerald-900/20">
                <p className="text-xs font-medium text-emerald-700 dark:text-emerald-200">Zakończone</p>
                <p className="mt-1 text-xl font-bold text-gray-950 dark:text-white">
                  {selectedDayCompletedMeetingEntries.length}
                </p>
              </div>
              <div className="rounded-lg bg-orange-50 px-3 py-2 dark:bg-orange-900/20">
                <p className="text-xs font-medium text-[#b76612] dark:text-orange-200">Czas spotkań</p>
                <p className="mt-1 text-xl font-bold text-gray-950 dark:text-white">
                  {formatDuration(selectedDayMeetingsMinutes)}
                </p>
              </div>
              <div className="rounded-lg bg-slate-50 px-3 py-2 dark:bg-gray-900/40">
                <p className="text-xs font-medium text-gray-500 dark:text-gray-400">Zajęty czas</p>
                <p className="mt-1 text-xl font-bold text-gray-950 dark:text-white">
                  {formatDuration(selectedDayTotalMinutes)}
                </p>
              </div>
            </div>
          </div>
        </section>

        <section className="overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm shadow-gray-200/60 dark:border-gray-700 dark:bg-gray-800 dark:shadow-black/20">
          <div className="flex flex-col gap-4 border-b border-gray-100 p-4 dark:border-gray-700 xl:flex-row xl:items-center xl:justify-between">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setWeekStart((week) => addDays(week, -7))}
                className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-gray-200 bg-white text-gray-600 transition-colors hover:bg-gray-50 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-200 dark:hover:bg-gray-600"
                aria-label="Poprzedni tydzień"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <div className="flex h-10 min-w-[260px] items-center justify-center rounded-lg border border-gray-200 bg-gray-50 px-4 text-sm font-semibold text-gray-900 dark:border-gray-600 dark:bg-gray-700 dark:text-white">
                {weekLabel()}
              </div>
              <button
                type="button"
                onClick={() => setWeekStart((week) => addDays(week, 7))}
                className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-gray-200 bg-white text-gray-600 transition-colors hover:bg-gray-50 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-200 dark:hover:bg-gray-600"
                aria-label="Następny tydzień"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => setWeekStart(getMondayOf(new Date()))}
                className="h-10 rounded-lg border border-gray-200 bg-white px-3 text-sm font-semibold text-gray-700 transition-colors hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-[#F7941D]/40 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-200 dark:hover:bg-gray-600"
              >
                Dziś
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-3 text-xs text-gray-500 dark:text-gray-400">
              {(Object.entries(TYPE_CONFIG) as [EntryType, (typeof TYPE_CONFIG)[EntryType]][]).map(([type, cfg]) => (
                <span key={type} className="inline-flex items-center gap-1.5 rounded-full bg-gray-50 px-2.5 py-1 dark:bg-gray-900/40">
                  <span className={`h-2.5 w-2.5 rounded-full ${cfg.dot}`} />
                  {cfg.label}
                </span>
              ))}
              <span className="inline-flex items-center gap-1.5 rounded-full bg-gray-50 px-2.5 py-1 dark:bg-gray-900/40">
                <span className="h-2.5 w-2.5 rounded-full bg-sky-400" />
                Urlop szefa
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-full bg-gray-50 px-2.5 py-1 dark:bg-gray-900/40">
                <span className="h-2.5 w-2.5 rounded-full bg-red-500" />
                Święto ustawowe
              </span>
            </div>
          </div>

          <div className="overflow-auto">
            {loading ? (
              <div className="flex h-80 items-center justify-center">
                <div className="flex flex-col items-center gap-3 text-gray-500 dark:text-gray-400">
                  <Loader2 className="h-9 w-9 animate-spin text-[#F7941D]" />
                  <span className="text-sm font-medium">Ładowanie kalendarza...</span>
                </div>
              </div>
            ) : (
              <div className="min-w-[900px]">
                {entries.length === 0 && bossLeaves.length === 0 && weekHolidayCount === 0 && (
                  <div className="border-b border-gray-100 bg-gray-50 px-4 py-3 text-sm text-gray-500 dark:border-gray-700 dark:bg-gray-900/30 dark:text-gray-400">
                    Brak wpisów w tym tygodniu. {canEdit ? 'Kliknij w wybrany dzień w siatce albo użyj przycisku „Dodaj wpis”.' : 'Po dodaniu wpisów pojawią się w siatce kalendarza.'}
                  </div>
                )}

                {hiddenOutsideHoursCount > 0 && (
                  <div className="border-b border-amber-100 bg-amber-50 px-4 py-3 text-sm text-amber-800 dark:border-amber-900/40 dark:bg-amber-900/20 dark:text-amber-200">
                    {hiddenOutsideHoursCount} wpis{hiddenOutsideHoursCount === 1 ? '' : 'y'} wypada poza widocznym zakresem {HOUR_START}:00-{HOUR_END}:00 i nie jest pokazany w siatce.
                  </div>
                )}

                <div className="sticky top-0 z-10 grid grid-cols-[64px_repeat(7,1fr)] border-b border-gray-200 bg-white dark:border-gray-700 dark:bg-gray-800">
                  <div className="border-r border-gray-200 bg-gray-50 dark:border-gray-700 dark:bg-gray-900/40" />
                  {weekDays.map((day, index) => {
                    const dayStr = formatDate(day);
                    const isSunday = day.getDay() === 0;
                    const isToday = dayStr === todayStr;
                    const isSelected = dayStr === selectedDay;
                    const dayEntriesCount = entriesByDay(dayStr).length;
                    const dayBossLeaves = bossLeavesByDay(dayStr);
                    const dayHoliday = getPolishHoliday(dayStr);
                    return (
                      <button
                        type="button"
                        key={index}
                        onClick={() => setSelectedDay(dayStr)}
                        className={`border-r border-gray-200 py-3 text-center transition-colors last:border-r-0 dark:border-gray-700 ${
                          isSunday
                            ? `bg-red-50/70 hover:bg-red-50 dark:bg-red-950/20 dark:hover:bg-red-950/30 ${isSelected ? 'ring-2 ring-inset ring-[#F7941D]/40' : ''}`
                            : isSelected
                            ? 'bg-[#F7941D]/15 ring-2 ring-inset ring-[#F7941D]/40 dark:bg-[#F7941D]/15'
                            : isToday
                              ? 'bg-[#F7941D]/10 dark:bg-[#F7941D]/10'
                              : dayHoliday
                                ? 'bg-red-50/70 hover:bg-red-50 dark:bg-red-950/20 dark:hover:bg-red-950/30'
                                : 'bg-white hover:bg-gray-50 dark:bg-gray-800 dark:hover:bg-gray-700/60'
                        }`}
                      >
                        <div className="text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">
                          {DAYS_PL[index]}
                        </div>
                        <div className={`mt-0.5 text-lg font-semibold ${dayHoliday ? 'text-red-600 dark:text-red-300' : isToday ? 'text-[#F7941D]' : 'text-gray-950 dark:text-white'}`}>
                          {day.getDate()}
                        </div>
                        {dayEntriesCount > 0 && (
                          <div className="mt-1 text-[10px] font-semibold text-gray-400 dark:text-gray-500">
                            {dayEntriesCount} wpis{dayEntriesCount === 1 ? '' : 'y'}
                          </div>
                        )}
                        {dayHoliday && (
                          <div
                            className="mx-2 mt-2 rounded-lg border border-red-200 bg-red-50 px-2 py-1 text-left text-[10px] font-semibold text-red-700 shadow-sm dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-200"
                            title={`${dayHoliday.name} - dzień ustawowo wolny od pracy`}
                          >
                            <div className="flex min-w-0 items-center gap-1.5">
                              <Flag className="h-3 w-3 shrink-0" />
                              <span className="truncate">{dayHoliday.name}</span>
                            </div>
                            <span className="mt-0.5 block truncate text-[9px] text-red-600 dark:text-red-300">
                              dzień ustawowo wolny
                            </span>
                          </div>
                        )}
                        {dayBossLeaves.length > 0 && (
                          <div className="mx-2 mt-2 flex flex-col gap-1">
                            {dayBossLeaves.slice(0, 2).map((leave) => {
                              const leaveCfg = getBossLeaveConfig(leave);
                              return (
                                <div
                                  key={leave.id}
                                  className={`rounded-lg border px-2 py-1 text-left text-[10px] font-semibold shadow-sm ${leaveCfg.color}`}
                                  title={`${leaveCfg.label} - ${getBossLeaveStatusLabel(leave.status)}`}
                                >
                                  <div className="flex min-w-0 items-center gap-1.5">
                                    {leaveCfg.icon}
                                    <span className="truncate">{leaveCfg.label}</span>
                                  </div>
                                  <span className={`mt-0.5 block truncate text-[9px] ${getBossLeaveStatusClass(leave.status)}`}>
                                    {getBossLeaveStatusLabel(leave.status)}
                                  </span>
                                </div>
                              );
                            })}
                            {dayBossLeaves.length > 2 && (
                              <span className="text-center text-[10px] font-semibold text-gray-400">+{dayBossLeaves.length - 2}</span>
                            )}
                          </div>
                        )}
                      </button>
                    );
                  })}
                </div>

                <div className="grid grid-cols-[64px_repeat(7,1fr)]">
                  <div className="border-r border-gray-200 bg-gray-50 dark:border-gray-700 dark:bg-gray-900/40">
                    {hours.map((hour) => (
                      <div
                        key={hour}
                        style={{ height: SLOT_PX }}
                        className="flex items-start justify-end border-b border-gray-100 pr-2 pt-1 text-xs text-gray-400 dark:border-gray-700/50 dark:text-gray-500"
                      >
                        {String(hour).padStart(2, '0')}:00
                      </div>
                    ))}
                  </div>

                  {weekDays.map((day, dayIndex) => {
                    const dayStr = formatDate(day);
                    const isSunday = day.getDay() === 0;
                    const isToday = dayStr === todayStr;
                    const isSelected = dayStr === selectedDay;
                    const dayEntries = entriesByDay(dayStr);
                    const dayBossLeaves = bossLeavesByDay(dayStr);
                    const hasBossLeave = dayBossLeaves.length > 0;
                    const dayHoliday = getPolishHoliday(dayStr);

                    return (
                      <div
                        key={dayIndex}
                        className={`relative border-r border-gray-200 last:border-r-0 dark:border-gray-700 ${
                          isSunday
                            ? 'bg-red-50/40 dark:bg-red-950/10'
                            : isSelected
                            ? 'bg-[#F7941D]/10 dark:bg-[#F7941D]/10'
                            : isToday
                              ? 'bg-[#F7941D]/5 dark:bg-[#F7941D]/5'
                              : dayHoliday
                                ? 'bg-red-50/40 dark:bg-red-950/10'
                                : hasBossLeave
                                  ? 'bg-sky-50/50 dark:bg-sky-900/10'
                                  : 'bg-white dark:bg-gray-800'
                        }`}
                        style={{ height: SLOT_PX * (HOUR_END - HOUR_START) }}
                        onClick={() => setSelectedDay(dayStr)}
                        onDragOver={canDrag ? (e) => e.preventDefault() : undefined}
                        onDrop={canDrag ? (e) => handleDropOnDay(e, dayStr) : undefined}
                      >
                        {hours.map((hour) => (
                          <div
                            key={hour}
                            style={{ top: (hour - HOUR_START) * SLOT_PX }}
                            className="absolute left-0 right-0 border-b border-gray-100 dark:border-gray-700/50"
                          />
                        ))}

                        {hours.map((hour) => (
                          <div
                            key={`half-${hour}`}
                            style={{ top: (hour - HOUR_START) * SLOT_PX + SLOT_PX / 2 }}
                            className="absolute left-0 right-0 border-b border-dashed border-gray-100 dark:border-gray-700/30"
                          />
                        ))}

                        {canEdit && (
                          <div
                            className="absolute inset-0 cursor-pointer"
                            onClick={() => {
                              setSelectedDay(dayStr);
                              openCreate(dayStr);
                            }}
                          />
                        )}

                        {dayEntries.map((entry) => {
                          const startMin = toMinutes(entry.start_time) - HOUR_START * 60;
                          const endMin = toMinutes(entry.end_time) - HOUR_START * 60;
                          const clampedStart = Math.max(0, startMin);
                          const clampedEnd = Math.min(TOTAL_MINUTES, endMin);
                          if (clampedEnd <= clampedStart) return null;

                          const top = (clampedStart / 60) * SLOT_PX;
                          const height = ((clampedEnd - clampedStart) / 60) * SLOT_PX;
                          const cfg = TYPE_CONFIG[entry.type];
                          const rangeEnd = entry.end_date || entry.date;
                          const isMultiDay = rangeEnd !== entry.date;
                          const isRangeStart = dayStr === entry.date;
                          const isRangeEnd = dayStr === rangeEnd;
                          const rangeLabel = isRangeStart ? 'Start' : isRangeEnd ? 'Koniec' : 'Kont.';
                          const rangeDays = getRangeDays(entry.date, rangeEnd);
                          const isCompleted = entry.completed;
                          const isMeeting = entry.type === 'meeting';

                          const isDraggable = canDrag && !isMultiDay;

                          return (
                            <div
                              key={entry.id}
                              draggable={isDraggable}
                              onDragStart={isDraggable ? (event) => handleDragStart(event, entry) : undefined}
                              onDragEnd={isDraggable ? () => { dragRef.current = null; } : undefined}
                              style={{ top, height: Math.max(height, 26), left: 4, right: 4 }}
                              className={`absolute z-10 select-none overflow-hidden rounded-lg border-l-4 px-2 py-1.5 shadow-sm transition-all hover:-translate-y-0.5 hover:shadow-md ${isDraggable ? 'cursor-grab active:cursor-grabbing' : 'cursor-pointer'} ${cfg.bg} ${cfg.border} ${
                                isCompleted ? 'opacity-70 ring-1 ring-emerald-300 dark:ring-emerald-500/70' : ''
                              }`}
                              onClick={(event) => {
                                event.stopPropagation();
                                openDetails(entry);
                              }}
                            >
                              <div className="flex items-start justify-between gap-1">
                                <div className="flex min-w-0 items-start gap-1.5">
                                  {isMeeting && canComplete ? (
                                    <input
                                      type="checkbox"
                                      checked={isCompleted}
                                      aria-label="Oznacz jako zakończone"
                                      className="mt-0.5 h-3.5 w-3.5 shrink-0 rounded border-gray-300 accent-emerald-500"
                                      onClick={(event) => event.stopPropagation()}
                                      onChange={(event) => toggleEntryCompleted(entry.id, event.target.checked)}
                                    />
                                  ) : isCompleted ? (
                                    <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                                  ) : null}
                                  <div className={`min-w-0 truncate text-xs font-semibold ${cfg.text} ${isCompleted ? 'line-through' : ''}`}>
                                    {entry.title}
                                  </div>
                                </div>
                                {isMultiDay && (
                                  <span className={`shrink-0 rounded-full bg-white/70 px-1.5 py-0.5 text-[9px] font-bold uppercase ${cfg.text} dark:bg-gray-900/30`}>
                                    {rangeLabel}
                                  </span>
                                )}
                              </div>
                              {height >= 36 && (
                                <div className={`truncate text-xs ${cfg.text} opacity-75`}>
                                  {entry.start_time}-{entry.end_time}
                                  {isCompleted ? ' · zakończone' : ''}
                                </div>
                              )}
                              {height >= 48 && isMultiDay && (
                                <div className={`truncate text-[10px] ${cfg.text} opacity-70`}>
                                  {formatShortDate(entry.date)}-{formatShortDate(rangeEnd)} · {rangeDays} dni
                                </div>
                              )}
                              {height >= 52 && entry.location && (
                                <div className={`truncate text-xs ${cfg.text} opacity-60`}>{entry.location}</div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </section>

        {/* Meeting statistics */}
        <section className="rounded-xl border border-gray-200 bg-white p-5 shadow-sm shadow-gray-200/60 dark:border-gray-700 dark:bg-gray-800 dark:shadow-black/20">
          <div className="mb-4 flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#F7941D]/10 text-[#F7941D] dark:bg-[#F7941D]/15 dark:text-orange-300">
              <BarChart3 className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-lg font-semibold text-gray-950 dark:text-white">Statystyki spotkań</h2>
              <p className="text-sm text-gray-500 dark:text-gray-400">Podsumowanie dnia, tygodnia i miesiąca oraz rozpis wybranego dnia.</p>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            {periodSummaries.map((p) => (
              <div key={p.key} className="rounded-xl border border-gray-200 bg-gray-50 p-4 dark:border-gray-700 dark:bg-gray-900/30">
                <div className="flex items-baseline justify-between gap-2">
                  <p className="text-sm font-semibold text-gray-900 dark:text-white">{p.label}</p>
                  <p className="truncate text-xs text-gray-500 dark:text-gray-400" title={p.sub}>{p.sub}</p>
                </div>
                <div className="mt-3 grid grid-cols-3 gap-2 text-center">
                  <div>
                    <p className="text-xl font-bold text-gray-950 dark:text-white">{p.data.meetings}</p>
                    <p className="text-[11px] text-gray-500 dark:text-gray-400">spotkań</p>
                  </div>
                  <div>
                    <p className="text-xl font-bold text-emerald-600 dark:text-emerald-400">{p.data.completed}</p>
                    <p className="text-[11px] text-gray-500 dark:text-gray-400">zakończ.</p>
                  </div>
                  <div>
                    <p className="text-xl font-bold text-[#b76612] dark:text-orange-300">{formatDuration(p.data.minutes)}</p>
                    <p className="text-[11px] text-gray-500 dark:text-gray-400">czas</p>
                  </div>
                </div>
              </div>
            ))}
          </div>

          {/* Selected-day breakdown: who / where / when */}
          <div className="mt-5">
            <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-[#F7941D]">
              Spotkania — <span className="capitalize">{selectedDayLabel}</span>
            </p>
            {selectedDayMeetingEntries.length === 0 ? (
              <p className="rounded-lg border border-dashed border-gray-200 bg-gray-50 px-4 py-6 text-center text-sm text-gray-400 dark:border-gray-700 dark:bg-gray-900/30">
                Brak spotkań w tym dniu.
              </p>
            ) : (
              <div className="overflow-hidden rounded-xl border border-gray-100 dark:border-gray-700">
                <table className="w-full text-sm">
                  <thead className="bg-gray-50 text-left text-xs font-semibold uppercase tracking-wide text-gray-500 dark:bg-gray-900/40 dark:text-gray-400">
                    <tr>
                      <th className="px-3 py-2">Kiedy</th>
                      <th className="px-3 py-2">Spotkanie / z kim</th>
                      <th className="px-3 py-2">Gdzie</th>
                      <th className="px-3 py-2 text-right">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100 dark:divide-gray-700">
                    {selectedDayMeetingEntries.map((entry) => (
                      <tr key={entry.id} className="cursor-pointer transition-colors hover:bg-gray-50/70 dark:hover:bg-gray-700/30" onClick={() => openDetails(entry)}>
                        <td className="whitespace-nowrap px-3 py-2 text-gray-700 dark:text-gray-300">
                          {entry.start_time}–{entry.end_time}
                          <span className="ml-1 text-xs text-gray-400">({formatDuration(getEntryDurationMinutes(entry))})</span>
                        </td>
                        <td className="px-3 py-2">
                          <div className={`font-medium text-gray-900 dark:text-white ${entry.completed ? 'line-through opacity-70' : ''}`}>{entry.title}</div>
                          {entry.description && (
                            <div className="truncate text-xs text-gray-500 dark:text-gray-400" title={entry.description}>{entry.description}</div>
                          )}
                        </td>
                        <td className="px-3 py-2 text-gray-600 dark:text-gray-300">
                          {entry.location ? (
                            <span className="inline-flex items-center gap-1"><MapPin className="h-3.5 w-3.5 text-gray-400" />{entry.location}</span>
                          ) : (
                            <span className="text-gray-400">—</span>
                          )}
                        </td>
                        <td className="px-3 py-2 text-right">
                          {entry.completed ? (
                            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-semibold text-emerald-700 dark:bg-emerald-900/20 dark:text-emerald-300">
                              <Check className="h-3 w-3" /> Zakończone
                            </span>
                          ) : (
                            <span className="rounded-full bg-gray-100 px-2 py-0.5 text-xs font-medium text-gray-500 dark:bg-gray-700 dark:text-gray-300">Zaplanowane</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </section>
        </>}
        </div>
      </div>

      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-2xl rounded-xl bg-white shadow-xl dark:bg-gray-800">
            <div className="flex items-center justify-between border-b border-gray-200 px-6 py-4 dark:border-gray-700">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wide text-[#F7941D]">Wpis kalendarza</p>
                <h2 className="mt-1 text-lg font-semibold text-gray-900 dark:text-white">
                  {editingEntry ? 'Edytuj wpis' : 'Nowy wpis'}
                </h2>
              </div>
              <button
                type="button"
                onClick={closeModal}
                className="rounded-lg p-1.5 text-gray-400 transition-colors hover:bg-gray-100 hover:text-gray-600 dark:hover:bg-gray-700 dark:hover:text-gray-200"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="max-h-[72vh] space-y-5 overflow-y-auto px-6 py-5">
              <div>
                <label className="mb-1 block text-sm font-medium text-gray-700 dark:text-gray-300">Typ</label>
                <div className="flex gap-2">
                  {(Object.entries(TYPE_CONFIG) as [EntryType, (typeof TYPE_CONFIG)[EntryType]][]).map(([type, cfg]) => (
                    <button
                      key={type}
                      type="button"
                      onClick={() => setForm((current) => ({ ...current, type }))}
                      className={`flex-1 rounded-lg border-2 py-1.5 text-sm font-medium transition-all ${
                        form.type === type
                          ? `${cfg.border} ${cfg.bg} ${cfg.text}`
                          : 'border-gray-200 text-gray-500 hover:border-gray-300 dark:border-gray-600 dark:text-gray-400'
                      }`}
                    >
                      {cfg.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="rounded-xl border border-gray-200 bg-gray-50 p-4 dark:border-gray-700 dark:bg-gray-900/30">
                <label className="mb-1 block text-sm font-medium text-gray-700 dark:text-gray-300">Tytuł *</label>
                <input
                  type="text"
                  value={form.title}
                  onChange={(event) => setForm((current) => ({ ...current, title: event.target.value }))}
                  placeholder="Np. Spotkanie z klientem"
                  className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 focus:border-[#F7941D] focus:outline-none focus:ring-2 focus:ring-[#F7941D]/30 dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                />
              </div>

              <div className="rounded-xl border border-gray-200 p-4 dark:border-gray-700">
                <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <p className="text-sm font-semibold text-gray-900 dark:text-white">Zakres wpisu</p>
                    <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
                      Wpis wielodniowy pojawi się w każdym dniu zakresu z tymi samymi godzinami.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      const on = !multiDay;
                      setMultiDay(on);
                      setForm((current) => ({ ...current, end_date: on ? (current.end_date || current.date) : null }));
                    }}
                    className={`rounded-lg px-3 py-2 text-sm font-semibold transition-colors ${
                      multiDay
                        ? 'bg-[#F7941D] text-white'
                        : 'bg-gray-100 text-gray-600 hover:bg-gray-200 dark:bg-gray-700 dark:text-gray-300'
                    }`}
                  >
                    {multiDay ? 'Wiele dni' : 'Jeden dzień'}
                  </button>
                </div>

                <div className={`grid grid-cols-1 gap-3 ${multiDay ? 'sm:grid-cols-2' : ''}`}>
                  <div>
                    <label className="mb-1 block text-sm font-medium text-gray-700 dark:text-gray-300">
                      {multiDay ? 'Od dnia *' : 'Data *'}
                    </label>
                    <input
                      type="date"
                      value={form.date}
                      onChange={(event) => setForm((current) => ({
                        ...current,
                        date: event.target.value,
                        end_date: multiDay && current.end_date && current.end_date < event.target.value ? event.target.value : current.end_date,
                      }))}
                      className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 focus:border-[#F7941D] focus:outline-none focus:ring-2 focus:ring-[#F7941D]/30 dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                    />
                  </div>
                  {multiDay && (
                    <div>
                      <label className="mb-1 block text-sm font-medium text-gray-700 dark:text-gray-300">Do dnia *</label>
                      <input
                        type="date"
                        value={form.end_date ?? form.date}
                        min={form.date}
                        onChange={(event) => setForm((current) => ({ ...current, end_date: event.target.value }))}
                        className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 focus:border-[#F7941D] focus:outline-none focus:ring-2 focus:ring-[#F7941D]/30 dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                      />
                    </div>
                  )}
                </div>
              </div>

              <div className="rounded-xl border border-gray-200 p-4 dark:border-gray-700">
                <p className="mb-3 text-sm font-semibold text-gray-900 dark:text-white">Godziny</p>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-sm font-medium text-gray-700 dark:text-gray-300">Od *</label>
                    <input
                      type="time"
                      value={form.start_time}
                      onChange={(event) => setForm((current) => ({ ...current, start_time: event.target.value }))}
                      className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 focus:border-[#F7941D] focus:outline-none focus:ring-2 focus:ring-[#F7941D]/30 dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-sm font-medium text-gray-700 dark:text-gray-300">Do *</label>
                    <input
                      type="time"
                      value={form.end_time}
                      onChange={(event) => setForm((current) => ({ ...current, end_time: event.target.value }))}
                      className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 focus:border-[#F7941D] focus:outline-none focus:ring-2 focus:ring-[#F7941D]/30 dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                    />
                  </div>
                </div>
              </div>

              <div>
                <label className="mb-1 flex items-center gap-1.5 text-sm font-medium text-gray-700 dark:text-gray-300">
                  <MapPin className="h-3.5 w-3.5" /> Miejsce
                </label>
                <input
                  type="text"
                  value={form.location ?? ''}
                  onChange={(event) => setForm((current) => ({ ...current, location: event.target.value }))}
                  placeholder="Np. Sala konferencyjna A"
                  className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 focus:border-[#F7941D] focus:outline-none focus:ring-2 focus:ring-[#F7941D]/30 dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                />
              </div>

              {/* Participants picker */}
              <div>
                <label className="mb-1 flex items-center gap-1.5 text-sm font-medium text-gray-700 dark:text-gray-300">
                  <Users className="h-3.5 w-3.5" /> Uczestnicy
                </label>
                {(form.participant_ids?.length ?? 0) > 0 && (
                  <div className="mb-2 flex flex-wrap gap-1.5">
                    {[...form.participant_ids!].sort((a, b) => compareUsersByLastName(
                      users.find(u => u.id === a), users.find(u => u.id === b),
                    )).map((id) => (
                      <span key={id} className="inline-flex items-center gap-1 rounded-full bg-[#F7941D]/10 px-2 py-0.5 text-xs font-medium text-[#b76612] dark:bg-[#F7941D]/15 dark:text-orange-200">
                        {userName(id)}{isSzef(id) ? ' (szef)' : ''}
                        <button
                          type="button"
                          onClick={() => setForm((c) => ({ ...c, participant_ids: (c.participant_ids || []).filter((x) => x !== id) }))}
                          className="leading-none hover:opacity-70"
                          aria-label="Usuń uczestnika"
                        >
                          ×
                        </button>
                      </span>
                    ))}
                  </div>
                )}
                <input
                  type="search"
                  value={participantSearch}
                  onChange={(e) => setParticipantSearch(e.target.value)}
                  placeholder="Szukaj pracownika..."
                  className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 focus:border-[#F7941D] focus:outline-none focus:ring-2 focus:ring-[#F7941D]/30 dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                />
                <div className="mt-1 max-h-40 overflow-y-auto rounded-lg border border-gray-200 dark:border-gray-700">
                  {users
                    .filter((u) => `${u.first_name} ${u.last_name} ${formatUserName(u)}`.toLowerCase().includes(participantSearch.trim().toLowerCase()))
                    .map((u) => {
                      const checked = (form.participant_ids || []).includes(u.id);
                      return (
                        <label key={u.id} className="flex cursor-pointer items-center gap-2 px-3 py-1.5 text-sm hover:bg-gray-50 dark:hover:bg-gray-700/40">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => setForm((c) => {
                              const cur = c.participant_ids || [];
                              return { ...c, participant_ids: checked ? cur.filter((x) => x !== u.id) : [...cur, u.id] };
                            })}
                            className="h-4 w-4 rounded border-gray-300 accent-[#F7941D]"
                          />
                          <span className="min-w-0 flex-1 truncate text-gray-800 dark:text-gray-200">{formatUserName(u)}</span>
                          {u.role === 'szef' && (
                            <span className="rounded-full bg-red-50 px-1.5 py-0.5 text-[10px] font-semibold text-red-600 dark:bg-red-900/20 dark:text-red-300">Szef</span>
                          )}
                        </label>
                      );
                    })}
                </div>
                <p className="mt-1 text-xs text-gray-400 dark:text-gray-500">Szef jest dodany domyślnie. Uczestnicy dostaną powiadomienie o spotkaniu i jego zmianach.</p>
              </div>

              <div>
                <label className="mb-1 flex items-center gap-1.5 text-sm font-medium text-gray-700 dark:text-gray-300">
                  <AlignLeft className="h-3.5 w-3.5" /> Opis * - wskaż temat spotkania
                </label>
                <textarea
                  value={form.description ?? ''}
                  onChange={(event) => setForm((current) => ({ ...current, description: event.target.value }))}
                  rows={2}
                  placeholder="Np. temat spotkania, cel rozmowy albo najważniejsze ustalenia"
                  className="w-full resize-none rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 focus:border-[#F7941D] focus:outline-none focus:ring-2 focus:ring-[#F7941D]/30 dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                />
              </div>

              <div className={`rounded-xl border-l-4 px-4 py-3 ${formTypeConfig.bg} ${formTypeConfig.border}`}>
                <p className={`text-sm font-semibold ${formTypeConfig.text}`}>
                  {form.title.trim() || 'Nowy wpis'} · {formTypeConfig.label}
                </p>
                <p className={`mt-1 text-xs ${formTypeConfig.text} opacity-80`}>
                  {formatShortDate(form.date)}
                  {multiDay && formRangeEnd !== form.date ? `-${formatShortDate(formRangeEnd)} (${formRangeDays} dni)` : ''}
                  {' · '}
                  {form.start_time}-{form.end_time}
                </p>
              </div>
            </div>

            <div className="flex items-center justify-between gap-3 px-6 pb-5">
              {editingEntry && (
                <button
                  type="button"
                  onClick={() => setDeleteConfirm(editingEntry.id)}
                  className="inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-sm text-red-600 transition-colors hover:bg-red-50 dark:hover:bg-red-900/20"
                >
                  <Trash2 className="h-4 w-4" />
                  Usuń
                </button>
              )}
              <div className="ml-auto flex gap-2">
                <button
                  type="button"
                  onClick={closeModal}
                  className="rounded-lg px-4 py-2 text-sm text-gray-600 transition-colors hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-gray-700"
                >
                  Anuluj
                </button>
                <button
                  type="button"
                  onClick={handleSave}
                  disabled={saving}
                  className="inline-flex items-center gap-2 rounded-lg bg-[#F7941D] px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-[#e08317] disabled:opacity-50"
                >
                  {saving && <Loader2 className="h-4 w-4 animate-spin" />}
                  {saving ? 'Zapisywanie...' : editingEntry ? 'Zapisz zmiany' : 'Dodaj'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {selectedEntry && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          {(() => {
            const cfg = TYPE_CONFIG[selectedEntry.type];
            const rangeEnd = selectedEntry.end_date || selectedEntry.date;
            const isMultiDayEntry = rangeEnd !== selectedEntry.date;
            const rangeDays = getRangeDays(selectedEntry.date, rangeEnd);
            const isSelectedEntryCompleted = selectedEntry.completed;
            const isSelectedMeeting = selectedEntry.type === 'meeting';

            return (
              <div className="w-full max-w-lg overflow-hidden rounded-xl bg-white shadow-xl dark:bg-gray-800">
                <div className={`border-l-4 px-6 py-5 ${cfg.bg} ${cfg.border}`}>
                  <div className="flex items-start justify-between gap-4">
                    <div className="min-w-0">
                      <p className={`text-xs font-semibold uppercase tracking-wide ${cfg.text}`}>
                        {cfg.label}
                      </p>
                      <h2 className="mt-1 text-xl font-semibold text-gray-950 dark:text-white">
                        {selectedEntry.title}
                      </h2>
                    </div>
                    <button
                      type="button"
                      onClick={() => setSelectedEntry(null)}
                      className="rounded-lg p-1.5 text-gray-400 transition-colors hover:bg-white/70 hover:text-gray-600 dark:hover:bg-gray-700"
                    >
                      <X className="h-5 w-5" />
                    </button>
                  </div>
                </div>

                <div className="space-y-4 px-6 py-5">
                  {isSelectedMeeting && canComplete ? (
                    <label className={`flex cursor-pointer items-center justify-between gap-3 rounded-xl border px-4 py-3 transition-colors ${
                      isSelectedEntryCompleted
                        ? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-800/60 dark:bg-emerald-900/20 dark:text-emerald-200'
                        : 'border-gray-200 bg-gray-50 text-gray-700 hover:bg-gray-100 dark:border-gray-700 dark:bg-gray-900/30 dark:text-gray-300 dark:hover:bg-gray-700/70'
                    }`}>
                      <span>
                        <span className="block text-sm font-semibold">
                          {isSelectedEntryCompleted ? 'Spotkanie zakończone' : 'Oznacz spotkanie jako zakończone'}
                        </span>
                        <span className="mt-0.5 block text-xs opacity-75">
                          Status widoczny dla wszystkich.
                        </span>
                      </span>
                      <input
                        type="checkbox"
                        checked={isSelectedEntryCompleted}
                        className="h-5 w-5 shrink-0 rounded border-gray-300 accent-emerald-500"
                        onChange={(event) => toggleEntryCompleted(selectedEntry.id, event.target.checked)}
                      />
                    </label>
                  ) : isSelectedMeeting && isSelectedEntryCompleted ? (
                    <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-800 dark:border-emerald-800/60 dark:bg-emerald-900/20 dark:text-emerald-200">
                      <CheckCircle2 className="h-5 w-5" />
                      Spotkanie zakończone
                    </div>
                  ) : null}

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div className="rounded-xl border border-gray-200 bg-gray-50 p-4 dark:border-gray-700 dark:bg-gray-900/30">
                      <div className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">
                        <CalendarDays className="h-4 w-4 text-[#F7941D]" />
                        Termin
                      </div>
                      <p className="text-sm font-semibold text-gray-950 dark:text-white">
                        {formatShortDate(selectedEntry.date)}
                        {isMultiDayEntry ? ` - ${formatShortDate(rangeEnd)}` : ''}
                      </p>
                      {isMultiDayEntry && (
                        <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">{rangeDays} dni</p>
                      )}
                    </div>

                    <div className="rounded-xl border border-gray-200 bg-gray-50 p-4 dark:border-gray-700 dark:bg-gray-900/30">
                      <div className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">
                        <Clock3 className="h-4 w-4 text-[#F7941D]" />
                        Godziny
                      </div>
                      <p className="text-sm font-semibold text-gray-950 dark:text-white">
                        {selectedEntry.start_time} - {selectedEntry.end_time}
                      </p>
                    </div>
                  </div>

                  {selectedEntry.location && (
                    <div className="rounded-xl border border-gray-200 p-4 dark:border-gray-700">
                      <div className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">
                        <MapPin className="h-4 w-4 text-[#F7941D]" />
                        Miejsce
                      </div>
                      <p className="text-sm text-gray-700 dark:text-gray-300">{selectedEntry.location}</p>
                    </div>
                  )}

                  <div className="rounded-xl border border-gray-200 p-4 dark:border-gray-700">
                    <div className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">
                      <AlignLeft className="h-4 w-4 text-[#F7941D]" />
                      Opis
                    </div>
                    <p className="whitespace-pre-line text-sm leading-6 text-gray-700 dark:text-gray-300">
                      {selectedEntry.description || 'Brak dodatkowego opisu.'}
                    </p>
                  </div>

                  {selectedEntry.participant_ids && selectedEntry.participant_ids.length > 0 && (
                    <div className="rounded-xl border border-gray-200 p-4 dark:border-gray-700">
                      <div className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">
                        <Users className="h-4 w-4 text-[#F7941D]" />
                        Uczestnicy ({selectedEntry.participant_ids.length})
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {[...selectedEntry.participant_ids].sort((a, b) => compareUsersByLastName(
                          users.find(u => u.id === a), users.find(u => u.id === b),
                        )).map((id) => (
                          <span key={id} className="inline-flex items-center rounded-full bg-gray-100 px-2 py-0.5 text-xs font-medium text-gray-700 dark:bg-gray-700 dark:text-gray-200">
                            {userName(id)}{isSzef(id) ? ' (szef)' : ''}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                </div>

                <div className="flex items-center justify-between gap-3 border-t border-gray-100 bg-gray-50/70 px-6 py-4 dark:border-gray-700 dark:bg-gray-800/60">
                  {canEdit && (
                    <button
                      type="button"
                      onClick={() => setDeleteConfirm(selectedEntry.id)}
                      className="inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-sm font-medium text-red-600 transition-colors hover:bg-red-50 dark:hover:bg-red-900/20"
                    >
                      <Trash2 className="h-4 w-4" />
                      Usuń
                    </button>
                  )}

                  <div className="ml-auto flex gap-2">
                    <button
                      type="button"
                      onClick={() => setSelectedEntry(null)}
                      className="rounded-lg px-4 py-2 text-sm text-gray-600 transition-colors hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-gray-700"
                    >
                      Zamknij
                    </button>
                    {canEdit && (
                      <button
                        type="button"
                        onClick={() => openEdit(selectedEntry)}
                        className="inline-flex items-center gap-2 rounded-lg bg-[#F7941D] px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-[#e08317]"
                      >
                        <Edit3 className="h-4 w-4" />
                        Edytuj
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })()}
        </div>
      )}

      <ConfirmDialog
        isOpen={pendingReschedule !== null}
        title="Zmienić termin spotkania?"
        message={pendingReschedule
          ? `„${pendingReschedule.entry.title}”. Dotychczas: ${formatTimeSlot(pendingReschedule.entry)}. Nowy termin: ${formatTimeSlot(pendingReschedule.next)}.`
          : ''}
        confirmText="Potwierdź zmianę"
        cancelText="Anuluj"
        variant="warning"
        icon="info"
        loading={rescheduling}
        onConfirm={confirmReschedule}
        onClose={closeRescheduleConfirmation}
      />

      {deleteConfirm && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 p-4">
          <div className="w-full max-w-sm rounded-xl bg-white p-6 shadow-xl dark:bg-gray-800">
            <h3 className="mb-2 text-lg font-semibold text-gray-900 dark:text-white">Usuń wpis</h3>
            <p className="mb-5 text-sm text-gray-500 dark:text-gray-400">
              Czy na pewno chcesz usunąć ten wpis? Operacja jest nieodwracalna.
            </p>
            <div className="flex justify-end gap-3">
              <button
                type="button"
                onClick={() => setDeleteConfirm(null)}
                className="rounded-lg px-4 py-2 text-sm text-gray-600 hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-gray-700"
              >
                Anuluj
              </button>
              <button
                type="button"
                onClick={() => handleDelete(deleteConfirm)}
                className="rounded-lg bg-red-600 px-4 py-2 text-sm font-medium text-white hover:bg-red-700"
              >
                Usuń
              </button>
            </div>
          </div>
        </div>
      )}
    </MainLayout>
  );
}
