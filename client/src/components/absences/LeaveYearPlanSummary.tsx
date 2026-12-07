import { useEffect, useState } from 'react';
import { CalendarDays, Loader2, RefreshCw } from 'lucide-react';
import { getPersonalLeaveYearPlan } from '../../api/time.api';
import type { PersonalLeaveYearPlan } from '../../types/time.types';
import { formatReportHours } from '../../utils/absenceReport';
import { formatLeaveWorkdays } from '../../utils/workSchedule';

interface LeaveYearPlanSummaryProps {
  year: number;
  refreshKey: number;
}

const LeaveYearPlanSummary = ({ year, refreshKey }: LeaveYearPlanSummaryProps) => {
  const [plan, setPlan] = useState<PersonalLeaveYearPlan | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    let current = true;
    setIsLoading(true);
    setError('');
    setPlan(null);
    getPersonalLeaveYearPlan(year)
      .then(data => { if (current) setPlan(data); })
      .catch(() => {
        if (current) setError('Nie udało się pobrać planu urlopowego. Bieżące saldo pozostaje bez zmian.');
      })
      .finally(() => { if (current) setIsLoading(false); });
    return () => { current = false; };
  }, [year, refreshKey, retry]);

  const formatDays = (days: number) => {
    const value = formatLeaveWorkdays(days, plan?.hoursPerDay ?? 8);
    return Number.isInteger(days) ? `${value} ${days === 1 ? 'dzień' : 'dni'}` : value;
  };
  const stats = plan ? [
    { label: 'Pula roczna', value: plan.annualLeave, color: 'text-blue-600 dark:text-blue-300' },
    { label: `Zaległy z ${plan.sourceYear} · szacunek`, value: plan.carriedOver, color: 'text-amber-700 dark:text-amber-300' },
    { label: 'Zatwierdzone', value: plan.approvedDays, color: 'text-gray-900 dark:text-gray-100' },
    { label: 'Oczekujące', value: plan.pendingDays, color: 'text-amber-700 dark:text-amber-300' },
    { label: 'Przewidywane pozostało', value: plan.availableAfterPending, color: 'text-emerald-700 dark:text-emerald-300' },
  ] : [];

  return (
    <section
      aria-labelledby="leave-year-plan-title"
      aria-busy={isLoading}
      className="mb-6 overflow-hidden rounded-lg border border-gray-200 bg-white dark:border-gray-700 dark:bg-gray-800"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-100 px-4 py-3 dark:border-gray-700">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <CalendarDays aria-hidden="true" className="h-4 w-4 shrink-0 text-[#F7941D]" />
          <h2 id="leave-year-plan-title" className="text-sm font-semibold text-gray-900 dark:text-white">
            Plan na {year}
          </h2>
          {plan && (
            <span className={`text-xs font-medium ${plan.status === 'approved'
              ? 'text-emerald-700 dark:text-emerald-300' : 'text-amber-700 dark:text-amber-300'}`}>
              {plan.status === 'approved' ? 'Plan zatwierdzony' : plan.planSaved ? 'Plan zapisany' : 'Limit do weryfikacji'}
            </span>
          )}
        </div>
        <button
          type="button"
          onClick={() => setRetry(value => value + 1)}
          disabled={isLoading}
          title="Odśwież plan urlopowy"
          aria-label="Odśwież plan urlopowy"
          className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded border border-gray-200 text-gray-500 hover:bg-gray-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F7941D] disabled:cursor-wait disabled:opacity-50 dark:border-gray-600 dark:text-gray-300 dark:hover:bg-gray-700"
        >
          <RefreshCw className={`h-4 w-4 ${isLoading ? 'animate-spin' : ''}`} />
        </button>
      </div>

      {isLoading ? (
        <p role="status" className="flex items-center gap-2 px-4 py-5 text-sm text-gray-500 dark:text-gray-400">
          <Loader2 className="h-4 w-4 animate-spin" /> Pobieranie planu urlopowego…
        </p>
      ) : error ? (
        <p role="status" className="px-4 py-5 text-sm text-amber-800 dark:text-amber-200">{error}</p>
      ) : plan && (
        <>
          <dl className="grid grid-cols-1 divide-y divide-gray-100 sm:grid-cols-2 sm:divide-y-0 lg:grid-cols-5 dark:divide-gray-700">
            {stats.map(stat => (
              <div key={stat.label} className="min-w-0 px-4 py-3">
                <dt className="text-xs text-gray-500 lg:min-h-8 dark:text-gray-400">{stat.label}</dt>
                <dd className={`mt-1 break-words text-lg font-semibold ${stat.color}`}>{formatDays(stat.value)}</dd>
                {stat.label === 'Przewidywane pozostało' && (
                  <dd className="mt-0.5 text-xs text-gray-500 dark:text-gray-400">
                    {formatReportHours(stat.value * plan.hoursPerDay)}
                  </dd>
                )}
              </div>
            ))}
          </dl>
          <p className="border-t border-gray-100 px-4 py-2 text-xs text-gray-500 dark:border-gray-700 dark:text-gray-400">
            Saldo po uwzględnieniu zatwierdzonych i{'\u00a0'}oczekujących wniosków na {year}.
            {' '}Zaległości z{'\u00a0'}{plan.sourceYear} są szacunkiem do rozliczenia roku. Pula na {plan.sourceYear} pozostaje bez zmian.
          </p>
        </>
      )}
    </section>
  );
};

export default LeaveYearPlanSummary;
