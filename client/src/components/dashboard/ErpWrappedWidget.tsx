import { useEffect, useState, type ReactNode } from 'react';
import {
  Sparkles,
  Clock,
  Sunrise,
  CalendarCheck,
  MessageCircle,
  FolderKanban,
  TrendingUp,
  X,
  Maximize2,
  Loader2,
  Play,
  Pause,
} from 'lucide-react';
import * as adminApi from '../../api/admin.api';
import { getFileUrl } from '../../api/axios-config';
import type { WrappedData, WrappedPeriod, WrappedRankingEntry } from '../../types/admin.types';

/** Year-end feature: hidden from 1 January 2027 (local time). The API switches off at the same moment. */
export const WRAPPED_ACTIVE_UNTIL = new Date(2027, 0, 1);
const WRAPPED_YEAR = 2026;

/** Non-admins who also see ERP Wrapped. Keep in sync with EXTRA_VIEWERS in server/src/services/wrapped.service.ts. */
const WRAPPED_EXTRA_VIEWERS: Array<[string, string]> = [
  ['krzysztof', 'lenart'],
  ['marcin', 'rokoszewski'],
];

export function canSeeWrapped(
  user: { role?: string; first_name?: string | null; last_name?: string | null } | null | undefined
): boolean {
  if (!user || new Date() >= WRAPPED_ACTIVE_UNTIL) return false;
  if (user.role === 'admin') return true;
  const first = (user.first_name || '').trim().toLowerCase();
  const last = (user.last_name || '').trim().toLowerCase();
  return WRAPPED_EXTRA_VIEWERS.some(([f, l]) => f === first && l === last);
}

type CategoryKey = 'work' | 'early_bird' | 'attendance' | 'overtime' | 'projects' | 'chat';

interface CategoryConfig {
  key: CategoryKey;
  label: string;
  title: string; // headline on the story slide
  icon: ReactNode;
  accent: string; // text colour of the value
  bar: string; // bar colour in the full ranking
  slideBg: string; // gradient of the story slide
  lowerIsBetter?: boolean; // early bird: the earliest hour wins
  format: (entry: WrappedRankingEntry) => string;
  countFormat: (value: number) => string; // animated number on the slide
  detail: (entry: WrappedRankingEntry) => string;
}

const PERIODS: { key: WrappedPeriod; label: string }[] = [
  { key: 'month', label: 'Miesiąc' },
  { key: 'year', label: 'Rok' },
  { key: 'all', label: 'Cały 2026' },
];

const MEDALS = ['🥇', '🥈', '🥉'];

function formatHours(value: number): string {
  const total = Math.round((Number(value) || 0) * 60);
  const h = Math.floor(total / 60);
  const m = total % 60;
  if (h === 0) return `${m}min`;
  if (m === 0) return `${h}h`;
  return `${h}h ${String(m).padStart(2, '0')}min`;
}

