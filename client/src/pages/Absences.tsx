import { compareUsersByLastName, formatUserName } from '../utils/userSorting';
import { getPolishHoliday } from '../utils/polishHolidays';
import { formatLeaveWorkdays } from '../utils/workSchedule';
import { isDateFilter, useSessionDate, useSessionState } from '../hooks/useSessionState';
import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ALL_REPORT_EMPLOYEES, createAbsenceReport, formatReportDays, formatReportDuration,
  formatReportHours, getReportEmployeeName, normalizeReportEmployeeSelection,
} from '../utils/absenceReport';
import type { ReportRequestStatus, ReportStatusFilter } from '../utils/absenceReport';
import { createAbsenceReportPdf } from '../utils/absenceReportPdf';
import { isAxiosError } from 'axios';
import MainLayout from '../components/layout/MainLayout';
import LeaveYearPlanSummary from '../components/absences/LeaveYearPlanSummary';
import ResetFiltersButton from '../components/common/ResetFiltersButton';
import {
  Calendar,
  CalendarDays,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Flag,
  Plus,
  X,
  Clock,
  Home,
  Plane,
  Heart,
  Loader2,
  MoreHorizontal,
  Save,
  Search,
  Users,
  ArrowUpDown,
  UsersRound,
  Stethoscope,
  FileText,
  Printer,
  RefreshCw,
  CheckCircle2,
} from 'lucide-react';
import { toast } from 'react-hot-toast';
import { useAuth } from '../contexts/AuthContext';
import ConfirmDialog from '../components/common/ConfirmDialog';
import * as timeApi from '../api/time.api';
import * as calendarApi from '../api/calendar.api';
import * as userApi from '../api/user.api';
import type { LeaveRequest, LeaveBalance, LeaveOverviewRow, LeaveYearOpeningPreview } from '../types/time.types';
import type { TeamAvailability } from '../api/calendar.api';

type LeaveType =
  | 'vacation' | 'personal' | 'sick_leave' | 'unpaid' | 'parental'
  | 'maternity' | 'paternity' | 'childcare_188' | 'care' | 'occasional' | 'occasional_hourly'
  | 'remote_work' | 'holiday_saturday' | 'other';

type RequestDateField = 'submitted' | 'absence';
type AbsenceTab = 'my' | 'pending' | 'calendar' | 'management' | 'all' | 'report';
type LeaveDateMode = 'range' | 'multiple';
type RequestPageSize = 10 | 30 | 50;

type RequestListState = {
  page?: number;
  pageSize?: RequestPageSize;
  search?: string;
  statusFilter?: 'all' | 'pending' | 'approved' | 'rejected' | 'cancelled';
  dateField?: RequestDateField;
  sortAsc?: boolean;
  dateFrom?: string;
  dateTo?: string;
  scrollY?: number;
};

