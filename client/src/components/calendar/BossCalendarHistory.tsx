import { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, History, Loader2, RotateCw, Search, X } from 'lucide-react';
import { getHistory } from '../../api/boss-calendar.api';
import type { BossCalendarHistoryEntry, BossCalendarHistoryPage, BossCalendarSnapshot } from '../../types/boss-calendar.types';

const ACTION_LABELS: Record<BossCalendarHistoryEntry['action'], string> = {
  created: 'Dodano wpis',
  updated: 'Zmieniono wpis',
  deleted: 'Usunięto wpis',
  completed: 'Oznaczono jako zakończone',
  reopened: 'Cofnięto zakończenie',
};

const DETAIL_FIELDS = ['title', 'description', 'type', 'location', 'participant_ids', 'completed'] as const;
type DetailField = typeof DETAIL_FIELDS[number];
const FIELD_LABELS: Record<DetailField, string> = {
  title: 'Tytuł', description: 'Opis', type: 'Rodzaj wpisu', location: 'Miejsce',
  participant_ids: 'Uczestnicy', completed: 'Zakończone',
};

function formatDate(value: string) {
  return new Date(`${value}T12:00:00`).toLocaleDateString('pl-PL');
}

function TimeSlot({ entry }: { entry: BossCalendarSnapshot | null }) {
  if (!entry) return <span className="text-gray-400">—</span>;
  return (
    <div className="space-y-1">
      <p>{formatDate(entry.date)}{entry.end_date && entry.end_date !== entry.date ? ` – ${formatDate(entry.end_date)}` : ''}</p>
      <p className="font-semibold tabular-nums">{entry.start_time.slice(0, 5)}–{entry.end_time.slice(0, 5)}</p>
    </div>
  );
}

function detailValue(entry: BossCalendarSnapshot | null, field: DetailField, userName: (id: string) => string): string {
  if (!entry) return '—';
  if (field === 'participant_ids') return entry.participant_ids.map(userName).join(', ') || '—';
  if (field === 'completed') return entry.completed ? 'Tak' : 'Nie';
  if (field === 'type') return { meeting: 'Spotkanie', available: 'Dostępny', blocked: 'Niedostępny' }[entry.type];
  return entry[field] || '—';
}

