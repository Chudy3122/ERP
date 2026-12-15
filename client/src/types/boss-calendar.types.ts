export type EntryType = 'meeting' | 'available' | 'blocked';

export interface BossCalendarEntry {
  id: string;
  date: string;
  end_date: string | null;
  start_time: string;
  end_time: string;
  title: string;
  description: string | null;
  type: EntryType;
  location: string | null;
  participant_ids: string[];
  completed: boolean;
  completed_at: string | null;
  created_by: string;
  updated_by: string | null;
  created_at: string;
  updated_at: string;
  creator?: {
    id: string;
    first_name: string;
    last_name: string;
  };
}

export interface CreateEntryPayload {
  date: string;
  end_date?: string | null;
  start_time: string;
  end_time: string;
  title: string;
  description?: string;
  type: EntryType;
  location?: string;
  participant_ids?: string[];
}

export type BossCalendarSnapshot = Pick<BossCalendarEntry,
  'date' | 'end_date' | 'start_time' | 'end_time' | 'title' | 'description'
  | 'type' | 'location' | 'participant_ids' | 'completed' | 'completed_at'>;

export interface BossCalendarHistoryEntry {
  id: string;
  entry_id: string;
  actor_id: string;
  actor_name: string;
  action: 'created' | 'updated' | 'deleted' | 'completed' | 'reopened';
  before: BossCalendarSnapshot | null;
  after: BossCalendarSnapshot | null;
  created_at: string;
}

export interface BossCalendarHistoryPage {
  items: BossCalendarHistoryEntry[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}