function getDateKey(value: string | Date) {
  if (typeof value === 'string') {
    const dateMatch = value.match(/^\d{4}-\d{2}-\d{2}/);
    if (dateMatch) return dateMatch[0];
  }

  const date = new Date(value);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function getMondayOfWeek(value: Date) {
  const date = new Date(value);
  const day = date.getDay();
  const diff = day === 0 ? -6 : 1 - day;
  date.setDate(date.getDate() + diff);
  date.setHours(0, 0, 0, 0);
  return date;
}

function getMonthDateRange(value: Date) {
  const start = new Date(value.getFullYear(), value.getMonth(), 1);
  const end = new Date(value.getFullYear(), value.getMonth() + 1, 0);
  return {
    start: getDateKey(start),
    end: getDateKey(end),
  };
}

const ABSENCES_ACTIVE_TAB_KEY = 'erp:absences:active-tab';
const ABSENCES_REQUEST_LIST_STATE_KEY = 'erp:absences:request-list-state';
const absenceTabs: AbsenceTab[] = ['my', 'pending', 'calendar', 'management', 'all', 'report'];

const isAbsenceTab = (value: string | null): value is AbsenceTab =>
  Boolean(value && absenceTabs.includes(value as AbsenceTab));

// Tylko te typy odliczają dni z puli urlopowej
const DEDUCTING_TYPES: LeaveType[] = ['vacation', 'personal'];
const BLUE_LEAVE_COLOR = 'text-blue-600 bg-blue-50 dark:bg-blue-900/30 dark:text-blue-300';
const RED_LEAVE_COLOR = 'text-red-600 bg-red-50 dark:bg-red-900/30 dark:text-red-300';
const GRAY_LEAVE_COLOR = 'text-gray-600 bg-gray-100 dark:bg-gray-700 dark:text-gray-300';
const PINK_LEAVE_COLOR = 'text-rose-500 bg-rose-50 dark:bg-rose-900/20 dark:text-rose-300';
const PURPLE_LEAVE_COLOR = 'text-purple-600 bg-purple-50 dark:bg-purple-900/30 dark:text-purple-300';
const YELLOW_LEAVE_COLOR = 'text-yellow-700 bg-yellow-50 dark:bg-yellow-900/30 dark:text-yellow-300';
const ORANGE_LEAVE_COLOR = 'text-orange-600 bg-orange-50 dark:bg-orange-900/30 dark:text-orange-300';
const GREEN_LEAVE_COLOR = 'text-emerald-600 bg-emerald-50 dark:bg-emerald-900/30 dark:text-emerald-300';

const leaveTypeConfig: Record<LeaveType, { label: string; icon: React.ReactNode; color: string }> =
  {
    vacation: {
      label: 'Urlop wypoczynkowy',
      icon: <Plane className="w-4 h-4" />,
      color: BLUE_LEAVE_COLOR,
    },
    personal: {
      label: 'Urlop na żądanie',
      icon: <Calendar className="w-4 h-4" />,
      color: BLUE_LEAVE_COLOR,
    },
    sick_leave: {
      label: 'L4',
      icon: <Stethoscope className="w-4 h-4" />,
      color: RED_LEAVE_COLOR,
    },
    unpaid: {
      label: 'Urlop bezpłatny',
      icon: <MoreHorizontal className="w-4 h-4" />,
      color: GRAY_LEAVE_COLOR,
    },
    parental: {
      label: 'Urlop rodzicielski',
      icon: <Heart className="w-4 h-4" />,
      color: PINK_LEAVE_COLOR,
    },
    maternity: {
      label: 'Urlop macierzyński',
      icon: <Heart className="w-4 h-4" />,
      color: PINK_LEAVE_COLOR,
    },
    paternity: {
      label: 'Urlop ojcowski',
      icon: <Heart className="w-4 h-4" />,
      color: PINK_LEAVE_COLOR,
    },
    childcare_188: {
      label: 'Opieka nad dzieckiem z art. 188 KP',
      icon: <UsersRound className="w-4 h-4" />,
      color: YELLOW_LEAVE_COLOR,
    },
    care: {
      label: 'Urlop opiekuńczy',
      icon: <Heart className="w-4 h-4" />,
      color: PINK_LEAVE_COLOR,
    },
    occasional: {
      label: 'Urlop okolicznościowy',
      icon: <Calendar className="w-4 h-4" />,
      color: ORANGE_LEAVE_COLOR,
    },
    occasional_hourly: {
      label: 'Urlop okolicznościowy',
      icon: <Calendar className="w-4 h-4" />,
      color: ORANGE_LEAVE_COLOR,
    },
    remote_work: {
      label: 'Praca zdalna',
      icon: <Home className="w-4 h-4" />,
      color: PURPLE_LEAVE_COLOR,
    },
    holiday_saturday: {
      label: 'Dzień wolny za święto w sobotę',
      icon: <Calendar className="w-4 h-4" />,
      color: GREEN_LEAVE_COLOR,
    },
    other: {
      label: 'Inne',
      icon: <MoreHorizontal className="w-4 h-4" />,
      color: GRAY_LEAVE_COLOR,
    },
  };

type CalendarRequestStatus = 'pending' | 'approved' | 'rejected' | 'cancelled';

const normalizeText = (value: string) =>
  value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

const getLeaveTypeFromText = (value?: string | null): LeaveType | null => {
  if (!value) return null;
  const text = normalizeText(value);

  if (text.includes('praca zdalna')) return 'remote_work';
  if (text.includes('na zadanie')) return 'personal';
  if (text.includes('wypoczynkowy')) return 'vacation';
  if (text.includes('l4') || text.includes('lekarskie')) return 'sick_leave';
  if (text.includes('bezplatny')) return 'unpaid';
  if (text.includes('rodzicielski')) return 'parental';
  if (text.includes('macierzynski')) return 'maternity';
  if (text.includes('ojcowski')) return 'paternity';
  if (text.includes('dzieckiem') || text.includes('14 lat')) return 'childcare_188';
  if (text.includes('opiekunczy')) return 'care';
  if (text.includes('okolicznosciowy')) return 'occasional';
  if (text.includes('swieto') || text.includes('sobote')) return 'holiday_saturday';
  if (text.includes('inne')) return 'other';

  return null;
};

const getCalendarEventLeaveType = (event: calendarApi.CalendarEvent): LeaveType => {
  const rawType =
    event.details?.leaveType ||
    event.details?.leave_type ||
    event.details?.type ||
    (event as any).leaveType ||
    (event as any).leave_type;

  if (rawType && Object.prototype.hasOwnProperty.call(leaveTypeConfig, rawType)) {
    return rawType as LeaveType;
  }

  const detailsText = typeof event.details === 'string'
    ? event.details
    : [event.details?.label, event.details?.name, event.details?.reason].filter(Boolean).join(' ');

  return getLeaveTypeFromText(`${event.title || ''} ${detailsText}`) || 'other';
};

const normalizeCalendarStatus = (status?: string | null): CalendarRequestStatus => {
  if (status === 'pending' || status === 'approved' || status === 'rejected' || status === 'cancelled') {
    return status;
  }

  return 'approved';
};

const Absences = () => {
  const { user, refreshToken } = useAuth();
  const viewKey = `erp:view:absences:${user?.id || 'current-user'}`;
  const navigate = useNavigate();
  const calendarTopScrollRef = useRef<HTMLDivElement | null>(null);
  const calendarTableScrollRef = useRef<HTMLDivElement | null>(null);
  const reportTypesRef = useRef<HTMLDetailsElement | null>(null);
  const reportEmployeesRef = useRef<HTMLDetailsElement | null>(null);
  const reportStatusesRef = useRef<HTMLDetailsElement | null>(null);
  const managementLoadIdRef = useRef(0);
  const currentLeaveYear = Number(new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Warsaw', year: 'numeric',
  }).format(new Date()));
  const [managementYear, setManagementYear] = useSessionState(
    `${viewKey}:managementYear`, currentLeaveYear,
    value => typeof value === 'number' && Number.isInteger(value) && value >= 2026 && value <= currentLeaveYear + 1
  );
  const [managementOpening, setManagementOpening] = useState<LeaveYearOpeningPreview | null>(null);
  const [showOpeningConfirm, setShowOpeningConfirm] = useState(false);
  const [isConfirmingOpening, setIsConfirmingOpening] = useState(false);
  const isFutureLeavePlan = managementYear >= 2027 && managementOpening?.status !== 'opened';
  const isHistoricalLeaveYear = managementYear < currentLeaveYear && !isFutureLeavePlan;
  const canManageLeavePlans = ['admin', 'kadry'].includes(user?.role || '');
  const canReviewLeave = ['admin', 'kierownik', 'kadry', 'szef'].includes(user?.role || '');
  const canViewAllAbsences = ['admin', 'kadry'].includes(user?.role || '');
  const canViewTeamWorkHours = ['admin', 'kadry', 'szef', 'kierownik'].includes(user?.role || '');
  // Merged "Wszystkie nieobecności" tab (view + approve/reject) — boss included
  const canManageAbsences = ['admin', 'kadry', 'szef'].includes(user?.role || '');
  const activeTabStorageKey = `${ABSENCES_ACTIVE_TAB_KEY}:${user?.id || 'current-user'}`;
  const requestListStateStorageKey = `${ABSENCES_REQUEST_LIST_STATE_KEY}:${user?.id || 'current-user'}`;
  const hasMountedRequestFiltersRef = useRef(false);
  const hasMountedRequestPersistenceRef = useRef(false);
  const hasRestoredRequestScrollRef = useRef(false);

  const getStoredRequestListState = (): RequestListState => {
    try {
      const rawState = sessionStorage.getItem(requestListStateStorageKey);
      return rawState ? JSON.parse(rawState) : {};
    } catch {
      return {};
    }
  };

  const canOpenAbsenceTab = (tab: AbsenceTab) => {
    if (tab === 'pending') return false; // merged into "Wszystkie nieobecności"
    if (tab === 'management') return canManageLeavePlans;
    if (tab === 'all') return canManageAbsences;
    if (tab === 'report') return canViewAllAbsences;
    return true;
  };

  const [leaveRequests, setLeaveRequests] = useState<LeaveRequest[]>([]);
  const [pendingRequests, setPendingRequests] = useState<LeaveRequest[]>([]);
  const [balance, setBalance] = useState<LeaveBalance | null>(null);
  const [balanceError, setBalanceError] = useState('');
  const [yearPlanRefreshKey, setYearPlanRefreshKey] = useState(0);
  const [showNextYearPlan, setShowNextYearPlan] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [activeTab, setActiveTab] = useState<AbsenceTab>(() => {
    const storedTab = sessionStorage.getItem(activeTabStorageKey);
    return isAbsenceTab(storedTab) && canOpenAbsenceTab(storedTab) ? storedTab : 'my';
  });
  const [reportEmployees, setReportEmployees] = useSessionState<string | string[]>(
    `${viewKey}:reportUser`, ALL_REPORT_EMPLOYEES,
    value => typeof value === 'string' || (Array.isArray(value)
      && value.every(id => typeof id === 'string' && id.length > 0 && id !== ALL_REPORT_EMPLOYEES)),
  );
  const [reportEmployeeSearch, setReportEmployeeSearch] = useState('');
  const [reportDateFrom, setReportDateFrom] = useSessionState(`${viewKey}:reportFrom`, () => getMonthDateRange(new Date()).start, isDateFilter);
  const [reportDateTo, setReportDateTo] = useSessionState(`${viewKey}:reportTo`, () => getMonthDateRange(new Date()).end, isDateFilter);
  const [reportLeaveTypes, setReportLeaveTypes] = useState<'all' | LeaveType[]>('all');
  const [reportStatusFilter, setReportStatusFilter] = useState<ReportStatusFilter>(['approved']);
  const [reportIncludeReason, setReportIncludeReason] = useState(true);
  const [reportPage, setReportPage] = useState(1);
  const [reportPageSize, setReportPageSize] = useSessionState(`${viewKey}:reportPageSize`, 10,
    value => typeof value === 'number' && [10, 30, 50].includes(value));
  const [reportError, setReportError] = useState('');
  const [reportRefreshKey, setReportRefreshKey] = useState(0);
  const [allRequests, setAllRequests] = useState<LeaveRequest[]>([]);
  const [allLoading, setAllLoading] = useState(false);
  const [allSearch, setAllSearch] = useState('');
  const [allSortAsc, setAllSortAsc] = useState(false);
  const [allDateFrom, setAllDateFrom] = useSessionState(`${viewKey}:allFrom`, '', isDateFilter);
  const [allDateTo, setAllDateTo] = useSessionState(`${viewKey}:allTo`, '', isDateFilter);
  const [requestPage, setRequestPage] = useState(() => getStoredRequestListState().page || 1);
  const [requestPageSize, setRequestPageSize] = useState<RequestPageSize>(() => getStoredRequestListState().pageSize || 10);
  const [requestSearch, setRequestSearch] = useState(() => getStoredRequestListState().search || '');
  const [requestStatusFilter, setRequestStatusFilter] = useState<'all' | 'pending' | 'approved' | 'rejected' | 'cancelled'>(() =>
    getStoredRequestListState().statusFilter || 'all'
  );
  const [requestDateField, setRequestDateField] = useState<RequestDateField>(() =>
    getStoredRequestListState().dateField || 'absence'
  );
  const [requestSortAsc, setRequestSortAsc] = useState(() => getStoredRequestListState().sortAsc || false);
  const [requestDateFrom, setRequestDateFrom] = useState(() => getStoredRequestListState().dateFrom || '');
  const [requestDateTo, setRequestDateTo] = useState(() => getStoredRequestListState().dateTo || '');

  // Calendar tab state
  const [calendarDate, setCalendarDate] = useSessionDate(`${viewKey}:calendarDate`, () => getMondayOfWeek(new Date()));
  const [calendarDays, setCalendarDays] = useSessionState(`${viewKey}:calendarDays`, 7, value => typeof value === 'number' && [7, 14, 30].includes(value));
  const [showCalendarWeekends, setShowCalendarWeekends] = useSessionState(`${viewKey}:calendarWeekends`, true, value => typeof value === 'boolean');
  const [availability, setAvailability] = useState<TeamAvailability[]>([]);
  // All team leave requests (approved + pending) for the calendar — visible to everyone
  const [calendarLeaves, setCalendarLeaves] = useState<LeaveRequest[]>([]);
  const [calendarLoading, setCalendarLoading] = useState(false);
  const [overviewRows, setOverviewRows] = useState<LeaveOverviewRow[]>([]);
  const [managementSearch, setManagementSearch] = useState('');
  const [isManagementLoading, setIsManagementLoading] = useState(false);
  const [savingLeaveDaysUserId, setSavingLeaveDaysUserId] = useState<string | null>(null);
  const [carriedDrafts, setCarriedDrafts] = useState<Record<string, string>>({});
  const [annualDrafts, setAnnualDrafts] = useState<Record<string, string>>({});
  const [usedDrafts, setUsedDrafts] = useState<Record<string, string>>({});
  const [remoteDrafts, setRemoteDrafts] = useState<Record<string, string>>({});
  const [remoteUsedDrafts, setRemoteUsedDrafts] = useState<Record<string, string>>({});
  const [etatDrafts, setEtatDrafts] = useState<Record<string, string>>({});
  const [managementError, setManagementError] = useState('');
  const [managementSuccess, setManagementSuccess] = useState('');

  const [oneDayLeave, setOneDayLeave] = useState(false);
  const [leaveDateMode, setLeaveDateMode] = useState<LeaveDateMode>('range');
  const [multipleDateDraft, setMultipleDateDraft] = useState('');
  const [selectedLeaveDates, setSelectedLeaveDates] = useState<string[]>([]);
  const [isSubmittingLeave, setIsSubmittingLeave] = useState(false);
  const [cancelId, setCancelId] = useState<string | null>(null);
  const [formData, setFormData] = useState({
    leave_type: 'vacation' as LeaveType,
    start_date: '',
    end_date: '',
    start_time: '',
    end_time: '',
    reason: '',
  });
  const isHourlyForm = formData.leave_type === 'occasional_hourly';
  const [formUserId, setFormUserId] = useState('');
  const [directoryUsers, setDirectoryUsers] = useState<{ id: string; first_name: string; last_name: string; email: string }[]>([]);

  const loadLeaveOverview = useCallback(async () => {
    const loadId = ++managementLoadIdRef.current;
    try {
      setIsManagementLoading(true);
      setManagementError('');
      const opening = managementYear >= 2027 ? await timeApi.getLeaveYearOpening(managementYear) : null;
      const rows = opening ? opening.rows : await timeApi.getLeaveOverview(managementYear);
      if (loadId !== managementLoadIdRef.current) return;
      setManagementOpening(opening);
      setOverviewRows(rows);
      setCarriedDrafts(Object.fromEntries(rows.map(r => [r.id, String(r.carriedOver)])));
      setAnnualDrafts(Object.fromEntries(rows.map(r => [r.id, String(r.annualLeave)])));
      setUsedDrafts(Object.fromEntries(rows.map(r => [r.id, String(r.usedBaseline)])));
      setRemoteDrafts(Object.fromEntries(rows.map(r => [r.id, String(r.remoteAllowance)])));
      setRemoteUsedDrafts(Object.fromEntries(rows.map(r => [r.id, String(r.remoteUsedBaseline)])));
      setEtatDrafts(Object.fromEntries(rows.map(r => [r.id, r.employmentFraction ?? ''])));
    } catch (error) {
      if (loadId !== managementLoadIdRef.current) return;
      setManagementError(isAxiosError(error) ? error.response?.data?.message || 'Nie udało się pobrać planów urlopowych.' : 'Nie udało się pobrać planów urlopowych.');
      setOverviewRows([]);
    } finally {
      if (loadId === managementLoadIdRef.current) setIsManagementLoading(false);
    }
  }, [managementYear]);

  useEffect(() => {
    const handleOutsideClick = (event: PointerEvent) => {
      for (const dropdown of [reportTypesRef.current, reportEmployeesRef.current, reportStatusesRef.current]) {
        if (dropdown && event.target instanceof Node && !dropdown.contains(event.target)) {
          dropdown.open = false;
        }
      }
    };

    document.addEventListener('pointerdown', handleOutsideClick);
    return () => document.removeEventListener('pointerdown', handleOutsideClick);
  }, []);

  const saveRequestListState = (scrollY = window.scrollY) => {
    const state: RequestListState = {
      page: requestPage,
      pageSize: requestPageSize,
      search: requestSearch,
      statusFilter: requestStatusFilter,
      dateField: requestDateField,
      sortAsc: requestSortAsc,
      dateFrom: requestDateFrom,
      dateTo: requestDateTo,
      scrollY,
    };

    sessionStorage.setItem(requestListStateStorageKey, JSON.stringify(state));
  };

  useEffect(() => {
    if (!canOpenAbsenceTab(activeTab)) {
      setActiveTab('my');
      return;
    }

    sessionStorage.setItem(activeTabStorageKey, activeTab);
  }, [activeTab, activeTabStorageKey, canManageLeavePlans, canReviewLeave, canViewAllAbsences]);

  useEffect(() => {
    loadData();
  }, [activeTab]);

  useEffect(() => {
    if (activeTab === 'calendar') loadCalendar();
  }, [activeTab, calendarDate, calendarDays]);

  useEffect(() => {
    if (activeTab === 'management' && canManageLeavePlans) {
      loadLeaveOverview();
    }
    return () => { managementLoadIdRef.current += 1; };
  }, [activeTab, canManageLeavePlans, loadLeaveOverview]);

  useEffect(() => {
    if (activeTab === 'all' && canManageAbsences) {
      setAllLoading(true);
      timeApi.getAllLeaveRequests()
        .then(setAllRequests)
        .catch(() => setAllRequests([]))
        .finally(() => setAllLoading(false));
    }
  }, [activeTab, canManageAbsences]);

  useEffect(() => {
    if (activeTab === 'report' && canViewAllAbsences) {
      let current = true;
      setAllLoading(true);
      setReportError('');
      timeApi.getAllLeaveRequests()
        .then(requests => { if (current) setAllRequests(requests); })
        .catch(() => {
          if (current) {
            setAllRequests([]);
            setReportError('Nie udało się pobrać danych raportu. Spróbuj ponownie.');
          }
        })
        .finally(() => { if (current) setAllLoading(false); });
      return () => { current = false; };
    }
  }, [activeTab, canViewAllAbsences, reportRefreshKey]);

  useEffect(() => {
    setReportPage(1);
  }, [reportEmployees, reportDateFrom, reportDateTo, reportLeaveTypes, reportStatusFilter, reportPageSize]);

  useEffect(() => {
    if (canViewAllAbsences && directoryUsers.length === 0) {
      userApi.getDirectory()
        .then(u => setDirectoryUsers(u as any))
        .catch(() => {});
    }
  }, [canViewAllAbsences]);

  useEffect(() => {
    if (!hasMountedRequestFiltersRef.current) {
      hasMountedRequestFiltersRef.current = true;
      return;
    }

    setRequestPage(1);
  }, [
    activeTab,
    requestPageSize,
    requestSearch,
    requestStatusFilter,
    requestDateField,
    requestSortAsc,
    requestDateFrom,
    requestDateTo,
  ]);

  useEffect(() => {
    if (!hasMountedRequestPersistenceRef.current) {
      hasMountedRequestPersistenceRef.current = true;
      return;
    }

    saveRequestListState();
  }, [
    requestPage,
    requestPageSize,
    requestSearch,
    requestStatusFilter,
    requestDateField,
    requestSortAsc,
    requestDateFrom,
    requestDateTo,
  ]);

  const handleAllocationDraftChange = (
    employeeId: string,
    field: 'carried' | 'annual' | 'used' | 'remote' | 'remoteUsed' | 'etat',
    value: string
  ) => {
    const setter =
      field === 'carried' ? setCarriedDrafts
      : field === 'annual' ? setAnnualDrafts
      : field === 'used' ? setUsedDrafts
      : field === 'remote' ? setRemoteDrafts
      : field === 'remoteUsed' ? setRemoteUsedDrafts
      : setEtatDrafts;
    setter(prev => ({ ...prev, [employeeId]: value }));
    setManagementError('');
    setManagementSuccess('');
  };

  const handleSaveAllocation = async (row: LeaveOverviewRow) => {
    if (isManagementLoading || savingLeaveDaysUserId || isHistoricalLeaveYear || row.year !== managementYear) return;
    const carriedOverDays = Number(carriedDrafts[row.id]);
    const annualLeaveDays = Number(annualDrafts[row.id]);
    const usedLeaveDays = Number(usedDrafts[row.id]);
    const remoteWorkDays = Number(remoteDrafts[row.id]);
    const usedRemoteDays = Number(remoteUsedDrafts[row.id]);
    const employmentFraction = (etatDrafts[row.id] ?? '').trim();

    const invalid = (v: number) => !Number.isFinite(v) || v < 0 || v > 366;
    if ([carriedOverDays, annualLeaveDays, usedLeaveDays, remoteWorkDays, usedRemoteDays].some(invalid)
      || !annualDrafts[row.id]?.trim() || !remoteDrafts[row.id]?.trim()) {
      setManagementError('Podaj poprawne wartości z zakresu 0–366 dni.');
      setManagementSuccess('');
      return;
    }

    try {
      setSavingLeaveDaysUserId(row.id);
      setManagementError('');
      setManagementSuccess('');
      if (isFutureLeavePlan) {
        await timeApi.saveLeaveYearPlan(row.id, { year: managementYear, annualLeaveDays });
        const opening = await timeApi.getLeaveYearOpening(managementYear);
        setManagementOpening(opening);
        setOverviewRows(opening.rows);
        if (row.id === user?.id) setYearPlanRefreshKey(value => value + 1);
        setManagementSuccess(`Zapisano plan na ${managementYear} rok dla ${formatUserName(row)}.`);
        return;
      }
      await timeApi.updateLeaveAllocation(row.id, {
        year: row.year,
        annualLeaveDays, carriedOverDays, usedLeaveDays,
        remoteWorkDays, usedRemoteDays,
        employmentFraction: employmentFraction || null,
      });

      await loadLeaveOverview();
      await loadData();
      setYearPlanRefreshKey(value => value + 1);
      if (row.id === user?.id) await refreshToken();
      setManagementSuccess(`Zapisano plan dla ${formatUserName(row)}.`);
    } catch (error) {
      setManagementError(isAxiosError(error) ? error.response?.data?.message || 'Nie udało się zapisać planu urlopowego.' : 'Nie udało się zapisać planu urlopowego.');
    } finally {
      setSavingLeaveDaysUserId(null);
    }
  };

  const handleConfirmYearOpening = async () => {
    if (!managementOpening || isConfirmingOpening) return;
    try {
      setIsConfirmingOpening(true);
      setManagementError('');
      const result = await timeApi.confirmLeaveYearOpening(managementOpening.year, managementOpening.fingerprint);
      setManagementOpening(result);
      setOverviewRows(result.rows);
      setYearPlanRefreshKey(value => value + 1);
      setManagementSuccess(result.status === 'opened'
        ? `Otwarto rok ${result.year}. Bilans ${result.sourceYear} zachowano w historii.`
        : `Przygotowanie ${result.year} zatwierdzone. Otwarcie nastąpi najwcześniej 1 stycznia ${result.year}.`);
      setShowOpeningConfirm(false);
      if (result.status === 'opened') {
        await loadLeaveOverview();
        await loadData();
      }
    } catch (error) {
      setManagementError(isAxiosError(error) ? error.response?.data?.message || 'Nie udało się zatwierdzić otwarcia.' : 'Nie udało się zatwierdzić otwarcia.');
      setShowOpeningConfirm(false);
    } finally {
      setIsConfirmingOpening(false);
    }
  };

  const loadCalendar = async () => {
    setCalendarLoading(true);
    try {
      const start = new Date(calendarDate);
      start.setHours(0, 0, 0, 0);
      const end = new Date(calendarDate);
      end.setDate(end.getDate() + calendarDays - 1);
      end.setHours(23, 59, 59, 999);
      const [data, events] = await Promise.all([
        calendarApi.getTeamAvailability(start.toISOString(), end.toISOString()),
        calendarApi.getTeamCalendarEvents(start.toISOString(), end.toISOString()),
      ]);
      setAvailability(data);
      // Map team leave events (approved + pending) to LeaveRequest shape for the overlay
      const leaves = events
        .filter(e => e.type === 'leave')
        .map(e => ({
          id: e.id,
          user_id: e.userId,
          start_date: e.start,
          end_date: e.end || e.start,
          leave_type: getCalendarEventLeaveType(e),
          status: normalizeCalendarStatus(e.status),
        })) as unknown as LeaveRequest[];
      setCalendarLeaves(leaves);
    } catch {
      setAvailability([]);
      setCalendarLeaves([]);
    } finally {
      setCalendarLoading(false);
    }
  };

  const calStatusColor = (s: string) =>
    s === 'working'
      ? 'bg-emerald-100 text-emerald-800 border-emerald-200 dark:border-emerald-800 dark:bg-emerald-900/30 dark:text-emerald-300'
      : s === 'remote'
        ? 'bg-purple-100 text-purple-800 border-purple-200 dark:border-purple-800 dark:bg-purple-900/30 dark:text-purple-300'
        : s === 'on_leave'
          ? 'bg-orange-100 text-orange-800 border-orange-200 dark:border-orange-800 dark:bg-orange-900/30 dark:text-orange-300'
          : 'bg-gray-100 text-gray-500 border-gray-200 dark:border-gray-700 dark:bg-gray-800/60 dark:text-gray-400';

  const calStatusIcon = (s: string) =>
    s === 'working'
      ? <Clock className="h-4 w-4" />
      : s === 'remote'
        ? <Home className="h-4 w-4" />
        : s === 'on_leave'
          ? <Plane className="h-4 w-4" />
          : <X className="h-4 w-4" />;
  const calStatusText = (s: string) =>
    s === 'working' ? 'W pracy' : s === 'remote' ? 'Zdalna' : s === 'on_leave' ? 'Urlop' : 'Brak';

  const getCalendarRequestIcon = (request: LeaveRequest) => {
    const config = leaveTypeConfig[request.leave_type as LeaveType];
    if (config?.icon) return config.icon;
    return calStatusIcon(request.leave_type === 'remote_work' ? 'remote' : 'on_leave');
  };

  const getCalendarRequestStatusLabel = (status: string) => {
    if (status === 'pending') return 'oczekuje';
    if (status === 'approved') return 'zatwierdzone';
    if (status === 'rejected') return 'odrzucone';
    if (status === 'cancelled') return 'anulowane';
    return status;
  };

  const getCalendarRequestStatusClass = (status: string) => {
    if (status === 'pending') return 'text-amber-700 dark:text-amber-300';
    if (status === 'approved') return 'text-emerald-700 dark:text-emerald-300';
    if (status === 'rejected') return 'text-red-700 dark:text-red-300';
    if (status === 'cancelled') return 'text-gray-500 dark:text-gray-400';
    return 'text-gray-500 dark:text-gray-400';
  };

  const isFinishedWorkTimeDetails = (details?: string) =>
    Boolean(details?.trim().match(/^\d{1,2}:\d{2}\s*-\s*\d{1,2}:\d{2}$/));

  const formatCalendarWorkDetails = (details?: string) =>
    details?.replace(/^W pracy od\b/, 'Pracuje od') || '';

  // Everyone sees the whole team's leaves in the calendar — including unapproved
  // (pending) ones, just like admins. Own requests are merged in for completeness.
  const calendarLeaveRequests = Array.from(
    new Map(
      [
        ...calendarLeaves,
        ...leaveRequests,
      ].map(request => [request.id, request])
    ).values()
  );

  const getCalendarLeaveRequest = (userId: string, date: string) =>
    calendarLeaveRequests.find(request =>
      request.user_id === userId &&
      getDateKey(request.start_date) <= date &&
      getDateKey(request.end_date) >= date &&
      !(isWeekendDate(date) && request.leave_type !== 'remote_work')
    );

  const formatCalDate = (d: string) =>
    new Date(d).toLocaleDateString('pl-PL', { weekday: 'short', day: 'numeric', month: 'short' });

  const formatCalendarRange = () => {
    const start = new Date(calendarDate);
    const end = new Date(calendarDate);
    end.setDate(end.getDate() + calendarDays - 1);

    const sameYear = start.getFullYear() === end.getFullYear();
    const sameMonth = sameYear && start.getMonth() === end.getMonth();
    const startFormat: Intl.DateTimeFormatOptions = sameMonth
      ? { day: 'numeric' }
      : sameYear
        ? { day: 'numeric', month: 'long' }
        : { day: 'numeric', month: 'long', year: 'numeric' };
    const endFormat: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'long', year: 'numeric' };

    return `${start.toLocaleDateString('pl-PL', startFormat)} - ${end.toLocaleDateString('pl-PL', endFormat)}`;
  };

  const isWeekendDate = (date: string) => {
    const day = new Date(`${getDateKey(date)}T00:00:00`).getDay();
    return day === 0 || day === 6;
  };

  const visibleAvailability = showCalendarWeekends
    ? availability
    : availability.filter(day => !isWeekendDate(day.date));
  const todayCalendarDate = getDateKey(new Date());
  const calendarNeedsHorizontalScroll = visibleAvailability.length > 7;
  const calendarScrollWidth = calendarNeedsHorizontalScroll
    ? 180 + visibleAvailability.length * 112
    : undefined;

  const syncCalendarScroll = (source: 'top' | 'table') => {
    const top = calendarTopScrollRef.current;
    const table = calendarTableScrollRef.current;
    if (!top || !table) return;

    if (source === 'top') {
      table.scrollLeft = top.scrollLeft;
    } else {
      top.scrollLeft = table.scrollLeft;
    }
  };

  const loadData = async () => {
    try {
      setIsLoading(true);
      const [requests, leaveBalance] = await Promise.all([
        timeApi.getUserLeaveRequests(),
        timeApi.getUserLeaveBalance()
          .then(value => { setBalanceError(''); return value; })
          .catch((error: unknown) => {
            setBalanceError(isAxiosError(error) ? error.response?.data?.message || 'Nie udało się pobrać salda urlopu.' : 'Nie udało się pobrać salda urlopu.');
            return null;
          }),
      ]);
      setLeaveRequests(requests);
      setBalance(leaveBalance);

      if (['admin', 'kierownik', 'kadry', 'szef'].includes(user?.role || '')) {
        const manageable = await timeApi.getManageableLeaveRequests();
        setPendingRequests(manageable);
      }
    } catch (error) {
      console.error('Failed to load leave data:', error);
    } finally {
      setIsLoading(false);
    }
  };

  const refreshLeaveViews = async () => {
    await loadData();
    setYearPlanRefreshKey(value => value + 1);

    if (canViewAllAbsences) {
      timeApi.getAllLeaveRequests()
        .then(setAllRequests)
        .catch(() => setAllRequests([]));
    }

    if (activeTab === 'calendar') {
      await loadCalendar();
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    const isHourly = formData.leave_type === 'occasional_hourly';

    if (isHourly && (!formData.start_date || !formData.start_time || !formData.end_time)) {
      toast.error('Podaj dzień oraz godziny od i do');
      return;
    }
    if (isHourly && formData.end_time <= formData.start_time) {
      toast.error('Godzina „do" musi być po „od"');
      return;
    }

    if (!isHourly && leaveDateMode === 'multiple' && selectedLeaveDates.length === 0) {
      toast.error('Dodaj przynajmniej jeden dzień nieobecności');
      return;
    }

    setIsSubmittingLeave(true);

    try {
      if (isHourly) {
        await timeApi.createLeaveRequest({
          leaveType: formData.leave_type as any,
          startDate: formData.start_date,
          endDate: formData.start_date,
          startTime: formData.start_time,
          endTime: formData.end_time,
          reason: formData.reason,
          ...(canViewAllAbsences && formUserId ? { userId: formUserId } : {}),
        });
        toast.success('Wniosek został złożony');
      } else if (leaveDateMode === 'multiple') {
        const results = await Promise.allSettled(
          selectedLeaveDates.map(date =>
            timeApi.createLeaveRequest({
              leaveType: formData.leave_type as any,
              startDate: date,
              endDate: date,
              reason: formData.reason,
              ...(canViewAllAbsences && formUserId ? { userId: formUserId } : {}),
            }),
          ),
        );
        const failedDates = selectedLeaveDates.filter((_, index) => results[index].status === 'rejected');
        const createdCount = results.length - failedDates.length;

        if (failedDates.length > 0) {
          setSelectedLeaveDates(failedDates);
          if (createdCount > 0) {
            toast.error(`Utworzono ${createdCount} wniosków. Nie udało się zapisać ${failedDates.length}.`);
            await refreshLeaveViews();
          } else {
            const firstError = results.find(result => result.status === 'rejected');
            const message = firstError?.status === 'rejected'
              ? firstError.reason?.response?.data?.message
              : null;
            toast.error(message || 'Nie udało się utworzyć wniosków');
          }
          return;
        }

        toast.success(`Utworzono ${createdCount} ${createdCount === 1 ? 'wniosek' : 'wnioski'}`);
      } else {
        await timeApi.createLeaveRequest({
          leaveType: formData.leave_type as any,
          startDate: formData.start_date,
          endDate: oneDayLeave ? formData.start_date : formData.end_date,
          reason: formData.reason,
          ...(canViewAllAbsences && formUserId ? { userId: formUserId } : {}),
        });
        toast.success('Wniosek został złożony');
      }

      setShowForm(false);
      setOneDayLeave(false);
      setLeaveDateMode('range');
      setMultipleDateDraft('');
      setSelectedLeaveDates([]);
      setFormData({ leave_type: 'vacation', start_date: '', end_date: '', start_time: '', end_time: '', reason: '' });
      setFormUserId('');
      await refreshLeaveViews();
    } catch (error: any) {
      toast.error(error.response?.data?.message || 'Nie udało się utworzyć wniosku');
    } finally {
      setIsSubmittingLeave(false);
    }
  };

  const addSelectedLeaveDate = () => {
    if (!multipleDateDraft) {
      toast.error('Wybierz datę');
      return;
    }

    if (selectedLeaveDates.includes(multipleDateDraft)) {
      toast.error('Ten dzień jest już dodany');
      return;
    }

    setSelectedLeaveDates(currentDates =>
      [...currentDates, multipleDateDraft].sort((firstDate, secondDate) =>
        firstDate.localeCompare(secondDate),
      ),
    );
    setMultipleDateDraft('');
  };

  const formatSelectedLeaveDate = (date: string) =>
    new Date(`${date}T00:00:00`).toLocaleDateString('pl-PL', {
      weekday: 'short',
      day: '2-digit',
      month: 'long',
      year: 'numeric',
    });

  const formatDaysLabel = (days: number | string) => {
    const numericDays = Number(days);
    const formattedDays = Number.isInteger(numericDays)
      ? numericDays.toString()
      : numericDays.toLocaleString('pl-PL', { maximumFractionDigits: 2 });

    return numericDays === 1 ? `${formattedDays} dzień` : `${formattedDays} dni`;
  };

  // Hourly leave shows hours + time window; everything else shows days.
  const formatLeaveDuration = (req: LeaveRequest) => {
    if (req.leave_type === 'occasional_hourly') {
      const h = req.hours != null ? Number(req.hours) : null;
      const hLabel = h != null ? `${h.toLocaleString('pl-PL', { maximumFractionDigits: 2 })} h` : '';
      const window = req.start_time && req.end_time ? ` (${req.start_time}–${req.end_time})` : '';
      return `${hLabel}${window}`.trim() || formatDaysLabel(req.total_days);
    }
    return formatDaysLabel(req.total_days);
  };

  const getLeaveRequestCountLabel = (count: number) => {
    if (count === 1) return '1 wniosek';
    if (count % 10 >= 2 && count % 10 <= 4 && (count % 100 < 12 || count % 100 > 14)) {
      return `${count} wnioski`;
    }
    return `${count} wniosków`;
  };

  const handleApprove = async (requestId: string) => {
    try {
      await timeApi.approveLeaveRequest(requestId);
      toast.success('Wniosek zatwierdzony');
      refreshLeaveViews();
    } catch (error: any) {
      toast.error(error.response?.data?.message || 'Nie udało się zatwierdzić wniosku');
    }
  };

  const handleReject = async (requestId: string) => {
    try {
      await timeApi.rejectLeaveRequest(requestId);
      toast.success('Wniosek odrzucony');
      refreshLeaveViews();
    } catch (error: any) {
      toast.error(error.response?.data?.message || 'Nie udało się odrzucić wniosku');
    }
  };

  const handleRevert = async (requestId: string) => {
    try {
      await timeApi.revertLeaveRequest(requestId);
      toast.success('Cofnięto do oczekujących');
      refreshLeaveViews();
    } catch (error: any) {
      toast.error(error.response?.data?.message || 'Nie udało się cofnąć wniosku');
    }
  };

  const handleAdminCancel = async () => {
    if (!cancelId) return;
    try {
      await timeApi.adminCancelLeaveRequest(cancelId);
      toast.success('Wniosek anulowany');
      refreshLeaveViews();
    } catch (error: any) {
      toast.error(error.response?.data?.message || 'Nie udało się anulować wniosku');
    } finally {
      setCancelId(null);
    }
  };

  const getStatusConfig = (status: string) => {
    const configs: Record<string, { label: string; classes: string }> = {
      pending: {
        label: 'Oczekujące',
        classes: 'bg-amber-100 dark:bg-amber-900/30 text-amber-700 dark:text-amber-400',
      },
      approved: {
        label: 'Zatwierdzone',
        classes: 'bg-emerald-100 dark:bg-emerald-900/30 text-emerald-700 dark:text-emerald-400',
      },
      rejected: {
        label: 'Odrzucone',
        classes: 'bg-red-100 dark:bg-red-900/30 text-red-700 dark:text-red-400',
      },
      cancelled: {
        label: 'Anulowane',
        classes: 'bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-400',
      },
    };
    return configs[status] || configs.cancelled;
  };

  const formatReportDate = (value?: string | null) => {
    if (!value) return '-';
    return new Date(value).toLocaleDateString('pl-PL', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    });
  };

  const reportLeaveTypeOptions = (Object.entries(leaveTypeConfig) as [LeaveType, typeof leaveTypeConfig[LeaveType]][])
    .filter(([type]) => type !== 'occasional_hourly');
  const selectedReportLeaveTypes = reportLeaveTypeOptions.filter(
    ([type]) => reportLeaveTypes === 'all' || reportLeaveTypes.includes(type)
  );
  const reportLeaveTypesLabel = reportLeaveTypes === 'all'
    ? 'Wszystkie rodzaje'
    : selectedReportLeaveTypes.map(([, config]) => config.label).join(', ') || 'Brak wybranych rodzajów';
  const reportLeaveTypesButtonLabel = reportLeaveTypes === 'all' || selectedReportLeaveTypes.length <= 1
    ? reportLeaveTypesLabel
    : `Wybrano rodzajów: ${selectedReportLeaveTypes.length}`;
  const toggleReportLeaveType = (type: LeaveType) => {
    setReportLeaveTypes(current => {
      const selected = current === 'all' ? reportLeaveTypeOptions.map(([value]) => value) : current;
      const next = selected.includes(type)
        ? selected.filter(value => value !== type)
        : [...selected, type];
      return next.length === reportLeaveTypeOptions.length ? 'all' : next;
    });
  };
  const reportEmployeeOptions = useMemo(() => {
    const employees = new Map(directoryUsers.map(employee => [employee.id, employee]));
    for (const request of allRequests) {
      if (request.user && !employees.has(request.user_id)) employees.set(request.user_id, request.user);
    }
    return [...employees.values()].sort(compareUsersByLastName);
  }, [directoryUsers, allRequests]);
  const reportScope = useMemo(() => normalizeReportEmployeeSelection(reportEmployees), [reportEmployees]);
  const isAllReportEmployees = reportScope === ALL_REPORT_EMPLOYEES;
  const isGroupedReport = isAllReportEmployees || reportScope.length > 1;
  const hasReportEmployees = isAllReportEmployees || reportScope.length > 0;
  const selectedReportUser = !isAllReportEmployees && reportScope.length === 1
    ? reportEmployeeOptions.find(employee => employee.id === reportScope[0]) : undefined;
  const reportEmployeeName = isAllReportEmployees ? 'Wszyscy pracownicy'
    : isGroupedReport ? `Wybrano pracowników: ${reportScope.length}`
      : !hasReportEmployees ? 'Wybierz pracowników'
        : selectedReportUser ? formatUserName(selectedReportUser) : 'Użytkownik usunięty';
  const reportEmployeeSearchTerms = reportEmployeeSearch.trim().toLocaleLowerCase('pl').split(/\s+/).filter(Boolean);
  const filteredReportEmployees = reportEmployeeOptions.filter(employee => {
    const name = `${formatUserName(employee)} ${employee.email || ''}`.toLocaleLowerCase('pl');
    return reportEmployeeSearchTerms.every(term => name.includes(term));
  });
  const toggleReportEmployee = (id: string) => {
    setReportEmployees(current => {
      const scope = normalizeReportEmployeeSelection(current);
      const selected = scope === ALL_REPORT_EMPLOYEES ? reportEmployeeOptions.map(employee => employee.id) : scope;
      return selected.includes(id) ? selected.filter(value => value !== id) : [...selected, id];
    });
  };
  const reportStatusOptions: { value: ReportRequestStatus; label: string }[] = [
    { value: 'pending', label: 'Oczekujące' },
    { value: 'approved', label: 'Zatwierdzone' },
    { value: 'rejected', label: 'Odrzucone' },
    { value: 'cancelled', label: 'Anulowane' },
  ];
  const selectedReportStatuses = reportStatusOptions.filter(
    option => reportStatusFilter === 'all' || reportStatusFilter.includes(option.value),
  );
  const reportStatusLabel = reportStatusFilter === 'all' ? 'Wszystkie statusy'
    : selectedReportStatuses.map(option => option.label).join(', ') || 'Brak wybranych statusów';
  const reportStatusButtonLabel = reportStatusFilter === 'all' || selectedReportStatuses.length <= 1
    ? reportStatusLabel : `Wybrano statusów: ${selectedReportStatuses.length}`;
  const toggleReportStatus = (status: ReportRequestStatus) => {
    setReportStatusFilter(current => {
      const selected = current === 'all' ? reportStatusOptions.map(option => option.value) : current;
      const next = selected.includes(status) ? selected.filter(value => value !== status) : [...selected, status];
      return next.length === reportStatusOptions.length ? 'all' : next;
    });
  };
  const absenceReport = useMemo(() => createAbsenceReport(allRequests, reportEmployeeOptions, {
    employeeIds: reportScope, dateFrom: reportDateFrom, dateTo: reportDateTo,
    leaveTypes: reportLeaveTypes, status: reportStatusFilter,
  }), [allRequests, reportEmployeeOptions, reportScope, reportDateFrom, reportDateTo, reportLeaveTypes, reportStatusFilter]);
  const reportItemCount = isGroupedReport ? absenceReport.employees.length : absenceReport.entries.length;
  const reportTotalPages = Math.max(1, Math.ceil(reportItemCount / reportPageSize));
  const currentReportPage = Math.min(reportPage, reportTotalPages);
  const reportStartIndex = (currentReportPage - 1) * reportPageSize;
  const reportEndIndex = Math.min(reportStartIndex + reportPageSize, reportItemCount);
  const paginatedReportEmployees = absenceReport.employees.slice(reportStartIndex, reportEndIndex);
  const paginatedReportEntries = absenceReport.entries.slice(reportStartIndex, reportEndIndex);

  const resetReportFilters = () => {
    const range = getMonthDateRange(new Date());
    setReportEmployees(ALL_REPORT_EMPLOYEES);
    setReportEmployeeSearch('');
    setReportDateFrom(range.start);
    setReportDateTo(range.end);
    setReportLeaveTypes('all');
    if (reportTypesRef.current) reportTypesRef.current.open = false;
    if (reportEmployeesRef.current) reportEmployeesRef.current.open = false;
    if (reportStatusesRef.current) reportStatusesRef.current.open = false;
    setReportStatusFilter(['approved']);
    setReportIncludeReason(true);
  };

  const resetRequestFilters = () => {
    setRequestDateFrom('');
    setRequestDateTo('');
    setRequestSearch('');
    setRequestStatusFilter('all');
    setRequestDateField('absence');
    setRequestSortAsc(false);
    setRequestPage(1);
  };

  const resetAllAbsenceFilters = () => {
    setAllDateFrom('');
    setAllDateTo('');
    setAllSearch('');
    setAllSortAsc(false);
  };

  const resetCalendarFilters = () => {
    setCalendarDate(getMondayOfWeek(new Date()));
    setCalendarDays(7);
    setShowCalendarWeekends(true);
  };

  const handleReportDateFromChange = (value: string) => {
    setReportDateFrom(value);

    if (!value.endsWith('-01')) return;

    setReportDateTo(getMonthDateRange(new Date(`${value}T00:00:00`)).end);
  };

  const handleDownloadLeaveReport = () => {
    if (!hasReportEmployees) {
      toast.error('Wybierz co najmniej jednego pracownika do raportu.');
      return;
    }
    if (allLoading || reportError) return;
    if (absenceReport.invalidRange) {
      toast.error('Data początkowa nie może być późniejsza niż końcowa.');
      return;
    }
    if (selectedReportLeaveTypes.length === 0) {
      toast.error('Wybierz co najmniej jeden rodzaj nieobecności.');
      return;
    }
    if (selectedReportStatuses.length === 0) {
      toast.error('Wybierz co najmniej jeden status wniosku.');
      return;
    }
    try {
      const { doc, fileName } = createAbsenceReportPdf(absenceReport, {
        employeeIds: reportScope, employeeName: reportEmployeeName,
        employeeEmail: selectedReportUser?.email, dateFrom: reportDateFrom, dateTo: reportDateTo,
        typesLabel: reportLeaveTypesLabel, statusLabel: reportStatusLabel,
        typeLabels: Object.fromEntries(Object.entries(leaveTypeConfig).map(([type, config]) => [type, config.label])),
        statusLabels: Object.fromEntries(reportStatusOptions.map(option => [option.value, option.label])),
        includeReason: reportIncludeReason,
      });
      doc.save(fileName);
    } catch {
      toast.error('Nie udało się wygenerować raportu PDF.');
    }
  };

  const hpd = balance?.hoursPerDay ?? 8;
  const fmtD = (v?: number) => (v == null ? '—' : new Intl.NumberFormat('pl-PL', { maximumFractionDigits: 3 }).format(v));
  const fmtHrs = (v?: number) => (v == null ? '' : formatReportHours(v * hpd));
  const pendingDeductingLeaveDays = leaveRequests
    .filter(request =>
      request.status === 'pending' &&
      DEDUCTING_TYPES.includes(request.leave_type as LeaveType)
    )
    .reduce((sum, request) => sum + Number(request.total_days || 0), 0);
  const pendingRemoteWorkDays = leaveRequests
    .filter(request => request.status === 'pending' && request.leave_type === 'remote_work')
    .reduce((sum, request) => sum + Number(request.total_days || 0), 0);
  const remainingAfterPending = balance
    ? Math.max(0, balance.remaining - (balance.pendingDays ?? pendingDeductingLeaveDays))
    : undefined;
  const remoteRemainingAfterPending = balance
    ? Math.max(0, balance.remoteRemaining - (balance.pendingRemoteDays ?? pendingRemoteWorkDays))
    : undefined;

  const balanceCards = [
    {
      label: `Urlop bieżący ${balance?.year || currentLeaveYear}`,
      showYearPlanToggle: true,
      value: formatLeaveWorkdays(balance?.annualLeave, hpd),
      hint: balance ? fmtHrs(balance.annualLeave) : undefined,
      icon: <Calendar className="h-5 w-5 text-blue-600" />,
      iconBg: 'bg-blue-50 dark:bg-blue-900/30',
      valueColor: 'text-blue-600',
    },
    {
      label: 'Urlop zaległy',
      value: formatLeaveWorkdays(balance?.carriedOver, hpd),
      hint: balance ? `${fmtHrs(balance.carriedOver)} · ${balance.carryoverSourceYear ? `bilans ${balance.carryoverSourceYear}` : 'z poprzednich lat'}` : undefined,
      icon: <CalendarDays className="h-5 w-5 text-amber-600" />,
      iconBg: 'bg-amber-50 dark:bg-amber-900/30',
      valueColor: 'text-amber-600',
    },
    {
      label: 'Wykorzystane dni',
      value: formatLeaveWorkdays(balance?.usedDays, hpd),
      hint: balance ? fmtHrs(balance.usedDays) : undefined,
      icon: <Clock className="h-5 w-5 text-[#F7941D]" />,
      iconBg: 'bg-[#F7941D]/10',
      valueColor: 'text-[#F7941D]',
    },
    {
      label: 'Pozostało dni',
      value: formatLeaveWorkdays(balance?.remaining, hpd),
      hint: balance?.annualRemaining != null
        ? `Bieżący: ${fmtD(balance.annualRemaining)} · zaległy: ${fmtD(balance.carriedOverRemaining)}`
        : balance ? fmtHrs(balance.remaining) : undefined,
      subHint: balance
        ? `Po uwzględnieniu oczekujących: ${formatLeaveWorkdays(remainingAfterPending, hpd)}${Number.isInteger(remainingAfterPending) ? ' dni' : ''} (${fmtHrs(remainingAfterPending)})`
        : undefined,
      icon: <Calendar className="h-5 w-5 text-emerald-600" />,
      iconBg: 'bg-emerald-50 dark:bg-emerald-900/30',
      valueColor: 'text-emerald-600',
    },
    {
      label: 'Praca zdalna — pozostało',
      value: fmtD(balance?.remoteRemaining),
      hint: balance
        ? `${fmtHrs(balance.remoteRemaining)} · ${fmtD(balance.remoteUsed)}/${fmtD(balance.remoteAllowance)} wyk. (${fmtD(balance.remoteUsedBaseline)} baza + ${fmtD(balance.remoteUsedRequests)} z wniosków)`
        : undefined,
      subHint: balance
        ? `Po uwzględnieniu oczekujących: ${fmtD(remoteRemainingAfterPending)} dni (${fmtHrs(remoteRemainingAfterPending)})`
        : undefined,
      icon: <Home className="h-5 w-5 text-purple-600" />,
      iconBg: 'bg-purple-50 dark:bg-purple-900/30',
      valueColor: 'text-purple-600',
    },
  ];

  const baseRequests = activeTab === 'pending' ? pendingRequests : leaveRequests;
  const normalizedRequestSearch = requestSearch.trim().toLowerCase();
  const currentRequests = baseRequests
    .filter(request => {
      const typeLabel = leaveTypeConfig[request.leave_type as LeaveType]?.label || '';
      const userName = request.user ? `${request.user.first_name} ${request.user.last_name} ${formatUserName(request.user)}` : '';
      const searchable = [typeLabel, request.reason, userName, request.user?.email, request.status]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      const matchesSearch = !normalizedRequestSearch || searchable.includes(normalizedRequestSearch);
      const matchesStatus = requestStatusFilter === 'all' || request.status === requestStatusFilter;

      if (activeTab !== 'my') return matchesSearch && matchesStatus;

      const submittedDate = request.created_at.slice(0, 10);
      const absenceStart = request.start_date.slice(0, 10);
      const absenceEnd = (request.end_date || request.start_date).slice(0, 10);
      const matchesDateRange =
        requestDateField === 'submitted'
          ? (!requestDateFrom || submittedDate >= requestDateFrom) &&
            (!requestDateTo || submittedDate <= requestDateTo)
          : (!requestDateFrom || absenceEnd >= requestDateFrom) &&
            (!requestDateTo || absenceStart <= requestDateTo);

      return matchesSearch && matchesStatus && matchesDateRange;
    })
    .sort((firstRequest, secondRequest) => {
      if (activeTab !== 'my') return 0;

      const firstDate = new Date(
        requestDateField === 'submitted' ? firstRequest.created_at : firstRequest.start_date
      ).getTime();
      const secondDate = new Date(
        requestDateField === 'submitted' ? secondRequest.created_at : secondRequest.start_date
      ).getTime();

      return requestSortAsc ? firstDate - secondDate : secondDate - firstDate;
    });
  const requestStatusCounts = baseRequests.reduce(
    (acc, request) => {
      acc[request.status as keyof typeof acc] += 1;
      return acc;
    },
    { pending: 0, approved: 0, rejected: 0, cancelled: 0 }
  );
  const requestTotalPages = Math.max(1, Math.ceil(currentRequests.length / requestPageSize));
  const requestStartIndex = (requestPage - 1) * requestPageSize;
  const requestEndIndex = Math.min(requestStartIndex + requestPageSize, currentRequests.length);
  const paginatedRequests = currentRequests.slice(requestStartIndex, requestEndIndex);
  const requestRangeLabel =
    currentRequests.length > 0
      ? `${requestStartIndex + 1}-${requestEndIndex} z ${currentRequests.length}`
      : '0 z 0';

  useEffect(() => {
    if (activeTab !== 'my' || isLoading || hasRestoredRequestScrollRef.current) return;

    const storedState = getStoredRequestListState();
    if (typeof storedState.scrollY !== 'number') {
      hasRestoredRequestScrollRef.current = true;
      return;
    }

    window.setTimeout(() => {
      window.scrollTo({ top: storedState.scrollY || 0, behavior: 'auto' });
      hasRestoredRequestScrollRef.current = true;
    }, 0);
  }, [activeTab, isLoading, paginatedRequests.length]);

  const normalizedManagementSearch = managementSearch.trim().toLowerCase();
  const unsavedManagementPlans = isFutureLeavePlan ? overviewRows.filter(row =>
    !annualDrafts[row.id]?.trim() || !remoteDrafts[row.id]?.trim()
    || Number(annualDrafts[row.id]) !== row.annualLeave || Number(remoteDrafts[row.id]) !== row.remoteAllowance
  ).length : 0;
  const filteredManagementUsers = overviewRows.filter(row => {
    if (!normalizedManagementSearch) return true;

    return [row.firstName, row.lastName, formatUserName(row), row.email, row.department, row.position]
      .filter(Boolean)
      .join(' ')
      .toLowerCase()
      .includes(normalizedManagementSearch);
  }).sort(compareUsersByLastName);

  const allStatusCounts = allRequests.reduce(
    (acc, r) => {
      if (r.status in acc) acc[r.status as keyof typeof acc] += 1;
      return acc;
    },
    { pending: 0, approved: 0, rejected: 0, cancelled: 0 }
  );

  const allSearchNorm = allSearch.trim().toLowerCase();
  const filteredAllRequests = allRequests
    .filter(r => {
      // Search across everything: name, e-mail, type, reason, status, dates
      if (allSearchNorm) {
        const u = (r as any).user;
        const typeLabel = leaveTypeConfig[r.leave_type as LeaveType]?.label || '';
        const statusLabel = getStatusConfig(r.status).label;
        const haystack = [
          u?.first_name,
          u?.last_name,
          u?.email,
          typeLabel,
          r.reason,
          statusLabel,
          r.start_date?.slice(0, 10),
          (r.end_date || '').slice(0, 10),
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(allSearchNorm)) return false;
      }
      // Date-range overlap: absence [start..end] intersects [from..to]
      const start = r.start_date?.slice(0, 10);
      const end = (r.end_date || r.start_date)?.slice(0, 10);
      if (allDateFrom && end < allDateFrom) return false;
      if (allDateTo && start > allDateTo) return false;
      return true;
    })
    .sort((a, b) => {
      const da = new Date(a.start_date).getTime();
      const db = new Date(b.start_date).getTime();
      return allSortAsc ? da - db : db - da;
    });

  useEffect(() => {
    if (requestPage > requestTotalPages) {
      setRequestPage(requestTotalPages);
    }
  }, [requestPage, requestTotalPages]);

  const openLeaveRequestDetail = (requestId: string) => {
    saveRequestListState(window.scrollY);
    navigate(`/absences/${requestId}`);
  };

  return (
    <MainLayout title="Nieobecności">
      <div className="mx-auto max-w-[1600px]">
        <div className="mb-6 flex flex-wrap items-start justify-between gap-4 rounded-xl border border-gray-200 bg-white p-5 shadow-sm shadow-gray-200/60 dark:border-gray-700 dark:bg-gray-800 dark:shadow-black/20">
          <div className="flex min-w-0 items-center gap-4">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-[#F7941D]/10 text-[#F7941D] dark:bg-[#F7941D]/15 dark:text-orange-300">
              <CalendarDays className="h-6 w-6" />
            </div>
            <div className="min-w-0">
              <p className="text-xs font-semibold uppercase tracking-wide text-[#F7941D]">
                Moduł HR
              </p>
              <h1 className="mt-1 text-2xl font-semibold text-gray-950 dark:text-white">Nieobecności</h1>
              <p className="mt-1 max-w-2xl text-sm text-gray-500 dark:text-gray-400">
                Zarządzaj urlopami, zwolnieniami, pracą zdalną i dostępnością zespołu.
              </p>
            </div>
          </div>
          <button
            onClick={() => setShowForm(true)}
            className="module-create-button inline-flex items-center gap-2 rounded-lg bg-[#F7941D] px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-[#e08317] focus:outline-none focus:ring-2 focus:ring-[#F7941D]/40"
          >
            <Plus className="h-4 w-4" />
            Nowy wniosek
          </button>
        </div>

        {/* Balance Cards */}
        {balanceError && (
          <p role="status" className="mb-4 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800 dark:border-amber-800 dark:bg-amber-950/20 dark:text-amber-200">{balanceError}</p>
        )}
        {balance && (
          <div className="mb-6 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-5">
            {balanceCards.map(card => (
              <div
                key={card.label}
                className="rounded-xl border border-gray-200 bg-white p-4 shadow-sm shadow-gray-200/60 dark:border-gray-700 dark:bg-gray-800 dark:shadow-black/20"
              >
                <div className="flex items-center gap-3">
                  <div
                    className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${card.iconBg}`}
                  >
                    {card.icon}
                  </div>
                  <div className="min-w-0">
                    <p className={`break-words text-2xl font-bold ${card.valueColor}`}>{card.value ?? '-'}</p>
                    <div className="flex items-center gap-1">
                      <p className="text-xs text-gray-500 dark:text-gray-400">{card.label}</p>
                      {'showYearPlanToggle' in card && card.showYearPlanToggle && (
                        <button
                          type="button"
                          aria-expanded={showNextYearPlan}
                          aria-controls="next-year-leave-plan"
                          aria-label={`Plan urlopowy na ${currentLeaveYear + 1}`}
                          title={`${showNextYearPlan ? 'Ukryj' : 'Pokaż'} plan na ${currentLeaveYear + 1}`}
                          onClick={() => setShowNextYearPlan(value => !value)}
                          className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded text-gray-400 transition-colors hover:text-gray-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F7941D] dark:text-gray-500 dark:hover:text-gray-300"
                        >
                          <ChevronDown aria-hidden="true" className={`h-3 w-3 transition-transform ${showNextYearPlan ? 'rotate-180' : ''}`} />
                        </button>
                      )}
                    </div>
                    {card.hint && (
                      <p className="mt-0.5 text-[11px] text-gray-400 dark:text-gray-500">{card.hint}</p>
                    )}
                    {'subHint' in card && card.subHint && (
                      <p className="mt-1 text-[11px] font-medium text-gray-500 dark:text-gray-400">
                        {card.subHint}
                      </p>
                    )}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}

        {user && (
          <div id="next-year-leave-plan" hidden={!showNextYearPlan}>
            {showNextYearPlan && (
              <LeaveYearPlanSummary
                key={`${user.id}:${currentLeaveYear + 1}`}
                year={currentLeaveYear + 1}
                refreshKey={yearPlanRefreshKey}
              />
            )}
          </div>
        )}

        {/* Tabs */}
        <div className="mb-6 overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm shadow-gray-200/60 dark:border-gray-700 dark:bg-gray-800 dark:shadow-black/20">
          <div className="border-b border-gray-100 p-3 dark:border-gray-700">
            <nav className="flex flex-wrap gap-2">
              <button
                onClick={() => setActiveTab('my')}
                className={`inline-flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-semibold transition-colors ${
                  activeTab === 'my'
                    ? 'bg-[#F7941D] text-white shadow-sm'
                    : 'bg-gray-100 text-gray-600 hover:bg-gray-200 dark:bg-gray-700 dark:text-gray-300 dark:hover:bg-gray-600'
                }`}
              >
                Moje wnioski
              </button>
              <button
                onClick={() => setActiveTab('calendar')}
                className={`inline-flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-semibold transition-colors ${
                  activeTab === 'calendar'
                    ? 'bg-[#F7941D] text-white shadow-sm'
                    : 'bg-gray-100 text-gray-600 hover:bg-gray-200 dark:bg-gray-700 dark:text-gray-300 dark:hover:bg-gray-600'
                }`}
              >
                <Users className="h-4 w-4" />
                Kalendarz zespołu
              </button>
              {canManageAbsences && (
                <button
                  onClick={() => setActiveTab('all')}
                  className={`inline-flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-semibold transition-colors ${
                    activeTab === 'all'
                      ? 'bg-[#F7941D] text-white shadow-sm'
                      : 'bg-gray-100 text-gray-600 hover:bg-gray-200 dark:bg-gray-700 dark:text-gray-300 dark:hover:bg-gray-600'
                  }`}
                >
                  <CalendarDays className="h-4 w-4" />
                  Wszystkie nieobecności
                </button>
              )}
              {canViewAllAbsences && (
                <button
                  onClick={() => setActiveTab('report')}
                  className={`inline-flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-semibold transition-colors ${
                    activeTab === 'report'
                      ? 'bg-[#F7941D] text-white shadow-sm'
                      : 'bg-gray-100 text-gray-600 hover:bg-gray-200 dark:bg-gray-700 dark:text-gray-300 dark:hover:bg-gray-600'
                  }`}
                >
                  <Calendar className="h-4 w-4" />
                  Raporty
                </button>
              )}
              {canManageLeavePlans && (
                <button
                  onClick={() => setActiveTab('management')}
                  className={`inline-flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-semibold transition-colors ${
                    activeTab === 'management'
                      ? 'bg-[#F7941D] text-white shadow-sm'
                      : 'bg-gray-100 text-gray-600 hover:bg-gray-200 dark:bg-gray-700 dark:text-gray-300 dark:hover:bg-gray-600'
                  }`}
                >
                  Zarządzanie
                </button>
              )}
            </nav>
          </div>
        </div>

        {/* Leave Requests List */}
        {(activeTab === 'my' || activeTab === 'pending') && (
          <div className="overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm shadow-gray-200/60 dark:border-gray-700 dark:bg-gray-800 dark:shadow-black/20">
            <div className="border-b border-gray-100 p-4 dark:border-gray-700">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-base font-semibold text-gray-900 dark:text-white">
                    {activeTab === 'pending' ? 'Wnioski do obsługi' : 'Historia moich wniosków'}
                  </h2>
                  <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
                    {activeTab === 'pending'
                      ? 'Przeglądaj, filtruj i obsługuj wnioski pracowników.'
                      : 'Sprawdź status swoich wniosków oraz ich szczegóły.'}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative">
                    <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
                    <input
                      type="text"
                      value={requestSearch}
                      onChange={e => setRequestSearch(e.target.value)}
                      placeholder={activeTab === 'pending' ? 'Szukaj pracownika lub wniosku...' : 'Szukaj wniosku...'}
                      className="h-10 w-72 max-w-full rounded-lg border border-gray-200 bg-white pl-9 pr-3 text-sm text-gray-900 placeholder-gray-400 focus:border-[#F7941D] focus:outline-none focus:ring-2 focus:ring-[#F7941D]/30 dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                    />
                  </div>
                  <select
                    value={requestStatusFilter}
                    onChange={e => setRequestStatusFilter(e.target.value as typeof requestStatusFilter)}
                    className="h-10 rounded-lg border border-gray-200 bg-white px-3 text-sm font-medium text-gray-700 focus:border-[#F7941D] focus:outline-none focus:ring-2 focus:ring-[#F7941D]/30 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-200"
                  >
                    <option value="all">Wszystkie statusy</option>
                    <option value="pending">Oczekujące</option>
                    <option value="approved">Zatwierdzone</option>
                    <option value="rejected">Odrzucone</option>
                    <option value="cancelled">Anulowane</option>
                  </select>
                  {activeTab === 'my' && (
                    <>
                      <select
                        value={requestDateField}
                        onChange={event => setRequestDateField(event.target.value as RequestDateField)}
                        aria-label="Wybierz datę filtrowania i sortowania"
                        className="h-10 rounded-lg border border-gray-200 bg-white px-3 text-sm font-medium text-gray-700 focus:border-[#F7941D] focus:outline-none focus:ring-2 focus:ring-[#F7941D]/30 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-200"
                      >
                        <option value="submitted">Data złożenia</option>
                        <option value="absence">Termin nieobecności</option>
                      </select>
                      <button
                        type="button"
                        onClick={() => setRequestSortAsc(current => !current)}
                        className="inline-flex h-10 items-center gap-2 rounded-lg border border-gray-200 bg-white px-3 text-sm font-semibold text-gray-600 transition-colors hover:border-[#F7941D]/40 hover:text-[#F7941D] dark:border-gray-600 dark:bg-gray-700 dark:text-gray-200"
                        title="Zmień kierunek sortowania"
                      >
                        <ArrowUpDown className="h-4 w-4" />
                        {requestSortAsc ? 'Rosnąco' : 'Malejąco'}
                      </button>
                    </>
                  )}
                </div>
              </div>

              {activeTab === 'my' && (
                <div className="mt-4 flex flex-wrap items-end gap-3 border-t border-gray-100 pt-4 dark:border-gray-700">
                  <div>
                    <label className="mb-1 block text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">
                      Data od
                    </label>
                    <input
                      type="date"
                      value={requestDateFrom}
                      onChange={event => setRequestDateFrom(event.target.value)}
                      className="h-10 rounded-lg border border-gray-200 bg-white px-3 text-sm text-gray-900 focus:border-[#F7941D] focus:outline-none focus:ring-2 focus:ring-[#F7941D]/30 dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">
                      Data do
                    </label>
                    <input
                      type="date"
                      value={requestDateTo}
                      onChange={event => setRequestDateTo(event.target.value)}
                      className="h-10 rounded-lg border border-gray-200 bg-white px-3 text-sm text-gray-900 focus:border-[#F7941D] focus:outline-none focus:ring-2 focus:ring-[#F7941D]/30 dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                    />
                  </div>
                  <ResetFiltersButton
                    onClick={resetRequestFilters}
                    title="Resetuj daty, wyszukiwanie i filtry wniosków"
                  />
                  <p className="pb-2 text-xs text-gray-500 dark:text-gray-400">
                    Zakres dotyczy: {requestDateField === 'submitted' ? 'daty złożenia wniosku' : 'terminu nieobecności'}.
                  </p>
                </div>
              )}

              {activeTab === 'pending' && baseRequests.length > 0 && (
                <div className="mt-4 grid grid-cols-2 gap-2 lg:grid-cols-4">
                  {[
                    ['Oczekujące', requestStatusCounts.pending, 'bg-amber-50 text-amber-700 dark:bg-amber-900/20 dark:text-amber-300'],
                    ['Zatwierdzone', requestStatusCounts.approved, 'bg-emerald-50 text-emerald-700 dark:bg-emerald-900/20 dark:text-emerald-300'],
                    ['Odrzucone', requestStatusCounts.rejected, 'bg-red-50 text-red-700 dark:bg-red-900/20 dark:text-red-300'],
                    ['Anulowane', requestStatusCounts.cancelled, 'bg-gray-100 text-gray-600 dark:bg-gray-700 dark:text-gray-300'],
                  ].map(([label, count, className]) => (
                    <div key={label} className={`rounded-lg px-3 py-2 ${className}`}>
                      <p className="text-xs font-semibold uppercase tracking-wide opacity-80">{label}</p>
                      <p className="mt-1 text-xl font-bold">{count}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>
            {isLoading ? (
              <div className="space-y-3 p-4">
                {[...Array(3)].map((_, i) => (
                  <div
                    key={i}
                    className="animate-pulse rounded-xl border border-gray-100 bg-gray-50 p-4 dark:border-gray-700 dark:bg-gray-700/40"
                  >
                    <div className="flex items-center gap-3">
                      <div className="h-10 w-10 rounded-xl bg-gray-200 dark:bg-gray-600"></div>
                      <div className="flex-1">
                        <div className="mb-2 h-4 w-44 rounded bg-gray-200 dark:bg-gray-600"></div>
                        <div className="h-3 w-64 rounded bg-gray-200 dark:bg-gray-600"></div>
                      </div>
                      <div className="h-7 w-24 rounded-full bg-gray-200 dark:bg-gray-600"></div>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="divide-y divide-gray-100 dark:divide-gray-700">
                {currentRequests.length === 0 ? (
                  <div className="flex flex-col items-center justify-center px-4 py-16 text-center">
                    <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-gray-100 text-gray-400 dark:bg-gray-700 dark:text-gray-500">
                      <Calendar className="h-7 w-7" />
                    </div>
                    <h3 className="mb-2 text-lg font-semibold text-gray-900 dark:text-white">
                      {baseRequests.length === 0 ? 'Brak wniosków' : 'Brak wyników'}
                    </h3>
                    <p className="max-w-md text-sm text-gray-500 dark:text-gray-400">
                      {baseRequests.length > 0
                        ? 'Zmień wyszukiwanie lub filtr statusu, aby zobaczyć więcej pozycji.'
                        : activeTab === 'my'
                        ? 'Nie masz żadnych wniosków urlopowych'
                        : 'Nie ma wniosków do zatwierdzenia'}
                    </p>
                  </div>
                ) : (
                  paginatedRequests.map(request => {
                    const typeConfig =
                      leaveTypeConfig[request.leave_type as LeaveType] || leaveTypeConfig.other;
                    const statusCfg = getStatusConfig(request.status);
                    return (
                      <div
                        role="button"
                        tabIndex={0}
                        key={request.id}
                        onClick={() => openLeaveRequestDetail(request.id)}
                        onKeyDown={event => {
                          if (event.key === 'Enter' || event.key === ' ') {
                            openLeaveRequestDetail(request.id);
                          }
                        }}
                        className="block w-full p-4 text-left transition-colors hover:bg-gray-50 focus:bg-gray-50 focus:outline-none dark:hover:bg-gray-700/50 dark:focus:bg-gray-700/50"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-4">
                          <div className="flex items-start gap-3 flex-1 min-w-0">
                            {/* Type icon */}
                            <div
                              className={`mt-0.5 flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-xl ${typeConfig.color}`}
                            >
                              {typeConfig.icon}
                            </div>
                            <div className="flex-1 min-w-0">
                              <div className="flex items-center gap-2 mb-1 flex-wrap">
                                <h3 className="text-sm font-semibold text-gray-900 dark:text-white">
                                  {typeConfig.label}
                                </h3>
                                <span
                                  className={`rounded-full px-2.5 py-1 text-xs font-semibold ${statusCfg.classes}`}
                                >
                                  {statusCfg.label}
                                </span>
                              </div>
                              <div className="mt-2 flex flex-wrap items-center gap-2 text-sm text-gray-500 dark:text-gray-400">
                                <span className="inline-flex items-center rounded-lg bg-gray-50 px-3 py-1.5 font-medium text-gray-700 dark:bg-gray-700/60 dark:text-gray-200">
                                  {new Date(request.start_date).toLocaleDateString('pl-PL')} –{' '}
                                  {new Date(request.end_date).toLocaleDateString('pl-PL')}
                                </span>
                                <span className="inline-flex items-center rounded-lg border border-[#F7941D]/25 bg-[#F7941D]/10 px-3 py-1.5 text-sm font-bold text-[#C96F00] dark:border-[#F7941D]/30 dark:bg-[#F7941D]/15 dark:text-[#F8B15F]">
                                  {formatLeaveDuration(request)}
                                </span>
                              </div>
                              {request.reason && (
                                <p className="text-sm text-gray-500 dark:text-gray-400 mt-1">
                                  {request.reason}
                                </p>
                              )}
                              {activeTab === 'pending' && request.user && (
                                <p className="text-sm text-gray-500 dark:text-gray-400 mt-1">
                                  Pracownik:{' '}
                                  <span className="font-medium text-gray-700 dark:text-gray-300">
                                    {formatUserName(request.user)}
                                  </span>
                                </p>
                              )}
                            </div>
                          </div>

                          {activeTab === 'pending' && request.status === 'pending' && (
                            <div className="flex flex-shrink-0 gap-2">
                              <button
                                onClick={event => {
                                  event.stopPropagation();
                                  handleApprove(request.id);
                                }}
                                className="rounded-lg bg-[#F7941D] px-3 py-2 text-sm font-semibold text-white transition-colors hover:bg-[#e08317]"
                              >
                                Zatwierdź
                              </button>
                              <button
                                onClick={event => {
                                  event.stopPropagation();
                                  handleReject(request.id);
                                }}
                                className="rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm font-semibold text-gray-600 transition-colors hover:bg-gray-50 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-300 dark:hover:bg-gray-600"
                              >
                                Odrzuć
                              </button>
                            </div>
                          )}

                          {activeTab === 'pending' && (request.status === 'approved' || request.status === 'rejected') && (
                            <div className="flex flex-shrink-0 gap-2">
                              <button
                                onClick={event => {
                                  event.stopPropagation();
                                  handleRevert(request.id);
                                }}
                                className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm font-semibold text-amber-700 transition-colors hover:bg-amber-100 dark:border-amber-800 dark:bg-amber-900/20 dark:text-amber-300"
                              >
                                Cofnij do oczekujących
                              </button>
                              <button
                                onClick={event => {
                                  event.stopPropagation();
                                  setCancelId(request.id);
                                }}
                                className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm font-semibold text-red-600 transition-colors hover:bg-red-100 dark:border-red-800 dark:bg-red-900/20 dark:text-red-300"
                              >
                                Anuluj
                              </button>
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            )}
            {!isLoading && currentRequests.length > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-gray-100 px-4 py-3 text-sm dark:border-gray-700">
                <div className="flex flex-wrap items-center gap-3">
                  <p className="text-xs text-gray-500 dark:text-gray-400">
                    Wyświetlane:{' '}
                    <span className="font-semibold text-gray-700 dark:text-gray-200">
                      {requestRangeLabel}
                    </span>
                  </p>
                  <label className="flex items-center gap-2 text-xs font-medium text-gray-500 dark:text-gray-400">
                    <span>Na stronie</span>
                    <select
                      value={requestPageSize}
                      onChange={e => setRequestPageSize(Number(e.target.value) as 10 | 30 | 50)}
                      className="rounded-lg border border-gray-200 bg-white px-2 py-1 text-xs font-semibold text-gray-700 focus:border-[#F7941D] focus:outline-none focus:ring-2 focus:ring-[#F7941D]/30 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-200"
                    >
                      <option value={10}>10</option>
                      <option value={30}>30</option>
                      <option value={50}>50</option>
                    </select>
                  </label>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setRequestPage(page => Math.max(1, page - 1))}
                    disabled={requestPage === 1}
                    className="rounded-lg border border-gray-200 px-3 py-1.5 text-xs font-semibold text-gray-600 transition-colors hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-50 dark:border-gray-600 dark:text-gray-300 dark:hover:bg-gray-700"
                  >
                    Poprzednia
                  </button>
                  <span className="rounded-lg bg-gray-100 px-3 py-1.5 text-xs font-semibold text-gray-700 dark:bg-gray-700 dark:text-gray-200">
                    {requestPage} / {requestTotalPages}
                  </span>
                  <button
                    type="button"
                    onClick={() => setRequestPage(page => Math.min(requestTotalPages, page + 1))}
                    disabled={requestPage === requestTotalPages}
                    className="rounded-lg border border-gray-200 px-3 py-1.5 text-xs font-semibold text-gray-600 transition-colors hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-50 dark:border-gray-600 dark:text-gray-300 dark:hover:bg-gray-700"
                  >
                    Następna
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Monthly report tab (admin / kadry) */}
        {activeTab === 'report' && canViewAllAbsences && (
          <>
          <div className="mb-6 rounded-xl border border-gray-200 bg-white shadow-sm shadow-gray-200/60 dark:border-gray-700 dark:bg-gray-800 dark:shadow-black/20">
            <div className="border-b border-gray-100 p-4 dark:border-gray-700">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <div className="mb-2 inline-flex items-center gap-2 rounded-full bg-[#F7941D]/10 px-3 py-1 text-xs font-bold uppercase tracking-wide text-[#F7941D]">
                    <FileText className="h-3.5 w-3.5" />
                    Eksport PDF
                  </div>
                  <h2 className="text-lg font-bold text-gray-900 dark:text-white">Raport złożonych wniosków</h2>
                  <p className="mt-1 max-w-3xl text-sm text-gray-500 dark:text-gray-400">
                    Zestawienie nieobecności pracowników w wybranym okresie.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <ResetFiltersButton
                    onClick={resetReportFilters}
                    title="Resetuj raport: bieżący miesiąc, wszyscy pracownicy i zatwierdzone wnioski"
                  />
                  <button
                    type="button"
                    onClick={handleDownloadLeaveReport}
                    disabled={!hasReportEmployees || allLoading || Boolean(reportError) || absenceReport.invalidRange || selectedReportLeaveTypes.length === 0 || selectedReportStatuses.length === 0}
                    className="inline-flex h-10 items-center gap-2 rounded-lg bg-[#F7941D] px-4 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-[#e6830f] disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <Printer className="h-4 w-4" />
                    Generuj PDF
                  </button>
                </div>
              </div>
            </div>

            <div className="grid gap-4 p-4 lg:grid-cols-3 xl:grid-cols-[1.2fr_1fr_1fr_1fr_1fr_auto]">
              <div>
                <label id="report-employees-label" className="mb-1 block text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">Pracownicy</label>
                <details
                  ref={reportEmployeesRef}
                  className="relative"
                  onKeyDown={event => {
                    if (event.key === 'Escape') {
                      event.preventDefault();
                      event.currentTarget.open = false;
                      event.currentTarget.querySelector('summary')?.focus();
                    }
                  }}
                  onBlur={event => {
                    if (event.relatedTarget instanceof Node && !event.currentTarget.contains(event.relatedTarget)) {
                      event.currentTarget.open = false;
                    }
                  }}
                >
                  <summary
                    aria-labelledby="report-employees-label report-employees-value"
                    className="flex h-10 w-full cursor-pointer list-none items-center justify-between gap-2 rounded-lg border border-gray-200 bg-white px-3 text-sm text-gray-900 focus:outline-none focus:ring-2 focus:ring-[#F7941D]/30 dark:border-gray-600 dark:bg-gray-700 dark:text-white [&::-webkit-details-marker]:hidden"
                    title={reportEmployeeName}
                  >
                    <span id="report-employees-value" className="min-w-0 truncate">{reportEmployeeName}</span>
                    <ChevronDown className="h-4 w-4 shrink-0 text-gray-400" />
                  </summary>
                  <fieldset className="absolute left-0 top-full z-30 mt-1 w-80 max-w-[calc(100vw-3rem)] overflow-hidden rounded-lg border border-gray-200 bg-white shadow-lg dark:border-gray-600 dark:bg-gray-800">
                    <legend className="sr-only">Pracownicy w raporcie</legend>
                    <div className="border-b border-gray-100 p-2 dark:border-gray-700">
                      <div className="flex items-center justify-between gap-2">
                        <button type="button" onClick={() => setReportEmployees(ALL_REPORT_EMPLOYEES)} className="rounded px-2 py-1 text-xs font-semibold text-gray-700 hover:bg-gray-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#F7941D] dark:text-gray-200 dark:hover:bg-gray-700">Zaznacz wszystkich</button>
                        <button type="button" onClick={() => setReportEmployees([])} className="rounded px-2 py-1 text-xs font-semibold text-gray-500 hover:bg-gray-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#F7941D] dark:text-gray-300 dark:hover:bg-gray-700">Wyczyść</button>
                      </div>
                      <div className="relative mt-2">
                        <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
                        <input
                          type="search"
                          aria-label="Szukaj pracownika do raportu"
                          placeholder="Szukaj pracownika…"
                          value={reportEmployeeSearch}
                          onChange={event => setReportEmployeeSearch(event.target.value)}
                          className="h-9 w-full rounded border border-gray-200 bg-white pl-8 pr-2 text-sm text-gray-900 focus:border-[#F7941D] focus:outline-none focus:ring-2 focus:ring-[#F7941D]/30 dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                        />
                      </div>
                    </div>
                    <div className="max-h-72 overflow-y-auto p-1">
                      {filteredReportEmployees.map(employee => (
                        <label key={employee.id} className="flex cursor-pointer items-start gap-2.5 rounded px-2 py-2 text-sm text-gray-700 hover:bg-gray-50 dark:text-gray-200 dark:hover:bg-gray-700">
                          <input
                            type="checkbox"
                            checked={isAllReportEmployees || reportScope.includes(employee.id)}
                            onChange={() => toggleReportEmployee(employee.id)}
                            className="mt-0.5 h-4 w-4 shrink-0 rounded border-gray-300 accent-[#F7941D] focus:ring-[#F7941D] dark:border-gray-600"
                          />
                          <span className="min-w-0 break-words">
                            <span className="block font-medium">{formatUserName(employee)}</span>
                            <span className="block break-all text-xs text-gray-500 dark:text-gray-400">{employee.email}</span>
                          </span>
                        </label>
                      ))}
                      {filteredReportEmployees.length === 0 && (
                        <p className="px-2 py-4 text-center text-sm text-gray-500 dark:text-gray-400">Brak pracowników spełniających kryteria.</p>
                      )}
                    </div>
                  </fieldset>
                </details>
                {!hasReportEmployees && (
                  <p className="mt-1 text-xs text-red-600 dark:text-red-300">Wybierz co najmniej jednego pracownika.</p>
                )}
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">Data od</label>
                <input
                  type="date"
                  value={reportDateFrom}
                  onChange={e => handleReportDateFromChange(e.target.value)}
                  className="h-10 w-full rounded-lg border border-gray-200 bg-white px-3 text-sm text-gray-900 focus:border-[#F7941D] focus:outline-none focus:ring-2 focus:ring-[#F7941D]/30 dark:border-gray-600 dark:bg-gray-700 dark:text-white dark:[color-scheme:dark]"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">Data do</label>
                <input
                  type="date"
                  value={reportDateTo}
                  onChange={e => setReportDateTo(e.target.value)}
                  className="h-10 w-full rounded-lg border border-gray-200 bg-white px-3 text-sm text-gray-900 focus:border-[#F7941D] focus:outline-none focus:ring-2 focus:ring-[#F7941D]/30 dark:border-gray-600 dark:bg-gray-700 dark:text-white dark:[color-scheme:dark]"
                />
              </div>
              <div>
                <label id="report-leave-types-label" className="mb-1 block text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">Rodzaje nieobecności</label>
                <details
                  ref={reportTypesRef}
                  className="relative"
                  onKeyDown={event => {
                    if (event.key === 'Escape') {
                      event.preventDefault();
                      event.currentTarget.open = false;
                      event.currentTarget.querySelector('summary')?.focus();
                    }
                  }}
                  onBlur={event => {
                    if (event.relatedTarget instanceof Node && !event.currentTarget.contains(event.relatedTarget)) {
                      event.currentTarget.open = false;
                    }
                  }}
                >
                  <summary
                    aria-labelledby="report-leave-types-label report-leave-types-value"
                    className="flex h-10 w-full cursor-pointer list-none items-center justify-between gap-2 rounded-lg border border-gray-200 bg-white px-3 text-sm text-gray-900 focus:outline-none focus:ring-2 focus:ring-[#F7941D]/30 dark:border-gray-600 dark:bg-gray-700 dark:text-white [&::-webkit-details-marker]:hidden"
                    title={reportLeaveTypesLabel}
                  >
                    <span id="report-leave-types-value" className="min-w-0 truncate">{reportLeaveTypesButtonLabel}</span>
                    <ChevronDown className="h-4 w-4 shrink-0 text-gray-400" />
                  </summary>
                  <fieldset className="absolute left-0 top-full z-30 mt-1 w-80 max-w-[calc(100vw-3rem)] overflow-hidden rounded-lg border border-gray-200 bg-white shadow-lg dark:border-gray-600 dark:bg-gray-800">
                    <legend className="sr-only">Rodzaje nieobecności w raporcie</legend>
                    <div className="flex items-center justify-between gap-2 border-b border-gray-100 p-2 dark:border-gray-700">
                      <button type="button" onClick={() => setReportLeaveTypes('all')} className="rounded px-2 py-1 text-xs font-semibold text-gray-700 hover:bg-gray-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#F7941D] dark:text-gray-200 dark:hover:bg-gray-700">Zaznacz wszystkie</button>
                      <button type="button" onClick={() => setReportLeaveTypes([])} className="rounded px-2 py-1 text-xs font-semibold text-gray-500 hover:bg-gray-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#F7941D] dark:text-gray-300 dark:hover:bg-gray-700">Wyczyść</button>
                    </div>
                    <div className="max-h-72 overflow-y-auto p-1">
                      {reportLeaveTypeOptions.map(([type, config]) => (
                        <label key={type} className="flex cursor-pointer items-start gap-2.5 rounded px-2 py-2 text-sm text-gray-700 hover:bg-gray-50 dark:text-gray-200 dark:hover:bg-gray-700">
                          <input
                            type="checkbox"
                            checked={reportLeaveTypes === 'all' || reportLeaveTypes.includes(type)}
                            onChange={() => toggleReportLeaveType(type)}
                            className="mt-0.5 h-4 w-4 shrink-0 rounded border-gray-300 accent-[#F7941D] focus:ring-[#F7941D] dark:border-gray-600"
                          />
                          <span className="min-w-0 break-words">{config.label}</span>
                        </label>
                      ))}
                    </div>
                  </fieldset>
                </details>
                {selectedReportLeaveTypes.length === 0 && (
                  <p className="mt-1 text-xs text-red-600 dark:text-red-300">Wybierz co najmniej jeden rodzaj nieobecności.</p>
                )}
              </div>
              <div>
                <label id="report-statuses-label" className="mb-1 block text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">Status wniosku</label>
                <details
                  ref={reportStatusesRef}
                  className="relative"
                  onKeyDown={event => {
                    if (event.key === 'Escape') {
                      event.preventDefault();
                      event.currentTarget.open = false;
                      event.currentTarget.querySelector('summary')?.focus();
                    }
                  }}
                  onBlur={event => {
                    if (event.relatedTarget instanceof Node && !event.currentTarget.contains(event.relatedTarget)) {
                      event.currentTarget.open = false;
                    }
                  }}
                >
                  <summary
                    aria-labelledby="report-statuses-label report-statuses-value"
                    className="flex h-10 w-full cursor-pointer list-none items-center justify-between gap-2 rounded-lg border border-gray-200 bg-white px-3 text-sm text-gray-900 focus:outline-none focus:ring-2 focus:ring-[#F7941D]/30 dark:border-gray-600 dark:bg-gray-700 dark:text-white [&::-webkit-details-marker]:hidden"
                    title={reportStatusLabel}
                  >
                    <span id="report-statuses-value" className="min-w-0 truncate">{reportStatusButtonLabel}</span>
                    <ChevronDown className="h-4 w-4 shrink-0 text-gray-400" />
                  </summary>
                  <fieldset className="absolute right-0 top-full z-30 mt-1 w-72 max-w-[calc(100vw-3rem)] overflow-hidden rounded-lg border border-gray-200 bg-white shadow-lg dark:border-gray-600 dark:bg-gray-800">
                    <legend className="sr-only">Statusy wniosków w raporcie</legend>
                    <div className="flex items-center justify-between gap-2 border-b border-gray-100 p-2 dark:border-gray-700">
                      <button type="button" onClick={() => setReportStatusFilter('all')} className="rounded px-2 py-1 text-xs font-semibold text-gray-700 hover:bg-gray-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#F7941D] dark:text-gray-200 dark:hover:bg-gray-700">Zaznacz wszystkie</button>
                      <button type="button" onClick={() => setReportStatusFilter([])} className="rounded px-2 py-1 text-xs font-semibold text-gray-500 hover:bg-gray-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#F7941D] dark:text-gray-300 dark:hover:bg-gray-700">Wyczyść</button>
                    </div>
                    <div className="max-h-72 overflow-y-auto p-1">
                      {reportStatusOptions.map(option => (
                        <label key={option.value} className="flex cursor-pointer items-start gap-2.5 rounded px-2 py-2 text-sm text-gray-700 hover:bg-gray-50 dark:text-gray-200 dark:hover:bg-gray-700">
                          <input
                            type="checkbox"
                            checked={reportStatusFilter === 'all' || reportStatusFilter.includes(option.value)}
                            onChange={() => toggleReportStatus(option.value)}
                            className="mt-0.5 h-4 w-4 shrink-0 rounded border-gray-300 accent-[#F7941D] focus:ring-[#F7941D] dark:border-gray-600"
                          />
                          <span className="min-w-0 break-words">{option.label}</span>
                        </label>
                      ))}
                    </div>
                  </fieldset>
                </details>
                {selectedReportStatuses.length === 0 && (
                  <p className="mt-1 text-xs text-red-600 dark:text-red-300">Wybierz co najmniej jeden status wniosku.</p>
                )}
              </div>
              <label className="flex h-10 items-center gap-2 self-end rounded-lg border border-gray-200 bg-white px-3 text-sm font-medium text-gray-700 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-200">
                <input
                  type="checkbox"
                  checked={reportIncludeReason}
                  onChange={e => setReportIncludeReason(e.target.checked)}
                  className="h-4 w-4 rounded border-gray-300 text-[#F7941D] focus:ring-[#F7941D]"
                />
                Uwzględnij opis
              </label>
            </div>

            {absenceReport.invalidRange && (
              <p role="alert" className="px-4 pb-4 text-sm text-red-600 dark:text-red-300">Data początkowa nie może być późniejsza niż końcowa.</p>
            )}
            <div className="grid gap-4 border-t border-gray-100 p-4 dark:border-gray-700 sm:grid-cols-2 xl:grid-cols-4">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">Pracownicy z wnioskami</p>
                <p className="mt-1 text-2xl font-bold text-gray-900 dark:text-white">{allLoading || reportError ? '—' : absenceReport.employees.length}</p>
              </div>
              <div>
                <p className="text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">Wnioski w raporcie</p>
                <p className="mt-1 text-2xl font-bold text-gray-900 dark:text-white">{allLoading || reportError ? '—' : absenceReport.entries.length}</p>
              </div>
              <div className="text-blue-700 dark:text-blue-300">
                <p className="text-xs font-semibold uppercase tracking-wide">Łącznie dni</p>
                <p className="mt-1 text-2xl font-bold">{allLoading || reportError ? '—' : formatReportDays(absenceReport.totalDays)}</p>
              </div>
              <div className="text-purple-700 dark:text-purple-300">
                <p className="text-xs font-semibold uppercase tracking-wide">Łącznie godzinowo</p>
                <p className="mt-1 text-2xl font-bold">{allLoading || reportError ? '—' : formatReportHours(absenceReport.totalHours)}</p>
              </div>
            </div>
            {!allLoading && !reportError && absenceReport.types.length > 0 && (
              <dl className="grid gap-x-6 gap-y-3 border-t border-gray-100 p-4 dark:border-gray-700 lg:grid-cols-2">
                {absenceReport.types.map(type => {
                  const config = leaveTypeConfig[type.type as LeaveType];
                  return (
                    <div key={type.type} className="flex min-w-0 items-start justify-between gap-3 text-sm">
                      <dt className="flex min-w-0 items-start gap-2 text-gray-700 dark:text-gray-200">
                        <span className="mt-0.5 shrink-0">{config?.icon}</span>
                        <span className="break-words">{config?.label || type.type}</span>
                      </dt>
                      <dd className="shrink-0 font-semibold text-gray-900 dark:text-white">{formatReportDuration(type)}</dd>
                    </div>
                  );
                })}
              </dl>
            )}
            {!allLoading && !reportError && absenceReport.statuses.size > 1 && (
              <div className="flex flex-wrap gap-x-5 gap-y-2 border-t border-gray-100 px-4 py-3 text-xs dark:border-gray-700">
                {[...absenceReport.statuses].map(([status, totals]) => (
                  <span key={status} className="text-gray-600 dark:text-gray-300">
                    <span className="font-semibold">{getStatusConfig(status).label}:</span> {formatReportDuration(totals)}
                  </span>
                ))}
              </div>
            )}
          </div>

          <div className="overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm shadow-gray-200/60 dark:border-gray-700 dark:bg-gray-800 dark:shadow-black/20">
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-gray-100 p-4 dark:border-gray-700">
              <div>
                <h2 className="text-lg font-bold text-gray-900 dark:text-white">{isGroupedReport ? 'Podsumowanie pracowników' : 'Podgląd wniosków pracownika'}</h2>
              </div>
                <div className="flex flex-wrap gap-2 text-xs font-semibold text-gray-600 dark:text-gray-300">
                  <span className="rounded-full bg-gray-100 px-3 py-1 dark:bg-gray-700">{reportEmployeeName}</span>
                  <span className="rounded-full bg-gray-100 px-3 py-1 dark:bg-gray-700">{reportDateFrom || 'od początku'} - {reportDateTo || 'bez końca'}</span>
                  {reportLeaveTypes === 'all' || selectedReportLeaveTypes.length === 0 ? (
                    <span className="rounded-full bg-gray-100 px-3 py-1 dark:bg-gray-700">{reportLeaveTypesLabel}</span>
                  ) : selectedReportLeaveTypes.map(([type, config]) => (
                    <span key={type} className="rounded-full bg-gray-100 px-3 py-1 dark:bg-gray-700">{config.label}</span>
                  ))}
                  <span className="rounded-full bg-gray-100 px-3 py-1 dark:bg-gray-700">{reportStatusLabel}</span>
                  <span className="rounded-full bg-gray-100 px-3 py-1 dark:bg-gray-700">
                    {reportIncludeReason ? 'Z opisem' : 'Bez opisu'}
                  </span>
                </div>
            </div>

            {reportError ? (
              <div role="alert" className="flex flex-wrap items-center justify-center gap-3 px-4 py-8 text-sm text-red-600 dark:text-red-300">
                <span>{reportError}</span>
                <button type="button" onClick={() => setReportRefreshKey(key => key + 1)} className="inline-flex items-center gap-2 rounded border border-red-200 px-3 py-2 font-semibold dark:border-red-800">
                  <RefreshCw className="h-4 w-4" /> Spróbuj ponownie
                </button>
              </div>
            ) : allLoading ? (
              <div className="px-4 py-12 text-center text-sm text-gray-500 dark:text-gray-400">Ładowanie wniosków…</div>
            ) : absenceReport.entries.length === 0 ? (
              <div className="px-4 py-12 text-center text-sm text-gray-500 dark:text-gray-400">
                Brak wniosków spełniających wybrane kryteria.
              </div>
            ) : isGroupedReport ? (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[760px] divide-y divide-gray-200 dark:divide-gray-700">
                  <thead className="bg-gray-50 text-left text-xs font-semibold uppercase text-gray-500 dark:bg-gray-700 dark:text-gray-300">
                    <tr>
                      <th className="w-56 px-4 py-3">Pracownik</th>
                      <th className="px-4 py-3">Rodzaje nieobecności</th>
                      <th className="px-4 py-3 text-center">Wnioski</th>
                      <th className="px-4 py-3 text-right">Dni</th>
                      <th className="px-4 py-3 text-right">Godziny</th>
                      <th className="w-12 px-4 py-3"><span className="sr-only">Wnioski pracownika</span></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100 dark:divide-gray-700">
                    {paginatedReportEmployees.map(row => (
                      <tr key={row.employee.id} className="text-sm text-gray-700 hover:bg-gray-50 dark:text-gray-200 dark:hover:bg-gray-700/40">
                        <td className="px-4 py-3">
                          <div className="break-words font-semibold text-gray-900 dark:text-white">{getReportEmployeeName(row.employee)}</div>
                          <div className="break-all text-xs text-gray-500 dark:text-gray-400">{row.employee.email}</div>
                        </td>
                        <td className="px-4 py-3">
                          <div className="space-y-1.5">
                            {row.types.map(type => {
                              const config = leaveTypeConfig[type.type as LeaveType];
                              return (
                                <div key={type.type} className="flex items-start gap-2">
                                  <span className="mt-0.5 shrink-0">{config?.icon}</span>
                                  <span className="min-w-0 break-words">{config?.label || type.type}: <span className="font-semibold">{formatReportDuration(type)}</span></span>
                                </div>
                              );
                            })}
                          </div>
                        </td>
                        <td className="px-4 py-3 text-center">{row.requests}</td>
                        <td className="whitespace-nowrap px-4 py-3 text-right font-semibold">{formatReportDays(row.days)}</td>
                        <td className="whitespace-nowrap px-4 py-3 text-right font-semibold">{formatReportHours(row.hours)}</td>
                        <td className="px-4 py-3">
                          <button
                            type="button"
                            onClick={() => setReportEmployees([row.employee.id])}
                            disabled={!reportEmployeeOptions.some(employee => employee.id === row.employee.id)}
                            title={`Pokaż wnioski: ${getReportEmployeeName(row.employee)}`}
                            aria-label={`Pokaż wnioski: ${getReportEmployeeName(row.employee)}`}
                            className="inline-flex h-8 w-8 items-center justify-center rounded border border-gray-200 text-gray-500 hover:border-[#F7941D] hover:text-[#F7941D] disabled:cursor-not-allowed disabled:opacity-40 dark:border-gray-600 dark:text-gray-300"
                          ><ChevronRight className="h-4 w-4" /></button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="min-w-full divide-y divide-gray-200 dark:divide-gray-700">
                  <thead className="bg-gray-50 dark:bg-gray-700">
                    <tr>
                      <th className="px-4 py-3 text-left text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-300">Złożono</th>
                      <th className="px-4 py-3 text-left text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-300">Rodzaj</th>
                      <th className="px-4 py-3 text-left text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-300">Termin</th>
                      <th className="px-4 py-3 text-center text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-300">Wymiar</th>
                      <th className="px-4 py-3 text-left text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-300">Status</th>
                      {reportIncludeReason && (
                        <th className="px-4 py-3 text-left text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-300">Uzasadnienie</th>
                      )}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100 dark:divide-gray-700">
                    {paginatedReportEntries.map(entry => {
                      const request = entry.request;
                      const typeConfig = leaveTypeConfig[request.leave_type as LeaveType];
                      const statusConfig = getStatusConfig(request.status);
                      return (
                        <tr key={request.id} className="transition-colors hover:bg-gray-50 dark:hover:bg-gray-700/40">
                          <td className="whitespace-nowrap px-4 py-3 text-sm text-gray-700 dark:text-gray-300">
                            {formatReportDate(request.created_at)}
                          </td>
                          <td className="px-4 py-3 text-sm font-medium text-gray-900 dark:text-white">
                            <span className={`inline-flex items-center gap-2 rounded-full px-2.5 py-1 text-xs font-semibold ${typeConfig?.color || GRAY_LEAVE_COLOR}`}>
                              {typeConfig?.icon}
                              {typeConfig?.label || request.leave_type}
                            </span>
                          </td>
                          <td className="whitespace-nowrap px-4 py-3 text-sm text-gray-700 dark:text-gray-300">
                            {formatReportDate(entry.dateFrom)} - {formatReportDate(entry.dateTo)}
                            {entry.isClipped && <div className="mt-1 text-xs text-gray-500 dark:text-gray-400">Cały wniosek: {formatReportDate(request.start_date)} - {formatReportDate(request.end_date || request.start_date)}</div>}
                          </td>
                          <td className="whitespace-nowrap px-4 py-3 text-center text-sm font-semibold text-gray-900 dark:text-white">
                            {formatReportDuration(entry)}
                          </td>
                          <td className="px-4 py-3 text-sm">
                            <span className={`inline-flex rounded-full px-2.5 py-1 text-xs font-semibold ${statusConfig.classes}`}>
                              {statusConfig.label}
                            </span>
                          </td>
                          {reportIncludeReason && (
                            <td className="max-w-md px-4 py-3 text-sm text-gray-600 dark:text-gray-300">
                              <span className="line-clamp-2">{request.reason || '-'}</span>
                            </td>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
            {!allLoading && !reportError && reportItemCount > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-gray-100 px-4 py-3 text-sm dark:border-gray-700">
                <div className="flex flex-wrap items-center gap-3 text-xs text-gray-500 dark:text-gray-400">
                  <p>{isGroupedReport ? 'Pracownicy' : 'Wnioski'}: <span className="font-semibold text-gray-700 dark:text-gray-200">{reportStartIndex + 1}-{reportEndIndex} z {reportItemCount}</span></p>
                  <label className="flex items-center gap-2">
                    Na stronie
                    <select value={reportPageSize} onChange={event => setReportPageSize(Number(event.target.value))} className="rounded-lg border border-gray-200 bg-white px-2 py-1 text-xs font-semibold text-gray-700 focus:border-[#F7941D] focus:outline-none dark:border-gray-600 dark:bg-gray-700 dark:text-gray-200">
                      <option value={10}>10</option><option value={30}>30</option><option value={50}>50</option>
                    </select>
                  </label>
                </div>
                <nav aria-label="Strony raportu nieobecności" className="flex items-center gap-2">
                  <button type="button" onClick={() => setReportPage(currentReportPage - 1)} disabled={currentReportPage === 1} title="Poprzednia strona" aria-label="Poprzednia strona" className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-gray-200 text-gray-600 hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-40 dark:border-gray-600 dark:text-gray-300 dark:hover:bg-gray-700"><ChevronLeft className="h-4 w-4" /></button>
                  <span className="min-w-[72px] text-center text-xs font-semibold text-gray-700 dark:text-gray-200">{currentReportPage} / {reportTotalPages}</span>
                  <button type="button" onClick={() => setReportPage(currentReportPage + 1)} disabled={currentReportPage === reportTotalPages} title="Następna strona" aria-label="Następna strona" className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-gray-200 text-gray-600 hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-40 dark:border-gray-600 dark:text-gray-300 dark:hover:bg-gray-700"><ChevronRight className="h-4 w-4" /></button>
                </nav>
              </div>
            )}
          </div>
          </>
        )}

        {/* All absences tab (admin / kadry) */}
        {activeTab === 'all' && canManageAbsences && (
          <div className="overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm shadow-gray-200/60 dark:border-gray-700 dark:bg-gray-800 dark:shadow-black/20">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-100 p-4 dark:border-gray-700">
              <div>
                <h2 className="text-lg font-bold text-gray-900 dark:text-white">Wszystkie nieobecności</h2>
                <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
                  Wnioski wszystkich pracowników — przeglądaj, zatwierdzaj i odrzucaj. Szukaj po dowolnym polu, filtruj po dacie.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative w-full sm:w-64">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
                  <input
                    type="search"
                    value={allSearch}
                    onChange={e => setAllSearch(e.target.value)}
                    placeholder="Szukaj (nazwisko, e-mail, typ, status, powód)..."
                    className="h-10 w-full rounded-lg border border-gray-200 bg-white pl-9 pr-3 text-sm text-gray-900 placeholder-gray-400 focus:border-[#F7941D] focus:outline-none focus:ring-2 focus:ring-[#F7941D]/30 dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                  />
                </div>
                <div className="flex items-center gap-1 text-sm text-gray-500 dark:text-gray-400">
                  <input
                    type="date"
                    value={allDateFrom}
                    onChange={e => setAllDateFrom(e.target.value)}
                    title="Od dnia"
                    className="h-10 rounded-lg border border-gray-200 bg-white px-2 text-sm text-gray-900 focus:border-[#F7941D] focus:outline-none focus:ring-2 focus:ring-[#F7941D]/30 dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                  />
                  <span>–</span>
                  <input
                    type="date"
                    value={allDateTo}
                    onChange={e => setAllDateTo(e.target.value)}
                    title="Do dnia"
                    className="h-10 rounded-lg border border-gray-200 bg-white px-2 text-sm text-gray-900 focus:border-[#F7941D] focus:outline-none focus:ring-2 focus:ring-[#F7941D]/30 dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                  />
                </div>
                <ResetFiltersButton
                  onClick={resetAllAbsenceFilters}
                  title="Resetuj daty, wyszukiwanie pracownika i sortowanie nieobecności"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3 border-b border-gray-100 p-4 dark:border-gray-700 sm:grid-cols-4">
              {([
                ['Oczekujące', allStatusCounts.pending, 'bg-amber-50 text-amber-700 dark:bg-amber-900/20 dark:text-amber-300'],
                ['Zatwierdzone', allStatusCounts.approved, 'bg-emerald-50 text-emerald-700 dark:bg-emerald-900/20 dark:text-emerald-300'],
                ['Odrzucone', allStatusCounts.rejected, 'bg-red-50 text-red-700 dark:bg-red-900/20 dark:text-red-300'],
                ['Anulowane', allStatusCounts.cancelled, 'bg-gray-100 text-gray-600 dark:bg-gray-700 dark:text-gray-300'],
              ] as [string, number, string][]).map(([label, count, cls]) => (
                <div key={label} className={`rounded-xl px-4 py-3 ${cls}`}>
                  <p className="text-xs font-semibold uppercase tracking-wide">{label}</p>
                  <p className="mt-1 text-2xl font-bold">{count}</p>
                </div>
              ))}
            </div>

            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-gray-200 dark:divide-gray-700">
                <thead className="bg-gray-50 dark:bg-gray-700">
                  <tr>
                    <th className="px-4 py-3 text-left text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-300">Pracownik</th>
                    <th className="px-4 py-3 text-left text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-300">Typ</th>
                    <th className="px-4 py-3 text-left text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-300">
                      <button onClick={() => setAllSortAsc(s => !s)} className="inline-flex items-center gap-1 hover:text-[#F7941D]">
                        Termin {allSortAsc ? '↑' : '↓'}
                      </button>
                    </th>
                    <th className="px-4 py-3 text-center text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-300">Dni</th>
                    <th className="px-4 py-3 text-center text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-300">Status</th>
                    <th className="px-4 py-3 text-left text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-300">Uzasadnienie</th>
                    <th className="px-4 py-3 text-right text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-300">Akcje</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100 bg-white dark:divide-gray-700 dark:bg-gray-800">
                  {allLoading ? (
                    <tr><td colSpan={7} className="px-4 py-12 text-center text-sm text-gray-500 dark:text-gray-400">Ładowanie…</td></tr>
                  ) : filteredAllRequests.length === 0 ? (
                    <tr><td colSpan={7} className="px-4 py-12 text-center text-sm text-gray-500 dark:text-gray-400">Brak nieobecności.</td></tr>
                  ) : (
                    filteredAllRequests.map(request => {
                      const u = (request as any).user;
                      const typeCfg = leaveTypeConfig[request.leave_type as LeaveType] || leaveTypeConfig.other;
                      const statusCfg = getStatusConfig(request.status);
                      const fmt = (d: string) => new Date(d).toLocaleDateString('pl-PL');
                      return (
                        <tr
                          key={request.id}
                          onClick={() => openLeaveRequestDetail(request.id)}
                          className="cursor-pointer transition-colors hover:bg-gray-50 dark:hover:bg-gray-700/50"
                        >
                          <td className="px-4 py-3">
                            <div className="font-semibold text-gray-900 dark:text-white">
                              {u ? formatUserName(u) : '—'}
                            </div>
                            <div className="text-xs text-gray-500 dark:text-gray-400">{u?.email}</div>
                          </td>
                          <td className="px-4 py-3 text-sm text-gray-700 dark:text-gray-300">{typeCfg.label}</td>
                          <td className="px-4 py-3 text-sm text-gray-700 dark:text-gray-300 whitespace-nowrap">
                            {fmt(request.start_date)}{request.end_date && request.end_date !== request.start_date ? ` – ${fmt(request.end_date)}` : ''}
                          </td>
                          <td className="px-4 py-3 text-center text-sm text-gray-700 dark:text-gray-300">{formatLeaveDuration(request)}</td>
                          <td className="px-4 py-3 text-center">
                            <span className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ${statusCfg.classes}`}>{statusCfg.label}</span>
                          </td>
                          <td className="px-4 py-3 max-w-[260px] truncate text-sm text-gray-600 dark:text-gray-400" title={request.reason || ''}>
                            {request.reason || '—'}
                          </td>
                          <td className="px-4 py-3 text-right whitespace-nowrap" onClick={e => e.stopPropagation()}>
                            {request.status === 'pending' && (
                              <div className="inline-flex gap-2">
                                <button
                                  onClick={() => handleApprove(request.id)}
                                  className="rounded-lg bg-[#F7941D] px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-[#e08317]"
                                >
                                  Zatwierdź
                                </button>
                                <button
                                  onClick={() => handleReject(request.id)}
                                  className="rounded-lg border border-gray-200 bg-white px-3 py-1.5 text-xs font-semibold text-gray-600 transition-colors hover:bg-gray-50 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-300 dark:hover:bg-gray-600"
                                >
                                  Odrzuć
                                </button>
                              </div>
                            )}
                            {(request.status === 'approved' || request.status === 'rejected') && (
                              <div className="inline-flex gap-2">
                                <button
                                  onClick={() => handleRevert(request.id)}
                                  className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-700 transition-colors hover:bg-amber-100 dark:border-amber-800 dark:bg-amber-900/20 dark:text-amber-300"
                                >
                                  Cofnij do oczekujących
                                </button>
                                <button
                                  onClick={() => setCancelId(request.id)}
                                  className="rounded-lg border border-red-200 bg-red-50 px-3 py-1.5 text-xs font-semibold text-red-600 transition-colors hover:bg-red-100 dark:border-red-800 dark:bg-red-900/20 dark:text-red-300"
                                >
                                  Anuluj
                                </button>
                              </div>
                            )}
                            {request.status === 'cancelled' && (
                              <span className="text-xs text-gray-400">—</span>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
            <div className="border-t border-gray-100 px-4 py-3 text-xs text-gray-500 dark:border-gray-700 dark:text-gray-400">
              Łącznie: {filteredAllRequests.length}
            </div>
          </div>
        )}

        {/* Management tab content */}
        {activeTab === 'management' && canManageLeavePlans && (
          <div className="space-y-4">
            <div className="overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm shadow-gray-200/60 dark:border-gray-700 dark:bg-gray-800 dark:shadow-black/20">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-100 p-4 dark:border-gray-700">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-wide text-[#F7941D]">
                    Plany urlopowe
                  </p>
                  <h2 className="mt-1 text-lg font-bold text-gray-900 dark:text-white">
                    {isFutureLeavePlan ? `Plan urlopowy ${managementYear}` : isHistoricalLeaveYear ? `Historia urlopów ${managementYear}` : `Zarządzanie urlopami ${managementYear}`}
                  </h2>
                  <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
                    {isFutureLeavePlan
                      ? `Plan na ${managementYear}. Urlop zaległy z ${managementYear - 1} jest szacunkiem do rozliczenia roku.`
                      : isHistoricalLeaveYear ? 'Zachowany bilans roczny. Późniejsze zmiany statusów wniosków są uwzględniane w rozliczeniu zaległości.'
                      : 'Urlop bieżący i zaległy stanowią osobne części puli. Wykorzystanie sprzed ERP jest doliczane do zatwierdzonych wniosków.'}
                  </p>
                </div>
                <div className="flex w-full flex-wrap items-end gap-2 lg:w-auto">
                  <div>
                    <label htmlFor="leave-management-year" className="mb-1 block text-xs font-semibold text-gray-500 dark:text-gray-400">Rok</label>
                    <select
                      id="leave-management-year"
                      value={managementYear}
                      disabled={Boolean(savingLeaveDaysUserId) || isConfirmingOpening}
                      onChange={event => {
                        managementLoadIdRef.current += 1;
                        setOverviewRows([]);
                        setIsManagementLoading(true);
                        setManagementSuccess('');
                        setManagementError('');
                        setManagementOpening(null);
                        setManagementYear(Number(event.target.value));
                      }}
                      className="h-10 rounded-lg border border-gray-200 bg-white px-3 text-sm text-gray-900 focus:outline-none focus:ring-2 focus:ring-[#F7941D]/30 disabled:opacity-50 dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                    >
                      {Array.from({ length: currentLeaveYear - 2026 + 2 }, (_, index) => 2026 + index).map(year => (
                        <option key={year} value={year}>{year} · {year > currentLeaveYear ? 'plan' : year === currentLeaveYear ? 'bieżący' : 'historia'}</option>
                      ))}
                    </select>
                  </div>
                  <button
                    type="button"
                    onClick={loadLeaveOverview}
                    disabled={isManagementLoading || Boolean(savingLeaveDaysUserId) || isConfirmingOpening}
                    title="Odśwież salda i plany urlopowe"
                    aria-label="Odśwież salda i plany urlopowe"
                    className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-gray-200 text-gray-600 hover:bg-gray-50 disabled:opacity-50 dark:border-gray-600 dark:text-gray-300 dark:hover:bg-gray-700"
                  >
                    <RefreshCw className={`h-4 w-4 ${isManagementLoading ? 'animate-spin' : ''}`} />
                  </button>
                  <div className="relative min-w-[200px] flex-1 sm:w-64">
                    <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
                    <input
                      type="search"
                      value={managementSearch}
                      onChange={event => setManagementSearch(event.target.value)}
                      placeholder="Szukaj pracownika..."
                      className="h-10 w-full rounded-lg border border-gray-200 bg-white pl-9 pr-3 text-sm text-gray-900 placeholder-gray-400 focus:border-[#F7941D] focus:outline-none focus:ring-2 focus:ring-[#F7941D]/30 dark:border-gray-600 dark:bg-gray-700 dark:text-white dark:placeholder-gray-400"
                    />
                  </div>
                </div>
              </div>

              {managementOpening && (
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-100 px-4 py-3 dark:border-gray-700">
                  <div className="min-w-0 text-sm text-gray-600 dark:text-gray-300">
                    <p className="font-semibold text-gray-900 dark:text-white">
                      {managementOpening.status === 'opened'
                        ? `Rok ${managementYear} otwarty`
                        : managementOpening.status === 'approved'
                          ? `Otwarcie ${managementYear} zatwierdzone na 1 stycznia`
                          : `Przygotowanie otwarcia ${managementYear}`}
                    </p>
                    <p className="mt-1 text-xs">
                      {managementOpening.status === 'opened'
                        ? `Urlop zaległy pochodzi z bilansu ${managementOpening.sourceYear}.`
                        : `Aktywni pracownicy: ${managementOpening.employees}. Brak zapisanych planów: ${managementOpening.missingPlans}. Zaległości na dziś: ${fmtD(managementOpening.projectedCarryover)} dni.`}
                    </p>
                    {managementOpening.pendingPreviousYearDays > 0 && (
                      <p className="mt-1 text-xs text-amber-700 dark:text-amber-300">
                        Oczekujące wnioski z {managementOpening.sourceYear}: {fmtD(managementOpening.pendingPreviousYearDays)} dni.
                        {' '}{managementOpening.status === 'opened'
                          ? 'Zaległości przeliczą się po ich rozpatrzeniu.'
                          : 'Nie blokują otwarcia roku. Zaległości przeliczą się po ich rozpatrzeniu.'}
                      </p>
                    )}
                    {managementOpening.approvedAt && (
                      <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
                        Zatwierdzono: {new Date(managementOpening.approvedAt).toLocaleString('pl-PL', { timeZone: 'Europe/Warsaw' })}
                        {managementOpening.openedAt && ` · Otwarto: ${new Date(managementOpening.openedAt).toLocaleString('pl-PL', { timeZone: 'Europe/Warsaw' })}`}
                      </p>
                    )}
                    {unsavedManagementPlans > 0 && <p className="mt-1 text-xs text-amber-700 dark:text-amber-300">Niezapisane zmiany: {unsavedManagementPlans}.</p>}
                  </div>
                  {managementOpening.status !== 'opened' && (
                    <button
                      type="button"
                      onClick={() => setShowOpeningConfirm(true)}
                      disabled={!managementOpening.canConfirm || managementOpening.status === 'approved' || unsavedManagementPlans > 0 || isManagementLoading || Boolean(savingLeaveDaysUserId) || isConfirmingOpening}
                      className="inline-flex h-10 items-center gap-2 rounded-lg bg-[#F7941D] px-4 text-sm font-semibold text-white hover:bg-[#e08317] disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <CheckCircle2 className="h-4 w-4" />
                      {managementOpening.status === 'approved' ? 'Przygotowanie zatwierdzone' : `Zatwierdź przygotowanie ${managementYear}`}
                    </button>
                  )}
                </div>
              )}

              {(managementError || managementSuccess) && (
                <div className="border-b border-gray-100 px-4 py-3 dark:border-gray-700">
                  {managementError && (
                    <p className="rounded-lg bg-red-50 px-3 py-2 text-sm font-medium text-red-700 dark:bg-red-900/20 dark:text-red-300">
                      {managementError}
                    </p>
                  )}
                  {managementSuccess && (
                    <p className="rounded-lg bg-emerald-50 px-3 py-2 text-sm font-medium text-emerald-700 dark:bg-emerald-900/20 dark:text-emerald-300">
                      {managementSuccess}
                    </p>
                  )}
                </div>
              )}

              <div className="overflow-x-auto">
                <table className="min-w-full divide-y divide-gray-200 dark:divide-gray-700">
                  <thead className="bg-gray-50 dark:bg-gray-700">
                    <tr>
                      <th className="px-4 py-3 text-left text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-300">Pracownik</th>
                      <th className="px-4 py-3 text-left text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-300">Dział / stanowisko</th>
                      <th className="px-3 py-3 text-center text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-300">Etat</th>
                      <th className="px-3 py-3 text-center text-xs font-semibold uppercase tracking-wide text-amber-600 dark:text-amber-300">Urlop zaległy{isFutureLeavePlan && <span className="mt-1 block text-[10px] normal-case">z {managementYear - 1} · szacunek</span>}</th>
                      <th className="px-3 py-3 text-center text-xs font-semibold uppercase tracking-wide text-blue-600 dark:text-blue-300">Urlop bieżący {managementYear}</th>
                      <th className="px-3 py-3 text-center text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-300">{isFutureLeavePlan ? `Zatwierdzone ${managementYear}` : managementYear === 2026 ? 'Wykorzystane przed ERP' : 'Korekta wykorzystania'}</th>
                      <th className="px-3 py-3 text-center text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-300">{isFutureLeavePlan ? 'Przewidywane dostępne' : 'Dostępne łącznie'}</th>
                      <th className="border-l border-gray-200 px-4 py-3 text-center text-xs font-semibold uppercase tracking-wide text-purple-600 dark:border-gray-700 dark:text-purple-400">Zdalna w roku</th>
                      <th className="px-4 py-3 text-center text-xs font-semibold uppercase tracking-wide text-purple-600 dark:text-purple-400">Zdalna wykorz.</th>
                      <th className="px-4 py-3 text-center text-xs font-semibold uppercase tracking-wide text-purple-600 dark:text-purple-400">Zdalna dost.</th>
                      <th className="px-4 py-3 text-right text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-300">Akcja</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100 bg-white dark:divide-gray-700 dark:bg-gray-800">
                    {isManagementLoading ? (
                      [...Array(5)].map((_, index) => (
                        <tr key={index}>
                          {[...Array(11)].map((__, i) => (
                            <td key={i} className="px-4 py-4">
                              <div className="h-4 w-full max-w-[120px] animate-pulse rounded bg-gray-200 dark:bg-gray-700" />
                            </td>
                          ))}
                        </tr>
                      ))
                    ) : filteredManagementUsers.length === 0 ? (
                      <tr>
                        <td colSpan={11} className="px-4 py-12 text-center text-sm text-gray-500 dark:text-gray-400">
                          Brak pracowników pasujących do wyszukiwania.
                        </td>
                      </tr>
                    ) : (
                      filteredManagementUsers.map(row => {
                        const isSaving = savingLeaveDaysUserId === row.id;
                        const hpdRow = row.hoursPerDay || 8;
                        const carried = isFutureLeavePlan ? row.carriedOver : Number(carriedDrafts[row.id]);
                        const annual = Number(annualDrafts[row.id]);
                        const used = isFutureLeavePlan ? 0 : Number(usedDrafts[row.id]);
                        const remote = Number(remoteDrafts[row.id]);
                        const remoteUsedV = isFutureLeavePlan ? 0 : Number(remoteUsedDrafts[row.id]);
                        const liveAvailable =
                          [carried, annual, used].every(Number.isFinite)
                            ? Math.max(0, carried + annual - (used + row.usedRequests))
                            : row.available;
                        const liveRemoteAvailable =
                          [remote, remoteUsedV].every(Number.isFinite)
                            ? Math.max(0, remote - (remoteUsedV + row.remoteUsedRequests))
                            : row.remoteAvailable;
                        const hrs = (d: number) => formatReportHours(d * hpdRow);
                        const inputCls =
                          'h-10 w-16 rounded-lg border border-gray-200 bg-white px-2 text-center text-sm font-semibold text-gray-900 focus:border-[#F7941D] focus:outline-none focus:ring-2 focus:ring-[#F7941D]/30 disabled:cursor-not-allowed disabled:bg-gray-50 disabled:text-gray-500 dark:border-gray-600 dark:bg-gray-700 dark:text-white dark:disabled:bg-gray-800 dark:disabled:text-gray-400';

                        return (
                          <tr key={row.id} className="transition-colors hover:bg-gray-50 dark:hover:bg-gray-700/50">
                            <td className="px-4 py-4">
                              <div className="font-semibold text-gray-900 dark:text-white">
                                {formatUserName(row)}
                              </div>
                              <div className="text-xs text-gray-500 dark:text-gray-400">{row.email}</div>
                              {isFutureLeavePlan && (
                                <div className={`mt-1 text-xs font-semibold ${row.planSaved ? 'text-emerald-600 dark:text-emerald-300' : 'text-amber-600 dark:text-amber-300'}`}>
                                  {row.planSaved ? `Plan ${row.year} zapisany` : 'Limit do weryfikacji'}
                                </div>
                              )}
                            </td>
                            <td className="px-4 py-4 text-sm text-gray-600 dark:text-gray-300">
                              <div>{row.department || 'Brak działu'}</div>
                              <div className="text-xs text-gray-500 dark:text-gray-400">{row.position || 'Brak stanowiska'}</div>
                            </td>
                            <td className="px-3 py-4 text-center">
                              <input
                                type="text"
                                value={etatDrafts[row.id] ?? ''}
                                onChange={e => handleAllocationDraftChange(row.id, 'etat', e.target.value)}
                                placeholder="np. 1"
                                disabled={isFutureLeavePlan || isHistoricalLeaveYear || isSaving}
                                className="h-10 w-14 rounded-lg border border-gray-200 bg-white px-2 text-center text-sm text-gray-900 focus:border-[#F7941D] focus:outline-none focus:ring-2 focus:ring-[#F7941D]/30 dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                              />
                              <div className="mt-0.5 text-[10px] text-gray-400 dark:text-gray-500">{hpdRow}h/dzień</div>
                            </td>
                            <td className="px-3 py-4 text-center">
                              {isFutureLeavePlan ? (
                                <div className="text-sm font-semibold text-amber-600 dark:text-amber-300">{fmtD(row.carriedOver)}</div>
                              ) : <input
                                type="number" step="any" min={0} max={366}
                                value={carriedDrafts[row.id] ?? ''}
                                onChange={e => handleAllocationDraftChange(row.id, 'carried', e.target.value)}
                                className={inputCls}
                                disabled={isSaving || isHistoricalLeaveYear}
                              />}
                            </td>
                            <td className="px-3 py-4 text-center">
                              <input
                                type="number" step="any" min={0} max={366}
                                value={annualDrafts[row.id] ?? ''}
                                onChange={e => handleAllocationDraftChange(row.id, 'annual', e.target.value)}
                                className={inputCls}
                                disabled={isSaving || isHistoricalLeaveYear}
                              />
                            </td>
                            <td className="px-3 py-4 text-center">
                              {isFutureLeavePlan ? (
                                <div className="text-sm font-semibold text-gray-700 dark:text-gray-200">{fmtD(row.usedRequests)}</div>
                              ) : <input
                                type="number" step="any" min={0} max={366}
                                value={usedDrafts[row.id] ?? ''}
                                onChange={e => handleAllocationDraftChange(row.id, 'used', e.target.value)}
                                className={inputCls}
                                disabled={isSaving || isHistoricalLeaveYear}
                              />}
                              {!isFutureLeavePlan && row.usedRequests > 0 && (
                                <div className="mt-0.5 text-[10px] text-gray-400 dark:text-gray-500">+{fmtD(row.usedRequests)} z wniosków</div>
                              )}
                            </td>
                            <td className="px-3 py-4 text-center">
                              <div className="text-sm font-bold text-emerald-600 dark:text-emerald-400">{formatLeaveWorkdays(liveAvailable, hpdRow)}</div>
                              <div className="text-[10px] text-gray-400 dark:text-gray-500">{hrs(liveAvailable)}</div>
                            </td>
                            <td className="border-l border-gray-100 px-3 py-4 text-center dark:border-gray-700">
                              {isFutureLeavePlan ? (
                                <div className="text-sm font-semibold text-purple-600 dark:text-purple-300">{fmtD(row.remoteAllowance)}</div>
                              ) : <input
                                type="number" step="any" min={0} max={366}
                                value={remoteDrafts[row.id] ?? ''}
                                onChange={e => handleAllocationDraftChange(row.id, 'remote', e.target.value)}
                                className={inputCls}
                                disabled={isSaving || isHistoricalLeaveYear}
                              />}
                            </td>
                            <td className="px-3 py-4 text-center">
                              {isFutureLeavePlan ? (
                                <div className="text-sm font-semibold text-purple-600 dark:text-purple-300">{fmtD(row.remoteUsedRequests)}</div>
                              ) : <input
                                type="number" step="any" min={0} max={366}
                                value={remoteUsedDrafts[row.id] ?? ''}
                                onChange={e => handleAllocationDraftChange(row.id, 'remoteUsed', e.target.value)}
                                className={inputCls}
                                disabled={isSaving || isHistoricalLeaveYear}
                              />}
                              {!isFutureLeavePlan && row.remoteUsedRequests > 0 && (
                                <div className="mt-0.5 text-[10px] text-gray-400 dark:text-gray-500">+{fmtD(row.remoteUsedRequests)} z wniosków</div>
                              )}
                              {!isFutureLeavePlan && <div className="mt-0.5 text-[10px] font-semibold text-purple-500 dark:text-purple-300">
                                Razem: {fmtD((Number.isFinite(remoteUsedV) ? remoteUsedV : row.remoteUsedBaseline) + row.remoteUsedRequests)}
                              </div>}
                            </td>
                            <td className="px-3 py-4 text-center">
                              <div className="text-sm font-bold text-purple-600 dark:text-purple-400">{fmtD(liveRemoteAvailable)}</div>
                              <div className="text-[10px] text-gray-400 dark:text-gray-500">{hrs(liveRemoteAvailable)}</div>
                            </td>
                            <td className="px-4 py-4 text-right">
                              <button
                                type="button"
                                onClick={() => handleSaveAllocation(row)}
                                disabled={Boolean(savingLeaveDaysUserId) || isManagementLoading || isHistoricalLeaveYear || isConfirmingOpening}
                                className="inline-flex h-10 items-center justify-center gap-2 rounded-lg bg-[#F7941D] px-4 text-sm font-semibold text-white transition-colors hover:bg-[#e08317] disabled:cursor-not-allowed disabled:opacity-60"
                              >
                                {isSaving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
                                {isFutureLeavePlan ? 'Zapisz plan' : 'Zapisz'}
                              </button>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {/* Calendar tab content */}
        {activeTab === 'calendar' && (
          <div className="space-y-4">
            {/* Controls */}
            <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-gray-200 bg-white p-4 shadow-sm shadow-gray-200/60 dark:border-gray-700 dark:bg-gray-800 dark:shadow-black/20">
              <div className="flex items-center gap-2">
                <button
                  onClick={() => {
                    const d = new Date(calendarDate);
                    d.setDate(d.getDate() - 7);
                    setCalendarDate(d);
                  }}
                  className="rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm font-semibold text-gray-600 transition-colors hover:bg-gray-50 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-200 dark:hover:bg-gray-600"
                >
                  Poprzedni tydzień
                </button>
                <button
                  onClick={() => setCalendarDate(getMondayOfWeek(new Date()))}
                  className="rounded-lg bg-[#F7941D] px-3 py-2 text-sm font-semibold text-white transition-colors hover:bg-[#d87f16]"
                >
                  Ten tydzień
                </button>
                <button
                  onClick={() => {
                    const d = new Date(calendarDate);
                    d.setDate(d.getDate() + 7);
                    setCalendarDate(d);
                  }}
                  className="rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm font-semibold text-gray-600 transition-colors hover:bg-gray-50 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-200 dark:hover:bg-gray-600"
                >
                  Następny tydzień
                </button>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <span className="text-sm font-medium text-gray-600 dark:text-gray-300">Widok:</span>
                <select
                  value={calendarDays}
                  onChange={e => setCalendarDays(Number(e.target.value))}
                  className="h-10 rounded-lg border border-gray-200 bg-white px-3 text-sm text-gray-900 focus:border-[#F7941D] focus:outline-none focus:ring-2 focus:ring-[#F7941D]/30 dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                >
                  <option value={7}>1 tydzień</option>
                  <option value={14}>2 tygodnie</option>
                  <option value={30}>Miesiąc</option>
                </select>
                <button
                  type="button"
                  onClick={() => setShowCalendarWeekends(value => !value)}
                  className={`h-10 rounded-lg px-3 text-sm font-semibold transition-colors ${
                    showCalendarWeekends
                      ? 'bg-[#F7941D] text-white'
                      : 'border border-gray-200 bg-white text-gray-600 hover:bg-gray-50 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-200 dark:hover:bg-gray-600'
                  }`}
                >
                  {showCalendarWeekends ? 'Ukryj weekend' : 'Pokaż weekend'}
                </button>
                <ResetFiltersButton
                  onClick={resetCalendarFilters}
                  title="Resetuj kalendarz: bieżący tydzień z widocznym weekendem"
                />
              </div>
            </div>

            <div className="-mt-2 px-1 text-xs font-medium text-gray-500 dark:text-gray-400">
              Zakres: <span className="text-gray-700 dark:text-gray-200">{formatCalendarRange()}</span>
            </div>

            {/* Legend */}
            <div className="flex flex-wrap items-center gap-4 rounded-xl border border-gray-200 bg-white p-3 text-sm text-gray-600 shadow-sm shadow-gray-200/60 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-300 dark:shadow-black/20">
              <span className="font-medium">Legenda:</span>
              {[
                ['working', 'W pracy'],
                ['remote', 'Praca zdalna'],
                ['on_leave', 'Urlop'],
                ['absent', 'Brak'],
              ].map(([s, label]) => (
                <div key={s} className="flex items-center gap-1.5">
                  <span
                    className={`w-7 h-7 rounded border flex items-center justify-center text-xs [&_svg]:h-4 [&_svg]:w-4 ${calStatusColor(s)}`}
                  >
                    {calStatusIcon(s)}
                  </span>
                  {label}
                </div>
              ))}
              <div className="flex items-center gap-1.5">
                <span className="flex h-7 w-7 items-center justify-center rounded border border-red-200 bg-red-50 text-red-600 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-300">
                  <Flag className="h-4 w-4" />
                </span>
                Święto ustawowe
              </div>
              <span className="hidden h-5 w-px bg-gray-200 dark:bg-gray-700 sm:inline-block" />
              <span className="text-xs text-gray-500 dark:text-gray-400">
                Notka w komórce pokazuje status wniosku: oczekuje, zatwierdzone, odrzucone albo anulowane.
              </span>
            </div>

            {/* Table */}
            {calendarLoading ? (
              <div className="flex justify-center rounded-xl border border-gray-200 bg-white py-16 shadow-sm shadow-gray-200/60 dark:border-gray-700 dark:bg-gray-800 dark:shadow-black/20">
                <div className="h-8 w-8 animate-spin rounded-full border-4 border-gray-200 border-t-[#F7941D]" />
              </div>
            ) : (
              <div className="overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm shadow-gray-200/60 dark:border-gray-700 dark:bg-gray-800 dark:shadow-black/20">
                {calendarNeedsHorizontalScroll && (
                  <div
                    ref={calendarTopScrollRef}
                    onScroll={() => syncCalendarScroll('top')}
                    className="overflow-x-auto border-b border-gray-100 bg-gray-50 px-4 py-2 dark:border-gray-700 dark:bg-gray-900/30"
                  >
                    <div style={{ width: calendarScrollWidth, height: 1 }} />
                  </div>
                )}
                <div
                  ref={calendarTableScrollRef}
                  onScroll={() => syncCalendarScroll('table')}
                  className="overflow-x-auto"
                >
                  <table
                    className="min-w-full divide-y divide-gray-200 dark:divide-gray-700"
                    style={calendarScrollWidth ? { minWidth: calendarScrollWidth } : undefined}
                  >
                    <thead className="bg-gray-50 dark:bg-gray-700">
                      <tr>
                        <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-300 uppercase tracking-wider sticky left-0 bg-gray-50 dark:bg-gray-700 z-10 shadow-[8px_0_12px_-12px_rgba(15,23,42,0.35)]">
                          Pracownik
                        </th>
                        {visibleAvailability.map(day => {
                          const isWeekend = isWeekendDate(day.date);
                          const isToday = day.date === todayCalendarDate;
                          const holiday = getPolishHoliday(getDateKey(day.date));
                          const isRedDay = Boolean(holiday) || new Date(`${getDateKey(day.date)}T00:00:00`).getDay() === 0;

                          return (
                            <th
                              key={day.date}
                              className={`px-2 py-3 text-center text-xs font-medium uppercase tracking-wider ${
                                isWeekend && !isToday ? 'min-w-[64px]' : 'min-w-[110px]'
                              } ${isToday ? 'border-x border-[#F7941D]/30' : ''} ${
                                isRedDay
                                  ? 'bg-red-50/70 text-red-600 dark:bg-red-950/20 dark:text-red-300'
                                  : isToday
                                  ? 'bg-[#F7941D]/10 text-[#F7941D] dark:bg-[#F7941D]/15 dark:text-orange-300'
                                  : isWeekend
                                  ? 'bg-gray-100 text-gray-400 dark:bg-gray-800 dark:text-gray-500'
                                  : 'text-gray-500 dark:text-gray-300'
                              }`}
                            >
                              <span className={isWeekend && !isToday ? 'block text-[10px]' : ''}>
                                {formatCalDate(day.date)}
                              </span>
                              {isToday && (
                                <span className="mt-1 block text-[10px] font-bold normal-case tracking-normal">
                                  Dziś
                                </span>
                              )}
                              {holiday && (
                                <div
                                  className={`mx-auto mt-2 rounded-lg border border-red-200 bg-red-50 px-1.5 py-1 text-[10px] font-semibold normal-case tracking-normal text-red-700 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-200 ${isWeekend && !isToday ? 'w-[48px]' : 'w-[104px]'}`}
                                  title={`${holiday.name} - dzień ustawowo wolny od pracy`}
                                >
                                  <Flag className="mx-auto mb-1 h-3 w-3" />
                                  <span className="block whitespace-normal break-words leading-snug">{holiday.name}</span>
                                </div>
                              )}
                            </th>
                          );
                        })}
                      </tr>
                    </thead>
                    <tbody className="bg-white dark:bg-gray-800 divide-y divide-gray-100 dark:divide-gray-700">
                      {visibleAvailability.length > 0 &&
                        availability[0].users.map((u, i) => (
                          <tr
                            key={u.id}
                            className={
                              i % 2 === 0
                                ? 'bg-white dark:bg-gray-800'
                                : 'bg-gray-50 dark:bg-gray-700/40'
                            }
                          >
                            <td className="px-4 py-3 whitespace-nowrap text-sm font-medium text-gray-900 dark:text-white sticky left-0 bg-inherit z-10 shadow-[8px_0_12px_-12px_rgba(15,23,42,0.35)]">
                              {u.name}
                            </td>
                            {visibleAvailability.map(day => {
                              const isWeekend = isWeekendDate(day.date);
                              const isToday = day.date === todayCalendarDate;
                              const isRedDay = Boolean(getPolishHoliday(getDateKey(day.date)))
                                || new Date(`${getDateKey(day.date)}T00:00:00`).getDay() === 0;
                              const dayCellClassName = `${isToday ? 'border-x border-[#F7941D]/20' : ''} ${
                                isWeekend && !isToday ? 'px-1 py-2' : 'px-3 py-3'
                              } ${
                                isRedDay
                                  ? 'bg-red-50/40 dark:bg-red-950/10'
                                  : isToday
                                    ? 'bg-[#F7941D]/5 dark:bg-[#F7941D]/10'
                                    : isWeekend
                                      ? 'bg-gray-50 dark:bg-gray-900/30'
                                      : ''
                              }`;
                              const du = day.users.find(x => x.id === u.id);
                              if (!du)
                                return (
                                  <td
                                    key={day.date}
                                    className={`text-center text-gray-400 ${dayCellClassName}`}
                                  >
                                    —
                                  </td>
                                );
                              const leaveRequest = getCalendarLeaveRequest(u.id, day.date);
                              const fallbackLeaveType = !leaveRequest && du.status === 'on_leave'
                                ? getLeaveTypeFromText(du.details)
                                : null;
                              const fallbackLeaveStatus = !leaveRequest && du.status === 'on_leave'
                                ? 'approved'
                                : null;

                              if (isWeekend && !leaveRequest && du.status === 'on_leave') {
                                return (
                                  <td
                                    key={day.date}
                                    className={`text-center text-gray-400 ${dayCellClassName}`}
                                  >
                                    -
                                  </td>
                                );
                              }

                              const displayStatus = leaveRequest
                                ? leaveRequest.leave_type === 'remote_work'
                                  ? 'remote'
                                  : 'on_leave'
                                : du.status;
                              const displayLabel = leaveRequest
                                ? leaveTypeConfig[leaveRequest.leave_type as LeaveType]?.label || calStatusText(displayStatus)
                                : fallbackLeaveType
                                  ? leaveTypeConfig[fallbackLeaveType].label
                                  : du.status === 'on_leave' && du.details
                                    ? du.details
                                : calStatusText(displayStatus);
                              const details = leaveRequest
                                ? `${displayLabel} - ${getCalendarRequestStatusLabel(leaveRequest.status)}`
                                : fallbackLeaveStatus
                                  ? `${displayLabel} - ${getCalendarRequestStatusLabel(fallbackLeaveStatus)}`
                                : du.details;
                              const displayIcon = leaveRequest
                                ? getCalendarRequestIcon(leaveRequest)
                                : fallbackLeaveType
                                  ? leaveTypeConfig[fallbackLeaveType].icon
                                : calStatusIcon(displayStatus);
                              const isWorkOrRemote = du.status === 'working' || du.status === 'remote';
                              const hasFinishedWorkTime = !leaveRequest && isWorkOrRemote && isFinishedWorkTimeDetails(du.details);
                              const canShowWorkDetails = canViewTeamWorkHours || u.id === user?.id || hasFinishedWorkTime;
                              const workDetailsLabel = formatCalendarWorkDetails(du.details);
                              const cellTitle = isWorkOrRemote && !canShowWorkDetails
                                ? displayLabel
                                : isWorkOrRemote && workDetailsLabel
                                  ? workDetailsLabel
                                  : details;

                              return (
                                <td
                                  key={day.date}
                                  className={`text-center ${dayCellClassName}`}
                                >
                                  <div
                                    className={`inline-flex flex-col items-center justify-center gap-0.5 rounded-lg border text-xs font-semibold ${
                                      isToday
                                        ? 'min-h-16 w-[104px] max-w-[104px] px-2 py-1.5 ring-1 ring-[#F7941D]/30'
                                        : isWeekend
                                        ? 'min-h-12 w-[48px] max-w-[48px] px-1 py-1 opacity-70'
                                        : 'min-h-16 w-[104px] max-w-[104px] px-2 py-1.5'
                                    } ${calStatusColor(displayStatus)}`}
                                    title={cellTitle}
                                  >
                                    <span className="flex h-4 items-center justify-center [&_svg]:h-4 [&_svg]:w-4">
                                      {displayIcon}
                                    </span>
                                    {!isWeekend && (
                                      <span className="block w-full truncate text-center">
                                        {displayLabel}
                                      </span>
                                    )}
                                    {(leaveRequest || fallbackLeaveStatus) && !isWeekend && (
                                      <span className={`block w-full truncate text-center text-[10px] font-semibold leading-none ${getCalendarRequestStatusClass(leaveRequest?.status || fallbackLeaveStatus || '')}`}>
                                        {getCalendarRequestStatusLabel(leaveRequest?.status || fallbackLeaveStatus || '')}
                                      </span>
                                    )}
                                    {(leaveRequest || fallbackLeaveStatus) && isWeekend && (
                                      <span className={`block w-full truncate text-center text-[9px] font-semibold leading-none ${getCalendarRequestStatusClass(leaveRequest?.status || fallbackLeaveStatus || '')}`}>
                                        {getCalendarRequestStatusLabel(leaveRequest?.status || fallbackLeaveStatus || '')}
                                      </span>
                                    )}
                                    {!isWeekend && canShowWorkDetails && !leaveRequest && isWorkOrRemote && workDetailsLabel && workDetailsLabel !== 'Praca zdalna' && (
                                      <span className="block w-full truncate text-center text-[10px] font-normal leading-none opacity-90">{workDetailsLabel}</span>
                                    )}
                                  </div>
                                </td>
                              );
                            })}
                          </tr>
                        ))}
                      {visibleAvailability.length === 0 && (
                        <tr>
                          <td colSpan={99} className="text-center py-12 text-gray-400 dark:text-gray-500 text-sm">
                            Brak danych
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Create Leave Request Modal */}
        {showForm && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
            <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-xl border border-gray-200 bg-white shadow-xl shadow-black/20 dark:border-gray-700 dark:bg-gray-800 dark:shadow-black/50">
              <div className="flex items-center justify-between border-b border-gray-100 p-6 dark:border-gray-700">
                <div>
                  <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-[#F7941D]">
                    Nowy wniosek
                  </p>
                  <h2 className="text-xl font-bold text-gray-900 dark:text-white">
                    Wniosek o nieobecność
                  </h2>
                </div>
                <button
                  onClick={() => setShowForm(false)}
                  className="rounded-lg p-2 text-gray-400 transition-colors hover:bg-gray-100 hover:text-gray-600 dark:hover:bg-gray-700 dark:hover:text-gray-300"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              <form onSubmit={handleSubmit} className="p-6 space-y-4">
                {canViewAllAbsences && (
                  <div>
                    <label className="mb-1 block text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">
                      Pracownik
                    </label>
                    <select
                      value={formUserId}
                      onChange={e => setFormUserId(e.target.value)}
                      className="h-10 w-full rounded-lg border border-gray-200 bg-white px-3 text-sm text-gray-900 focus:border-[#F7941D] focus:outline-none focus:ring-2 focus:ring-[#F7941D]/30 dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                    >
                      <option value="">{formatUserName(user)} (Ty)</option>
                      {[...directoryUsers]
                        .sort(compareUsersByLastName)
                        .map(u => (
                          <option key={u.id} value={u.id}>{u.last_name} {u.first_name}</option>
                        ))}
                    </select>
                  </div>
                )}
                <div>
                  <label className="mb-1 block text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">
                    Typ nieobecności *
                  </label>
                  <select
                    value={formData.leave_type}
                    onChange={e =>
                      setFormData({ ...formData, leave_type: e.target.value as LeaveType })
                    }
                    className="h-10 w-full rounded-lg border border-gray-200 bg-white px-3 text-sm text-gray-900 focus:border-[#F7941D] focus:outline-none focus:ring-2 focus:ring-[#F7941D]/30 dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                    required
                  >
                    {(Object.keys(leaveTypeConfig) as LeaveType[])
                      .filter(type => type !== 'occasional_hourly')
                      .map(type => (
                      <option key={type} value={type}>
                        {leaveTypeConfig[type].label}{DEDUCTING_TYPES.includes(type) ? ' (odlicza dni)' : ''}
                      </option>
                    ))}
                  </select>
                </div>

                {isHourlyForm && (
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                    <div>
                      <label className="mb-1 block text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">Dzień *</label>
                      <input
                        type="date"
                        value={formData.start_date}
                        onChange={e => setFormData({ ...formData, start_date: e.target.value })}
                        className="h-10 w-full rounded-lg border border-gray-200 bg-white px-3 text-sm text-gray-900 focus:border-[#F7941D] focus:outline-none focus:ring-2 focus:ring-[#F7941D]/30 dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                        required
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">Od *</label>
                      <input
                        type="time"
                        value={formData.start_time}
                        onChange={e => setFormData({ ...formData, start_time: e.target.value })}
                        className="h-10 w-full rounded-lg border border-gray-200 bg-white px-3 text-sm text-gray-900 focus:border-[#F7941D] focus:outline-none focus:ring-2 focus:ring-[#F7941D]/30 dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                        required
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">Do *</label>
                      <input
                        type="time"
                        value={formData.end_time}
                        onChange={e => setFormData({ ...formData, end_time: e.target.value })}
                        className="h-10 w-full rounded-lg border border-gray-200 bg-white px-3 text-sm text-gray-900 focus:border-[#F7941D] focus:outline-none focus:ring-2 focus:ring-[#F7941D]/30 dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                        required
                      />
                    </div>
                    <p className="sm:col-span-3 text-xs text-gray-500 dark:text-gray-400">
                      Godziny zostaną odjęte z puli urlopu wypoczynkowego (przeliczone wg etatu).
                    </p>
                  </div>
                )}

                {!isHourlyForm && (<>
                <div>
                  <label className="mb-2 block text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">
                    Sposób wyboru terminu
                  </label>
                  <div className="grid grid-cols-2 rounded-lg border border-gray-200 bg-gray-50 p-1 dark:border-gray-600 dark:bg-gray-700/50">
                    <button
                      type="button"
                      onClick={() => setLeaveDateMode('range')}
                      className={`h-9 rounded-md px-3 text-sm font-semibold transition-colors ${
                        leaveDateMode === 'range'
                          ? 'bg-[#F7941D] text-white shadow-sm'
                          : 'text-gray-500 hover:text-gray-800 dark:text-gray-300 dark:hover:text-white'
                      }`}
                    >
                      Jeden zakres
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setLeaveDateMode('multiple');
                        setOneDayLeave(false);
                      }}
                      className={`h-9 rounded-md px-3 text-sm font-semibold transition-colors ${
                        leaveDateMode === 'multiple'
                          ? 'bg-[#F7941D] text-white shadow-sm'
                          : 'text-gray-500 hover:text-gray-800 dark:text-gray-300 dark:hover:text-white'
                      }`}
                    >
                      Pojedyncze dni
                    </button>
                  </div>
                </div>

                {leaveDateMode === 'range' ? (
                  <>
                    <label className="flex cursor-pointer items-center gap-2">
                      <input
                        type="checkbox"
                        checked={oneDayLeave}
                        onChange={e => {
                          setOneDayLeave(e.target.checked);
                          if (e.target.checked) setFormData(prev => ({ ...prev, end_date: '' }));
                        }}
                        className="h-4 w-4 rounded border-gray-300 text-[#F7941D] focus:ring-[#F7941D]"
                      />
                      <span className="text-sm text-gray-700 dark:text-gray-300">Nieobecność 1-dniowa</span>
                    </label>

                    <div className={`grid grid-cols-1 gap-4 ${oneDayLeave ? '' : 'sm:grid-cols-2'}`}>
                      <div>
                        <label className="mb-1 block text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">
                          {oneDayLeave ? 'Data nieobecności *' : 'Data początkowa *'}
                        </label>
                        <input
                          type="date"
                          value={formData.start_date}
                          onChange={e => setFormData({ ...formData, start_date: e.target.value })}
                          className="h-10 w-full rounded-lg border border-gray-200 bg-white px-3 text-sm text-gray-900 focus:border-[#F7941D] focus:outline-none focus:ring-2 focus:ring-[#F7941D]/30 dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                          required
                        />
                      </div>
                      {!oneDayLeave && (
                        <div>
                          <label className="mb-1 block text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">
                            Data końcowa *
                          </label>
                          <input
                            type="date"
                            value={formData.end_date}
                            min={formData.start_date || undefined}
                            onChange={e => setFormData({ ...formData, end_date: e.target.value })}
                            className="h-10 w-full rounded-lg border border-gray-200 bg-white px-3 text-sm text-gray-900 focus:border-[#F7941D] focus:outline-none focus:ring-2 focus:ring-[#F7941D]/30 dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                            required
                          />
                        </div>
                      )}
                    </div>
                  </>
                ) : (
                  <div className="rounded-lg border border-gray-200 bg-gray-50/70 p-4 dark:border-gray-700 dark:bg-gray-900/30">
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
                      <div className="min-w-0 flex-1">
                        <label className="mb-1 block text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">
                          Dodaj dzień nieobecności
                        </label>
                        <input
                          type="date"
                          value={multipleDateDraft}
                          onChange={e => setMultipleDateDraft(e.target.value)}
                          onKeyDown={event => {
                            if (event.key === 'Enter') {
                              event.preventDefault();
                              addSelectedLeaveDate();
                            }
                          }}
                          className="h-10 w-full rounded-lg border border-gray-200 bg-white px-3 text-sm text-gray-900 focus:border-[#F7941D] focus:outline-none focus:ring-2 focus:ring-[#F7941D]/30 dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                        />
                      </div>
                      <button
                        type="button"
                        onClick={addSelectedLeaveDate}
                        className="inline-flex h-10 items-center justify-center gap-2 rounded-lg border border-gray-200 bg-white px-4 text-sm font-semibold text-gray-700 transition-colors hover:border-[#F7941D]/40 hover:text-[#F7941D] dark:border-gray-600 dark:bg-gray-700 dark:text-gray-200"
                      >
                        <Plus className="h-4 w-4" />
                        Dodaj dzień
                      </button>
                    </div>

                    {selectedLeaveDates.length > 0 ? (
                      <div className="mt-4 space-y-2">
                        <div className="flex items-center justify-between gap-3">
                          <p className="text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">
                            Wybrane dni ({selectedLeaveDates.length})
                          </p>
                          <button
                            type="button"
                            onClick={() => setSelectedLeaveDates([])}
                            className="text-xs font-semibold text-gray-500 hover:text-red-600 dark:text-gray-400"
                          >
                            Wyczyść
                          </button>
                        </div>
                        {selectedLeaveDates.map(date => (
                          <div
                            key={date}
                            className="flex min-h-10 items-center justify-between gap-3 rounded-lg border border-gray-200 bg-white px-3 py-2 dark:border-gray-600 dark:bg-gray-700"
                          >
                            <span className="flex items-center gap-2 text-sm font-medium text-gray-800 dark:text-gray-100">
                              <CalendarDays className="h-4 w-4 text-[#F7941D]" />
                              {formatSelectedLeaveDate(date)}
                            </span>
                            <button
                              type="button"
                              onClick={() => setSelectedLeaveDates(currentDates => currentDates.filter(item => item !== date))}
                              className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-gray-400 transition-colors hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-900/20"
                              aria-label={`Usuń datę ${formatSelectedLeaveDate(date)}`}
                            >
                              <X className="h-4 w-4" />
                            </button>
                          </div>
                        ))}
                        <p className="pt-1 text-xs leading-5 text-gray-500 dark:text-gray-400">
                          Dla każdego dnia zostanie utworzony osobny wniosek z tym samym typem i powodem.
                        </p>
                      </div>
                    ) : (
                      <div className="mt-4 rounded-lg border border-dashed border-gray-300 px-4 py-5 text-center dark:border-gray-600">
                        <CalendarDays className="mx-auto h-6 w-6 text-gray-300 dark:text-gray-600" />
                        <p className="mt-2 text-sm text-gray-500 dark:text-gray-400">Nie dodano jeszcze żadnego dnia.</p>
                      </div>
                    )}
                  </div>
                )}
                </>
                )}

                <div>
                  <label className="mb-1 block text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">
                    Powód (opcjonalnie)
                  </label>
                  <textarea
                    value={formData.reason}
                    onChange={e => setFormData({ ...formData, reason: e.target.value })}
                    rows={4}
                    className="w-full rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm text-gray-900 placeholder-gray-400 focus:border-[#F7941D] focus:outline-none focus:ring-2 focus:ring-[#F7941D]/30 dark:border-gray-600 dark:bg-gray-700 dark:text-white dark:placeholder-gray-400"
                    placeholder="Dodatkowe informacje..."
                  />
                </div>

                <div className="flex justify-end gap-3 border-t border-gray-100 pt-4 dark:border-gray-700">
                  <button
                    type="button"
                    onClick={() => setShowForm(false)}
                    disabled={isSubmittingLeave}
                    className="inline-flex h-10 items-center justify-center rounded-lg border border-gray-200 bg-white px-4 text-sm font-semibold text-gray-600 transition-colors hover:bg-gray-50 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-300 dark:hover:bg-gray-600"
                  >
                    Anuluj
                  </button>
                  <button
                    type="submit"
                    disabled={
                      isSubmittingLeave ||
                      (leaveDateMode === 'multiple' && selectedLeaveDates.length === 0)
                    }
                    className="inline-flex h-10 items-center justify-center gap-2 rounded-lg bg-[#F7941D] px-4 text-sm font-semibold text-white transition-colors hover:bg-[#e08317] disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {isSubmittingLeave && <Loader2 className="h-4 w-4 animate-spin" />}
                    {leaveDateMode === 'multiple'
                      ? `Złóż ${getLeaveRequestCountLabel(selectedLeaveDates.length)}`
                      : 'Złóż wniosek'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}
      </div>

      <ConfirmDialog
        isOpen={showOpeningConfirm && Boolean(managementOpening)}
        onClose={() => { if (!isConfirmingOpening) setShowOpeningConfirm(false); }}
        onConfirm={handleConfirmYearOpening}
        title={`Zatwierdź przygotowanie ${managementYear}`}
        message={`Zatwierdzasz wyłącznie zapisane limity na ${managementYear}, nie wnioski urlopowe. Otwarcie nastąpi najwcześniej 1 stycznia ${managementYear}. Oczekujące wnioski z ${managementYear - 1} nie blokują otwarcia; po ich rozpatrzeniu zaległości zostaną przeliczone. Zatwierdzenie przygotowania nie zmienia teraz bieżących sald.`}
        confirmText="Zatwierdź przygotowanie"
        variant="info"
        icon="info"
        loading={isConfirmingOpening}
      />

      <ConfirmDialog
        isOpen={cancelId !== null}
        onClose={() => setCancelId(null)}
        onConfirm={handleAdminCancel}
        title="Anuluj wniosek"
        message="Czy na pewno chcesz anulować ten wniosek urlopowy?"
        confirmText="Anuluj wniosek"
        cancelText="Wróć"
        variant="danger"
        icon="warning"
      />
    </MainLayout>
  );
};

export default Absences;