export default function BossCalendarHistory({ userName }: { userName: (id: string) => string }) {
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [data, setData] = useState<BossCalendarHistoryPage | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

  useEffect(() => {
    if (search.trim() === query) return;
    const timer = window.setTimeout(() => { setQuery(search.trim()); setPage(1); }, 300);
    return () => window.clearTimeout(timer);
  }, [search, query]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(false);
    getHistory(page, pageSize, query)
      .then(result => {
        if (!active) return;
        setData(result);
        setPage(result.page);
      })
      .catch(() => { if (active) setError(true); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [page, pageSize, query, refresh]);

  const iconButton = 'inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-gray-200 text-gray-600 hover:bg-gray-50 disabled:opacity-40 dark:border-gray-600 dark:text-gray-300 dark:hover:bg-gray-700';

  return (
    <section className="min-w-0 overflow-hidden rounded-lg border border-gray-200 bg-white dark:border-gray-700 dark:bg-gray-800" aria-label="Historia zmian kalendarza">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-gray-200 p-5 dark:border-gray-700">
        <div>
          <h2 className="flex items-center gap-2 text-lg font-semibold text-gray-900 dark:text-white">
            <History className="h-5 w-5 text-[#F7941D]" /> Historia zmian
          </h2>
          <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">Zmiany są rejestrowane od wdrożenia historii. Dostęp mają tylko Administratorzy.</p>
        </div>
        <div className="flex w-full items-center gap-2 sm:w-auto">
          <div className="relative min-w-0 flex-1 sm:w-72">
            <Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-gray-400" />
            <input
              type="search" value={search} maxLength={200} aria-label="Szukaj w historii zmian"
              onChange={event => setSearch(event.target.value)} placeholder="Tytuł lub osoba zmieniająca"
              className="h-10 w-full rounded-lg border border-gray-200 bg-white pl-9 pr-9 text-sm text-gray-900 focus:border-[#F7941D] focus:outline-none dark:border-gray-600 dark:bg-gray-700 dark:text-white [&::-webkit-search-cancel-button]:appearance-none"
            />
            {search && <button type="button" title="Wyczyść wyszukiwanie" aria-label="Wyczyść wyszukiwanie" onClick={() => setSearch('')} className="absolute right-2 top-2 flex h-6 w-6 items-center justify-center text-gray-500 dark:text-gray-300"><X className="h-4 w-4" /></button>}
          </div>
          <button type="button" title="Odśwież historię" aria-label="Odśwież historię" onClick={() => setRefresh(value => value + 1)} disabled={loading} className={iconButton}><RotateCw className="h-4 w-4" /></button>
        </div>
      </div>

      {loading ? (
        <div role="status" className="flex justify-center gap-2 p-12 text-sm text-gray-500 dark:text-gray-400"><Loader2 className="h-5 w-5 animate-spin" /> Wczytywanie historii…</div>
      ) : error ? (
        <div role="alert" className="space-y-3 p-8 text-center text-sm text-red-600 dark:text-red-300">
          <p>Nie udało się pobrać historii zmian.</p>
          <button type="button" onClick={() => setRefresh(value => value + 1)} className="font-semibold underline">Spróbuj ponownie</button>
        </div>
      ) : !data?.items.length ? (
        <p className="p-12 text-center text-sm text-gray-500 dark:text-gray-400">{query ? 'Brak zmian pasujących do wyszukiwania.' : 'Nie zarejestrowano jeszcze żadnych zmian.'}</p>
      ) : (
        <>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[850px] table-fixed text-left text-sm">
              <thead className="bg-gray-50 text-xs uppercase text-gray-500 dark:bg-gray-900/40 dark:text-gray-400">
                <tr>
                  <th scope="col" className="w-[23%] px-5 py-3">Kiedy i kto</th>
                  <th scope="col" className="w-[37%] px-5 py-3">Wpis i zmiana</th>
                  <th scope="col" className="w-[20%] px-5 py-3">Poprzedni termin</th>
                  <th scope="col" className="w-[20%] px-5 py-3">Nowy termin</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 text-gray-700 dark:divide-gray-700 dark:text-gray-300">
                {data.items.map(item => {
                  const fields = DETAIL_FIELDS.filter(field => JSON.stringify(item.before?.[field]) !== JSON.stringify(item.after?.[field]));
                  return (
                    <tr key={item.id} className="align-top">
                      <td className="px-5 py-4">
                        <time dateTime={item.created_at} className="font-medium text-gray-900 dark:text-white">{new Date(item.created_at).toLocaleString('pl-PL', { timeZone: 'Europe/Warsaw', dateStyle: 'short', timeStyle: 'medium' })}</time>
                        <p className="mt-1 break-words text-xs text-gray-500 dark:text-gray-400">{item.actor_name}</p>
                      </td>
                      <td className="px-5 py-4">
                        <p className="break-words font-semibold text-gray-900 dark:text-white [overflow-wrap:anywhere]">{item.after?.title || item.before?.title}</p>
                        <p className={`mt-1 text-xs font-medium ${item.action === 'deleted' ? 'text-red-600 dark:text-red-300' : 'text-[#b76612] dark:text-orange-300'}`}>{ACTION_LABELS[item.action]}</p>
                        {fields.length > 0 && (
                          <details className="mt-3 text-xs">
                            <summary className="cursor-pointer text-gray-500 dark:text-gray-400">Szczegóły zmiany</summary>
                            <dl className="mt-3 space-y-3">
                              {fields.map(field => (
                                <div key={field}>
                                  <dt className="font-semibold">{FIELD_LABELS[field]}</dt>
                                  <dd className="mt-1 whitespace-pre-wrap break-words text-gray-500 dark:text-gray-400 [overflow-wrap:anywhere]">Przed: {detailValue(item.before, field, userName)}</dd>
                                  <dd className="mt-1 whitespace-pre-wrap break-words [overflow-wrap:anywhere]">Po: {detailValue(item.after, field, userName)}</dd>
                                </div>
                              ))}
                            </dl>
                          </details>
                        )}
                      </td>
                      <td className="px-5 py-4"><TimeSlot entry={item.before} /></td>
                      <td className="px-5 py-4"><TimeSlot entry={item.after} /></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-gray-200 px-5 py-3 text-xs text-gray-500 dark:border-gray-700 dark:text-gray-400">
            <div className="flex flex-wrap items-center gap-4">
              <p>Wyświetlane: {(data.page - 1) * data.pageSize + 1}–{Math.min(data.page * data.pageSize, data.total)} z {data.total}</p>
              <label className="flex items-center gap-2">Na stronie
                <select aria-label="Liczba zmian na stronie" value={pageSize} onChange={event => { setPageSize(Number(event.target.value)); setPage(1); }} className="rounded-lg border border-gray-200 bg-white px-2 py-1 text-gray-700 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-200">
                  {[10, 30, 50].map(size => <option key={size} value={size}>{size}</option>)}
                </select>
              </label>
            </div>
            <div className="flex items-center gap-3">
              <button type="button" title="Poprzednia strona" aria-label="Poprzednia strona historii" disabled={data.page <= 1} onClick={() => setPage(value => value - 1)} className={iconButton}><ChevronLeft className="h-4 w-4" /></button>
              <span className="min-w-12 text-center font-semibold tabular-nums">{data.page} / {data.totalPages}</span>
              <button type="button" title="Następna strona" aria-label="Następna strona historii" disabled={data.page >= data.totalPages} onClick={() => setPage(value => value + 1)} className={iconButton}><ChevronRight className="h-4 w-4" /></button>
            </div>
          </div>
        </>
      )}
    </section>
  );
}