/** 7.25 -> "7:15" */
function formatClock(value: number): string {
  const total = Math.round((Number(value) || 0) * 60);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

function plural(n: number, one: string, few: string, many: string): string {
  if (n === 1) return one;
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return few;
  return many;
}

const daysText = (n: number) => `${n} ${plural(n, 'dzień', 'dni', 'dni')}`;

const CATEGORIES: CategoryConfig[] = [
  {
    key: 'work',
    label: 'Najbardziej pracowity',
    title: 'Najbardziej pracowity ⏱️',
    icon: <Clock className="h-3.5 w-3.5" />,
    accent: 'text-[#F7941D]',
    bar: 'bg-[#F7941D]',
    slideBg: 'from-[#F7941D] via-amber-500 to-orange-700',
    format: (e) => formatHours(e.value),
    countFormat: (v) => formatHours(v),
    detail: (e) => `${daysText(e.count)} w pracy`,
  },
  {
    key: 'early_bird',
    label: 'Ranny ptaszek',
    title: 'Ranny ptaszek 🌅',
    icon: <Sunrise className="h-3.5 w-3.5" />,
    accent: 'text-rose-500 dark:text-rose-400',
    bar: 'bg-rose-400',
    slideBg: 'from-rose-400 via-pink-500 to-amber-400',
    lowerIsBetter: true,
    format: (e) => `śr. ${formatClock(e.value)}`,
    countFormat: (v) => formatClock(v),
    detail: (e) => `średni start z ${daysText(e.count)}`,
  },
  {
    key: 'attendance',
    label: 'Żelazna obecność',
    title: 'Żelazna obecność 📅',
    icon: <CalendarCheck className="h-3.5 w-3.5" />,
    accent: 'text-emerald-600 dark:text-emerald-400',
    bar: 'bg-emerald-500',
    slideBg: 'from-emerald-500 via-teal-500 to-cyan-600',
    format: (e) => daysText(Math.round(e.value)),
    countFormat: (v) => daysText(Math.round(v)),
    detail: (e) => `${e.count} h w ewidencji`,
  },
  {
    key: 'overtime',
    label: 'Zawsze o krok dalej',
    title: 'Zawsze o krok dalej 🚀',
    icon: <TrendingUp className="h-3.5 w-3.5" />,
    accent: 'text-blue-600 dark:text-blue-400',
    bar: 'bg-blue-500',
    slideBg: 'from-blue-600 via-sky-500 to-indigo-700',
    format: (e) => formatHours(e.value),
    countFormat: (v) => formatHours(v),
    detail: (e) => `${e.count} ${plural(e.count, 'wpis', 'wpisy', 'wpisów')} nadgodzin`,
  },
  {
    key: 'projects',
    label: 'Człowiek wielu projektów',
    title: 'Człowiek wielu projektów 📁',
    icon: <FolderKanban className="h-3.5 w-3.5" />,
    accent: 'text-indigo-600 dark:text-indigo-400',
    bar: 'bg-indigo-500',
    slideBg: 'from-slate-700 via-indigo-700 to-cyan-600',
    format: (e) => `${e.value} ${plural(e.value, 'projekt', 'projekty', 'projektów')}`,
    countFormat: (v) => {
      const n = Math.round(v);
      return `${n} ${plural(n, 'projekt', 'projekty', 'projektów')}`;
    },
    detail: (e) =>
      e.count > 0
        ? `w tym ${e.count} ${plural(e.count, 'założony', 'założone', 'założonych')} w tym okresie`
        : 'udział jako członek lub kierownik',
  },
  {
    key: 'chat',
    label: 'Dusza zespołu',
    title: 'Dusza zespołu 💬',
    icon: <MessageCircle className="h-3.5 w-3.5" />,
    accent: 'text-violet-600 dark:text-violet-400',
    bar: 'bg-violet-500',
    slideBg: 'from-violet-600 via-purple-500 to-fuchsia-600',
    format: (e) => `${e.value.toLocaleString('pl-PL')} wiad.`,
    countFormat: (v) => `${Math.round(v).toLocaleString('pl-PL')} wiadomości`,
    detail: (e) => `aktywność na czacie przez ${daysText(e.count)}`,
  },
];

/** Bar width in the full ranking, relative to the leader (the earliest start leads for the early bird). */
function barPercent(cat: CategoryConfig, entry: WrappedRankingEntry, rows: WrappedRankingEntry[]): number {
  const leader = rows[0]?.value || 1;
  const pct = cat.lowerIsBetter ? leader / (entry.value || 1) : entry.value / leader;
  return Math.max(4, Math.min(100, pct * 100));
}

function shortName(e: WrappedRankingEntry): string {
  return `${e.first_name} ${e.last_name ? `${e.last_name.charAt(0)}.` : ''}`.trim();
}

function periodTitle(period: WrappedPeriod): string {
  const now = new Date();
  if (period === 'month') {
    const month = now.toLocaleString('pl-PL', { month: 'long', timeZone: 'Europe/Warsaw' });
    return `${month.charAt(0).toUpperCase()}${month.slice(1)} ${WRAPPED_YEAR}`;
  }
  if (period === 'year') return String(WRAPPED_YEAR);
  return `cały ${WRAPPED_YEAR}`;
}

const Avatar = ({ entry, size = 'h-8 w-8' }: { entry: WrappedRankingEntry; size?: string }) => {
  const url = getFileUrl(entry.avatar_url);
  const initials = `${entry.first_name?.charAt(0) ?? ''}${entry.last_name?.charAt(0) ?? ''}`.toUpperCase();
  return url ? (
    <img src={url} alt="" className={`${size} flex-shrink-0 rounded-full object-cover`} />
  ) : (
    <div className={`${size} flex flex-shrink-0 items-center justify-center rounded-full bg-gray-200 text-[11px] font-semibold text-gray-600 dark:bg-gray-700 dark:text-gray-300`}>
      {initials}
    </div>
  );
};

const PeriodSwitch = ({ value, onChange }: { value: WrappedPeriod; onChange: (p: WrappedPeriod) => void }) => (
  <div className="flex rounded-lg bg-gray-100 p-0.5 dark:bg-gray-700/60">
    {PERIODS.map((p) => (
      <button
        key={p.key}
        onClick={() => onChange(p.key)}
        className={`rounded-md px-2 py-0.5 text-[11px] font-medium transition-colors ${
          value === p.key
            ? 'bg-white text-[#F7941D] shadow-sm dark:bg-gray-800'
            : 'text-gray-500 hover:text-gray-800 dark:text-gray-400 dark:hover:text-gray-200'
        }`}
      >
        {p.label}
      </button>
    ))}
  </div>
);

/** Full rankings in a modal: TOP 10 for each category with proportional bars. */
const WrappedModal = ({
  data,
  period,
  isLoading,
  onPeriodChange,
  onClose,
}: {
  data: WrappedData | null;
  period: WrappedPeriod;
  isLoading: boolean;
  onPeriodChange: (p: WrappedPeriod) => void;
  onClose: () => void;
}) => {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const totals = data?.totals;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onClick={onClose}>
      <div
        className="flex max-h-[90vh] w-full max-w-6xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl dark:bg-gray-800"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex flex-wrap items-center justify-between gap-3 bg-gradient-to-r from-[#F7941D] via-orange-500 to-rose-500 px-6 py-4 text-white">
          <div className="flex items-center gap-3">
            <Sparkles className="h-6 w-6" />
            <div>
              <h2 className="text-lg font-bold leading-tight">ERP Wrapped · {periodTitle(period)}</h2>
              <p className="text-xs text-white/80">Rankingi zespołu: praca, nieobecności i nadgodziny</p>
            </div>
          </div>
          <div className="flex items-center gap-3">
            <div className="flex rounded-lg bg-white/20 p-0.5">
              {PERIODS.map((p) => (
                <button
                  key={p.key}
                  onClick={() => onPeriodChange(p.key)}
                  className={`rounded-md px-3 py-1 text-xs font-medium transition-colors ${
                    period === p.key ? 'bg-white text-[#F7941D]' : 'text-white hover:bg-white/10'
                  }`}
                >
                  {p.label}
                </button>
              ))}
            </div>
            <button onClick={onClose} className="rounded-lg p-1.5 hover:bg-white/20" aria-label="Zamknij">
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {totals && (
          <div className="grid grid-cols-3 gap-3 border-b border-gray-100 px-6 py-3 text-center dark:border-gray-700">
            <div>
              <p className="text-[10px] uppercase tracking-wide text-gray-400">Łącznie przepracowano</p>
              <p className="text-lg font-bold text-gray-900 dark:text-white">{formatHours(totals.work_hours)}</p>
            </div>
            <div>
              <p className="text-[10px] uppercase tracking-wide text-gray-400">Nadgodziny zespołu</p>
              <p className="text-lg font-bold text-gray-900 dark:text-white">{formatHours(totals.overtime_hours)}</p>
            </div>
            <div>
              <p className="text-[10px] uppercase tracking-wide text-gray-400">Wiadomości na czacie</p>
              <p className="text-lg font-bold text-gray-900 dark:text-white">{totals.messages.toLocaleString('pl-PL')}</p>
            </div>
          </div>
        )}

        <div className="relative grid flex-1 grid-cols-1 gap-4 overflow-y-auto p-6 md:grid-cols-2 xl:grid-cols-3">
          {isLoading && (
            <div className="absolute inset-0 z-10 flex items-center justify-center bg-white/60 dark:bg-gray-800/60">
              <Loader2 className="h-6 w-6 animate-spin text-[#F7941D]" />
            </div>
          )}
          {CATEGORIES.map((cat) => {
            const rows = data?.[cat.key] ?? [];
            return (
              <div key={cat.key} className="rounded-xl border border-gray-100 p-4 dark:border-gray-700">
                <div className={`mb-3 flex items-center gap-2 text-sm font-semibold ${cat.accent}`}>
                  {cat.icon}
                  {cat.label}
                </div>
                {rows.length === 0 ? (
                  <p className="py-6 text-center text-xs text-gray-400">Brak danych w tym okresie</p>
                ) : (
                  <ol className="space-y-2.5">
                    {rows.map((entry, i) => (
                      <li key={entry.user_id} className="flex items-center gap-2.5">
                        <span className="w-6 flex-shrink-0 text-center text-sm font-semibold text-gray-400">
                          {MEDALS[i] ?? i + 1}
                        </span>
                        <Avatar entry={entry} />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-baseline justify-between gap-2">
                            <p className="truncate text-sm font-medium text-gray-900 dark:text-white">
                              {entry.first_name} {entry.last_name}
                            </p>
                            <span className={`flex-shrink-0 text-sm font-bold ${cat.accent}`}>{cat.format(entry)}</span>
                          </div>
                          <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-gray-100 dark:bg-gray-700">
                            <div className={`h-full rounded-full ${cat.bar}`} style={{ width: `${barPercent(cat, entry, rows)}%` }} />
                          </div>
                          <p className="mt-0.5 truncate text-[11px] text-gray-400">
                            {[entry.department, cat.detail(entry)].filter(Boolean).join(' · ')}
                          </p>
                        </div>
                      </li>
                    ))}
                  </ol>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};

/* ------------------------------------------------------------------ */
/* Animated story (Wrapped-style slides) shown before the rankings     */
/* ------------------------------------------------------------------ */

const SLIDE_MS = 5500;

const STORY_CSS = `
@keyframes wr-rise { from { opacity: 0; transform: translateY(28px); } to { opacity: 1; transform: none; } }
@keyframes wr-pop { 0% { opacity: 0; transform: scale(.5) rotate(-6deg); } 70% { opacity: 1; transform: scale(1.08) rotate(2deg); } 100% { opacity: 1; transform: scale(1) rotate(0); } }
@keyframes wr-progress { from { width: 0%; } to { width: 100%; } }
@keyframes wr-float { 0%, 100% { transform: translate(0, 0) scale(1); } 50% { transform: translate(30px, -40px) scale(1.15); } }
@keyframes wr-spin { to { transform: rotate(360deg); } }
.wr-rise { opacity: 0; animation: wr-rise .7s cubic-bezier(.2,.8,.2,1) forwards; }
.wr-pop { opacity: 0; animation: wr-pop .8s cubic-bezier(.2,.8,.2,1) forwards; }
.wr-blob { animation: wr-float 9s ease-in-out infinite; }
.wr-ring { animation: wr-spin 6s linear infinite; }
.wr-paused, .wr-paused * { animation-play-state: paused !important; }
`;

function useCountUp(target: number, duration = 1500, delay = 400): number {
  const [value, setValue] = useState(0);
  useEffect(() => {
    let frame = 0;
    let start: number | null = null;
    const timeout = window.setTimeout(() => {
      const tick = (ts: number) => {
        if (start === null) start = ts;
        const p = Math.min(1, (ts - start) / duration);
        setValue(target * (1 - Math.pow(1 - p, 3))); // ease-out cubic
        if (p < 1) frame = requestAnimationFrame(tick);
      };
      frame = requestAnimationFrame(tick);
    }, delay);
    return () => {
      window.clearTimeout(timeout);
      cancelAnimationFrame(frame);
    };
  }, [target, duration, delay]);
  return value;
}

const delay = (ms: number) => ({ animationDelay: `${ms}ms` });

const CountUp = ({ value, format, delayMs = 400 }: { value: number; format: (v: number) => string; delayMs?: number }) => {
  const current = useCountUp(value, 1500, delayMs);
  return <>{format(current)}</>;
};

const BigAvatar = ({ entry }: { entry: WrappedRankingEntry }) => {
  const url = getFileUrl(entry.avatar_url);
  const initials = `${entry.first_name?.charAt(0) ?? ''}${entry.last_name?.charAt(0) ?? ''}`.toUpperCase();
  return (
    <div className="relative mx-auto h-36 w-36">
      <div className="wr-ring absolute -inset-2 rounded-full border-4 border-dashed border-white/50" />
      {url ? (
        <img src={url} alt="" className="h-36 w-36 rounded-full border-4 border-white object-cover shadow-2xl" />
      ) : (
        <div className="flex h-36 w-36 items-center justify-center rounded-full border-4 border-white bg-white/20 text-5xl font-black shadow-2xl">
          {initials}
        </div>
      )}
      <span className="absolute -bottom-2 -right-2 text-5xl drop-shadow-lg">🥇</span>
    </div>
  );
};

interface ChampionSlideProps {
  rows: WrappedRankingEntry[];
  cat: CategoryConfig;
  kicker: string;
}

const ChampionSlide = ({ rows, cat, kicker }: ChampionSlideProps) => {
  const { title, countFormat } = cat;
  const [first, ...rest] = rows;
  if (!first) {
    return (
      <div className="text-center">
        <p className="wr-rise text-sm font-semibold uppercase tracking-[0.3em] text-white/70">{kicker}</p>
        <h2 className="wr-rise mt-4 text-4xl font-black" style={delay(200)}>{title}</h2>
        <p className="wr-rise mt-8 text-xl text-white/80" style={delay(600)}>W tym okresie nikt się nie załapał 🤷</p>
      </div>
    );
  }
  return (
    <div className="w-full max-w-md text-center">
      <p className="wr-rise text-sm font-semibold uppercase tracking-[0.3em] text-white/70">{kicker}</p>
      <h2 className="wr-rise mt-3 text-4xl font-black leading-tight" style={delay(150)}>{title}</h2>
      <div className="wr-pop mt-8" style={delay(500)}>
        <BigAvatar entry={first} />
      </div>
      <p className="wr-rise mt-6 text-3xl font-extrabold" style={delay(900)}>
        {first.first_name} {first.last_name}
      </p>
      <p className="wr-rise mt-1 text-5xl font-black tabular-nums" style={delay(1100)}>
        <CountUp value={first.value} format={countFormat} delayMs={1100} />
      </p>
      <p className="wr-rise mt-1 text-sm text-white/70" style={delay(1300)}>
        {[first.department, cat.detail(first)].filter(Boolean).join(' · ')}
      </p>
      {rest.length > 0 && (
        <div className="mt-6 space-y-2">
          {rest.slice(0, 2).map((entry, i) => (
            <div
              key={entry.user_id}
              className="wr-rise flex items-center gap-3 rounded-xl bg-white/15 px-4 py-2 text-left backdrop-blur"
              style={delay(1800 + i * 250)}
            >
              <span className="text-2xl">{MEDALS[i + 1]}</span>
              <Avatar entry={entry} />
              <span className="min-w-0 flex-1 truncate font-semibold">{entry.first_name} {entry.last_name}</span>
              <span className="font-bold tabular-nums">{cat.format(entry)}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

interface StorySlide {
  bg: string;
  content: ReactNode;
}

function buildSlides(data: WrappedData, period: WrappedPeriod, onFinish: () => void): StorySlide[] {
  const title = periodTitle(period);
  const periodWord = period === 'month' ? 'miesiąc' : 'rok';
  const hoursInt = (v: number) => `${Math.round(v).toLocaleString('pl-PL')} h`;
  const countInt = (v: number) => Math.round(v).toLocaleString('pl-PL');

  return [
    {
      bg: 'from-[#F7941D] via-orange-500 to-rose-600',
      content: (
        <div className="text-center">
          <div className="wr-pop mx-auto mb-6 flex h-20 w-20 items-center justify-center rounded-3xl bg-white/20 backdrop-blur">
            <Sparkles className="h-10 w-10" />
          </div>
          <p className="wr-rise text-sm font-semibold uppercase tracking-[0.35em] text-white/80" style={delay(300)}>ITComplete</p>
          <h1 className="wr-rise mt-3 text-6xl font-black leading-none" style={delay(500)}>ERP Wrapped</h1>
          <p className="wr-rise mt-4 text-3xl font-bold" style={delay(800)}>{title}</p>
          <p className="wr-rise mt-10 text-lg text-white/80" style={delay(1400)}>Zobaczmy, jak minął nam ten {periodWord} 👀</p>
        </div>
      ),
    },
    {
      bg: 'from-indigo-600 via-violet-600 to-fuchsia-600',
      content: (
        <div className="w-full max-w-md text-center">
          <p className="wr-rise text-sm font-semibold uppercase tracking-[0.3em] text-white/70">Cały zespół</p>
          <h2 className="wr-rise mt-3 text-4xl font-black" style={delay(150)}>Razem w tym okresie</h2>
          <div className="mt-10 space-y-6">
            {[
              { label: 'przepracowanych godzin', value: data.totals.work_hours, fmt: hoursInt, icon: '⏱️' },
              { label: 'nadgodzin', value: data.totals.overtime_hours, fmt: hoursInt, icon: '🚀' },
              { label: 'wiadomości na czacie', value: data.totals.messages, fmt: countInt, icon: '💬' },
            ].map((s, i) => (
              <div key={s.label} className="wr-rise" style={delay(500 + i * 500)}>
                <p className="text-5xl font-black tabular-nums">
                  {s.icon} <CountUp value={s.value} format={s.fmt} delayMs={500 + i * 500} />
                </p>
                <p className="mt-1 text-white/75">{s.label}</p>
              </div>
            ))}
          </div>
        </div>
      ),
    },
    ...CATEGORIES.map((cat, i) => ({
      bg: cat.slideBg,
      content: <ChampionSlide rows={data[cat.key]} cat={cat} kicker={`Kategoria ${i + 1} z ${CATEGORIES.length}`} />,
    })),
    {
      bg: 'from-rose-500 via-[#F7941D] to-amber-400',
      content: (
        <div className="text-center">
          <p className="wr-pop text-7xl">🎉</p>
          <h2 className="wr-rise mt-6 text-5xl font-black leading-tight" style={delay(300)}>
            To był dobry {periodWord}!
          </h2>
          <p className="wr-rise mt-4 text-lg text-white/80" style={delay(700)}>Dzięki wszystkim za robotę 🧡</p>
          <button
            onClick={(e) => {
              e.stopPropagation();
              onFinish();
            }}
            className="wr-rise mt-10 rounded-full bg-white px-8 py-3 text-base font-bold text-[#F7941D] shadow-xl transition-transform hover:scale-105"
            style={delay(1100)}
          >
            Zobacz pełne rankingi →
          </button>
        </div>
      ),
    },
  ];
}

const WrappedStory = ({
  data,
  period,
  onFinish,
  onClose,
}: {
  data: WrappedData;
  period: WrappedPeriod;
  onFinish: () => void;
  onClose: () => void;
}) => {
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const slides = buildSlides(data, period, onFinish);
  const isLast = index === slides.length - 1;

  const next = () => (isLast ? onFinish() : setIndex((i) => i + 1));
  const prev = () => setIndex((i) => Math.max(0, i - 1));

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      else if (e.key === ' ' || e.key === 'p' || e.key === 'P') {
        e.preventDefault();
        setPaused((p) => !p);
      } else if (e.key === 'ArrowRight') next();
      else if (e.key === 'ArrowLeft') prev();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const slide = slides[index];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-0 sm:p-6">
      <style>{STORY_CSS}</style>
      <div
        className={`relative flex h-full w-full max-w-[480px] cursor-pointer select-none flex-col overflow-hidden bg-gradient-to-br text-white shadow-2xl transition-colors duration-700 sm:h-[86vh] sm:rounded-3xl ${slide.bg} ${paused ? 'wr-paused' : ''}`}
        onClick={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          if (e.clientX - rect.left < rect.width / 3) prev();
          else next();
        }}
      >
        {/* floating background blobs */}
        <div className="wr-blob pointer-events-none absolute -left-20 top-10 h-64 w-64 rounded-full bg-white/15 blur-3xl" />
        <div className="wr-blob pointer-events-none absolute -right-16 bottom-10 h-72 w-72 rounded-full bg-black/15 blur-3xl" style={{ animationDelay: '-4s' }} />

        {/* progress bars */}
        <div className="relative z-10 flex gap-1.5 px-4 pt-4">
          {slides.map((_, i) => (
            <div key={i} className="h-1 flex-1 overflow-hidden rounded-full bg-white/30">
              {i < index && <div className="h-full w-full bg-white" />}
              {i === index && !isLast && (
                <div
                  key={`p-${index}`}
                  className="h-full bg-white"
                  style={{ animation: `wr-progress ${SLIDE_MS}ms linear forwards` }}
                  onAnimationEnd={next}
                />
              )}
              {i === index && isLast && <div className="h-full w-full bg-white" />}
            </div>
          ))}
        </div>

        <div className="relative z-10 flex items-center justify-between px-4 pt-3">
          <span className="text-xs font-semibold text-white/80">ERP Wrapped · {periodTitle(period)}</span>
          <div className="flex items-center gap-1">
            {paused && <span className="mr-1 rounded-full bg-black/25 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide">Pauza</span>}
            <button
              onClick={(e) => {
                e.stopPropagation();
                setPaused((p) => !p);
              }}
              className="rounded-full p-1.5 hover:bg-white/20"
              aria-label={paused ? 'Wznów' : 'Pauza'}
              title={paused ? 'Wznów (spacja)' : 'Pauza (spacja)'}
            >
              {paused ? <Play className="h-5 w-5 fill-current" /> : <Pause className="h-5 w-5 fill-current" />}
            </button>
            <button
              onClick={(e) => {
                e.stopPropagation();
                onFinish();
              }}
              className="rounded-full px-3 py-1 text-xs font-semibold text-white/90 hover:bg-white/20"
            >
              Pomiń
            </button>
            <button
              onClick={(e) => {
                e.stopPropagation();
                onClose();
              }}
              className="rounded-full p-1.5 hover:bg-white/20"
              aria-label="Zamknij"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        <div key={index} className="relative z-10 flex flex-1 items-center justify-center px-6 pb-10">
          {slide.content}
        </div>
      </div>
    </div>
  );
};

/** Compact "ERP Wrapped" card for the dashboard header — admins only (gated by the caller). */
const ErpWrappedWidget = () => {
  const [period, setPeriod] = useState<WrappedPeriod>('year');
  const [data, setData] = useState<WrappedData | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState(false);
  const [view, setView] = useState<'closed' | 'story' | 'rankings'>('closed');

  useEffect(() => {
    let cancelled = false;
    setIsLoading(true);
    setError(false);
    adminApi
      .getWrapped(period)
      .then((result) => !cancelled && setData(result))
      .catch(() => !cancelled && setError(true))
      .finally(() => !cancelled && setIsLoading(false));
    return () => {
      cancelled = true;
    };
  }, [period]);

  return (
    <>
      <div className="relative h-full overflow-hidden rounded-xl border border-orange-200 bg-gradient-to-br from-orange-50 via-white to-rose-50 px-4 py-3 shadow-sm dark:border-orange-900/40 dark:from-orange-950/30 dark:via-gray-800 dark:to-rose-950/20">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <Sparkles className="h-4 w-4 text-[#F7941D]" />
            <h3 className="text-sm font-bold text-gray-900 dark:text-white">
              ERP Wrapped <span className="font-semibold text-[#F7941D]">{periodTitle(period)}</span>
            </h3>
          </div>
          <div className="flex items-center gap-2">
            <PeriodSwitch value={period} onChange={setPeriod} />
            <button
              onClick={() => setView('story')}
              disabled={!data}
              className="flex items-center gap-1 rounded-md bg-[#F7941D] px-2 py-0.5 text-[11px] font-semibold text-white shadow-sm transition-colors hover:bg-orange-600 disabled:opacity-50"
              title="Odtwórz ERP Wrapped, a potem pełne rankingi"
            >
              <Play className="h-3 w-3 fill-current" />
              Odtwórz
            </button>
            <button
              onClick={() => setView('rankings')}
              className="flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium text-[#F7941D] hover:bg-orange-100 dark:hover:bg-orange-900/30"
              title="Od razu pełne rankingi"
            >
              <Maximize2 className="h-3 w-3" />
              TOP 10
            </button>
          </div>
        </div>

        {error ? (
          <p className="py-6 text-center text-xs text-red-500">Nie udało się wczytać rankingów.</p>
        ) : isLoading && !data ? (
          <div className="flex items-center justify-center py-8">
            <Loader2 className="h-5 w-5 animate-spin text-[#F7941D]" />
          </div>
        ) : (
          <ul className={`space-y-1 ${isLoading ? 'opacity-50' : ''}`}>
            {CATEGORIES.map((cat) => {
              const winner = data?.[cat.key]?.[0];
              return (
                <li
                  key={cat.key}
                  className="flex items-center gap-2 rounded-lg bg-white/70 px-2.5 py-1 text-xs dark:bg-gray-900/30"
                  title={winner ? `${winner.first_name} ${winner.last_name} · ${cat.detail(winner)}` : undefined}
                >
                  <span className={`flex w-48 flex-shrink-0 items-center gap-1.5 font-semibold ${cat.accent}`}>
                    {cat.icon}
                    <span className="truncate">{cat.label}</span>
                  </span>
                  {winner ? (
                    <>
                      <span className="flex-shrink-0">🥇</span>
                      <span className="min-w-0 flex-1 truncate text-gray-700 dark:text-gray-200">{shortName(winner)}</span>
                      <span className={`flex-shrink-0 font-semibold ${cat.accent}`}>{cat.format(winner)}</span>
                    </>
                  ) : (
                    <span className="flex-1 text-gray-400">Brak danych</span>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {view === 'story' && data && (
        <WrappedStory
          key={period}
          data={data}
          period={period}
          onFinish={() => setView('rankings')}
          onClose={() => setView('closed')}
        />
      )}

      {view === 'rankings' && (
        <WrappedModal
          data={data}
          period={period}
          isLoading={isLoading}
          onPeriodChange={setPeriod}
          onClose={() => setView('closed')}
        />
      )}
    </>
  );
};

export default ErpWrappedWidget;
