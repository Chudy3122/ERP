import { client } from './client';
import { BossCalendarEntry, BossCalendarHistoryPage, CreateEntryPayload } from '../types/boss-calendar.types';

export const getHistory = async (page: number, pageSize: number, search: string): Promise<BossCalendarHistoryPage> => {
  const response = await client.get('/boss-calendar/history', { params: { page, pageSize, search } });
  return response.data;
};

export const getEntries = async (from: string, to: string): Promise<BossCalendarEntry[]> => {
  const response = await client.get('/boss-calendar', { params: { from, to } });
  return response.data;
};

export const createEntry = async (data: CreateEntryPayload): Promise<BossCalendarEntry> => {
  const response = await client.post('/boss-calendar', data);
  return response.data;
};

export const updateEntry = async (id: string, data: Partial<CreateEntryPayload>): Promise<BossCalendarEntry> => {
  const response = await client.put(`/boss-calendar/${id}`, data);
  return response.data;
};

export const setCompleted = async (id: string, completed: boolean): Promise<BossCalendarEntry> => {
  const response = await client.patch(`/boss-calendar/${id}/complete`, { completed });
  return response.data;
};

export const deleteEntry = async (id: string): Promise<void> => {
  await client.delete(`/boss-calendar/${id}`);
};
