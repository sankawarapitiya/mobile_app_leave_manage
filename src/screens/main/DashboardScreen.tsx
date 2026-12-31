import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  RefreshControl,
  Pressable,
  Alert,
  Platform,
  PanResponder,
  Modal,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  Plus,
  Calendar,
  Sparkles,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  Check,
  X,
  Gift,
  Building2,
  Clock,
  Fingerprint,
  RefreshCw,
  CalendarDays,
  Timer,
  AlertCircle,
  CheckCircle2,
  Volume2,
  VolumeX,
} from 'lucide-react-native';
import { useShallow } from 'zustand/react/shallow';
import { useTheme } from '../../theme/ThemeContext';
import { useAuthStore } from '../../store/useAuthStore';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { firebaseInitError, isFirebaseConfigured } from '../../services/firebase/config';
import { leaveService } from '../../services/firebase/leaveService';
import {
  LeaveRequest,
  UserLeaveBalances,
  CompanyHoliday,
  AppUpdateInfo,
} from '../../types';
import { AnimatedHeader } from '../../components/AnimatedHeader';
import { LeaveBalanceRingCard } from '../../components/LeaveBalanceRingCard';
import { LeaveRequestCard } from '../../components/LeaveRequestCard';
import { DashboardSkeleton } from '../../components/SkeletonLoader';
import { AppUpdateBanner } from '../../components/AppUpdateBanner';
import { AppUpdateModal } from '../../components/AppUpdateModal';
import { checkForAppUpdate } from '../../services/updateService';
import { LinearGradient } from 'expo-linear-gradient';
import { formatDate, formatShortDate } from '../../utils/dateUtils';
import { palette } from '../../theme/colors';
import { triggerHaptic } from '../../utils/haptics';
import { toast } from '../../utils/toast';
import { useResponsiveLayout } from '../../utils/responsive';
import {
  computeDepartureTargets,
  CountdownDepartureMode,
  DEFAULT_SHIFT_CONFIG,
  HolidayEntry,
} from '../../utils/shiftRules';

const COUNTDOWN_MODE_STORAGE_KEY = 'countdown_departure_mode_v1';

function formatMinsAsClockTime(totalMins: number): string {
  const normalized = ((Math.round(totalMins) % 1440) + 1440) % 1440;
  const hrs = Math.floor(normalized / 60);
  const mins = String(normalized % 60).padStart(2, '0');
  const suffix = hrs >= 12 ? 'PM' : 'AM';
  const h12 = hrs % 12 === 0 ? 12 : hrs % 12;
  return `${h12}:${mins} ${suffix}`;
}

function playFullDayCompleteCue(title: string, body: string) {
  triggerHaptic.success();
  if (Platform.OS !== 'web' || typeof window === 'undefined') return;

  // Pleasant 3-note completion chime (C5 -> E5 -> G5)
  try {
    const AudioCtx = (window as any).AudioContext || (window as any).webkitAudioContext;
    if (AudioCtx) {
      const ctx = new AudioCtx();
      const notes = [523.25, 659.25, 783.99];
      notes.forEach((freq, i) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        const t = ctx.currentTime + i * 0.14;
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, t);
        gain.gain.setValueAtTime(0.11, t);
        gain.gain.exponentialRampToValueAtTime(0.001, t + 0.35);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(t);
        osc.stop(t + 0.36);
      });
    }
  } catch {
    // Ignore autoplay restrictions
  }

  try {
    const WebNotif = (window as any).Notification;
    if (WebNotif) {
      if (WebNotif.permission === 'granted') {
        new WebNotif(title, { body });
      } else if (WebNotif.permission === 'default') {
        WebNotif.requestPermission()
          .then((perm: string) => {
            if (perm === 'granted') new WebNotif(title, { body });
          })
          .catch(() => {});
      }
    }
  } catch {
    // Ignore unsupported environments
  }
}

function parseTimeOnDate(dateStr: string, hhmm: string): Date | null {
  const parts = String(dateStr || '').split('-').map(Number);
  if (parts.length !== 3 || parts.some(isNaN)) return null;
  const m = String(hhmm || '').trim().match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?$/i);
  if (!m) return null;
  let hours = parseInt(m[1], 10);
  const mins = parseInt(m[2], 10);
  const secs = m[3] ? parseInt(m[3], 10) : 0;
  const meridiem = m[4]?.toUpperCase();
  if (meridiem === 'PM' && hours < 12) hours += 12;
  if (meridiem === 'AM' && hours === 12) hours = 0;
  return new Date(parts[0], parts[1] - 1, parts[2], hours, mins, secs, 0);
}

function formatCountdownHms(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function formatClockTime(date: Date): string {
  const hrs = date.getHours();
  const mins = String(date.getMinutes()).padStart(2, '0');
  const suffix = hrs >= 12 ? 'PM' : 'AM';
  const h12 = hrs % 12 === 0 ? 12 : hrs % 12;
  return `${h12}:${mins} ${suffix}`;
}

export const DashboardScreen: React.FC<{ navigation: any }> = ({ navigation }) => {
  const insets = useSafeAreaInsets();
  const { colors, typography, borderRadius, elevation, isDark } = useTheme();
  const { isCompact, horizontalPadding, gridGap } = useResponsiveLayout();
  const {
    user,
    currentOrgId,
    currentOrgName,
    recentPunches,
    dailyAttendance,
    workingShift,
    syncError,
    loadRecentPunches,
  } = useAuthStore(
    useShallow((s) => ({
      user: s.user,
      currentOrgId: s.currentOrgId,
      currentOrgName: s.currentOrgName,
      recentPunches: s.recentPunches,
      dailyAttendance: s.dailyAttendance,
      workingShift: s.workingShift,
      syncError: s.syncError,
      loadRecentPunches: s.loadRecentPunches,
    }))
  );

  const userId = user?.uid;
  const targetOrg = user?.orgId || currentOrgId;
  const fpId = user?.fingerprintId || user?.fingerprint_id || user?.rawUserId;
  const subKey = userId ? `${userId}_${targetOrg || ''}` : '';

  const [balances, setBalances] = useState<UserLeaveBalances | null>(null);
  const [requests, setRequests] = useState<LeaveRequest[]>([]);
  const [holidays, setHolidays] = useState<CompanyHoliday[]>([]);
  const [loadedKey, setLoadedKey] = useState<string>('');
  const [refreshing, setRefreshing] = useState(false);
  const [attendanceViewMode, setAttendanceViewMode] = useState<'daily' | 'monthly' | 'raw'>('daily');
  const [monthlyCursor, setMonthlyCursor] = useState<{ year: number; month: number }>(() => {
    const d = new Date();
    return { year: d.getFullYear(), month: d.getMonth() };
  });
  const lastDailyTapRef = useRef<number>(0);
  const [countdownNowMs, setCountdownNowMs] = useState<number>(() => Date.now());
  const [countdownSoundEnabled, setCountdownSoundEnabled] = useState<boolean>(true);
  const [departureMode, setDepartureMode] = useState<CountdownDepartureMode>('full_day');
  const [showDepartureModal, setShowDepartureModal] = useState<boolean>(false);
  const notifiedFullDayKeyRef = useRef<string>('');
  const prevRemainingMsRef = useRef<number | null>(null);
  const prevDepartureModeRef = useRef<CountdownDepartureMode>('full_day');

  // Restore today's selected countdown departure mode (auto-resets on a new day)
  useEffect(() => {
    let isMounted = true;
    AsyncStorage.getItem(COUNTDOWN_MODE_STORAGE_KEY)
      .then((raw) => {
        if (!isMounted || !raw) return;
        const parsed = JSON.parse(raw);
        const now = new Date();
        const todayStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
        if (
          parsed?.date === todayStr &&
          (parsed.mode === 'full_day' || parsed.mode === 'short_leave' || parsed.mode === 'half_day')
        ) {
          setDepartureMode(parsed.mode);
        }
      })
      .catch(() => {});
    return () => {
      isMounted = false;
    };
  }, []);

  const handleSelectDepartureMode = useCallback((mode: CountdownDepartureMode, todayStr: string) => {
    triggerHaptic.selection();
    setDepartureMode(mode);
    setShowDepartureModal(false);
    AsyncStorage.setItem(
      COUNTDOWN_MODE_STORAGE_KEY,
      JSON.stringify({ date: todayStr, mode })
    ).catch(() => {});
  }, []);

  // App Update states
  const [availableUpdate, setAvailableUpdate] = useState<AppUpdateInfo | null>(null);
  const [showUpdateModal, setShowUpdateModal] = useState(false);
  const [dismissedUpdateVersion, setDismissedUpdateVersion] = useState<string | null>(null);

  const loading = Boolean(subKey) && loadedKey !== subKey;

  // Check for app updates on mount
  useEffect(() => {
    let isMounted = true;
    checkForAppUpdate(targetOrg).then((res) => {
      if (isMounted && res.isUpdateAvailable && res.updateInfo) {
        setAvailableUpdate(res.updateInfo);
        if (res.updateInfo.forceUpdate) {
          setShowUpdateModal(true);
        }
      }
    });
    return () => {
      isMounted = false;
    };
  }, [targetOrg]);

  useEffect(() => {
    if (!userId || !subKey) return;

    // Smooth loading safety timer (max 2.5s fallback)
    const safetyTimer = setTimeout(() => {
      setLoadedKey(subKey);
    }, 2500);

    // Subscribe to Balances (resolving cloud leave balances via fingerprintId / rawUserId / uid)
    const unsubBalances = leaveService.subscribeToUserBalances(
      userId,
      (data) => {
        setBalances(data);
      },
      targetOrg,
      fpId
    );

    // Subscribe to User Leave Requests
    const unsubRequests = leaveService.subscribeToUserRequests(
      userId,
      (data) => {
        setRequests(data);
        setLoadedKey(subKey);
      },
      targetOrg,
      fpId
    );

    // Subscribe to Company Holidays under organization in Firestore
    const unsubHolidays = leaveService.subscribeToCompanyHolidays((data) => {
      setHolidays(data);
    }, targetOrg);

    // Load recent biometric punches
    loadRecentPunches();

    return () => {
      clearTimeout(safetyTimer);
      unsubBalances();
      unsubRequests();
      unsubHolidays();
    };
  }, [userId, targetOrg, fpId, subKey, loadRecentPunches]);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    triggerHaptic.selection();
    await Promise.all([
      loadRecentPunches(),
      checkForAppUpdate(targetOrg).then((res) => {
        if (res.isUpdateAvailable && res.updateInfo) {
          setAvailableUpdate(res.updateInfo);
        }
      }),
      new Promise((r) => setTimeout(r, 600)),
    ]);
    setRefreshing(false);
  }, [loadRecentPunches, targetOrg]);

  const handleCancelRequest = useCallback(
    (requestId: string) => {
      if (!userId) return;
      triggerHaptic.warning();
      Alert.alert(
        'Cancel Leave Request',
        'Are you sure you want to cancel this pending leave request? Your balance will be restored.',
        [
          { text: 'Keep It', style: 'cancel' },
          {
            text: 'Cancel Request',
            style: 'destructive',
            onPress: async () => {
              await leaveService.cancelLeaveRequest(requestId, userId, targetOrg);
              triggerHaptic.success();
              toast.success('Leave request cancelled', 'Your leave balance has been restored.');
            },
          },
        ]
      );
    },
    [userId, targetOrg]
  );

  const { quotaBalances, quotaFreeBalances, balanceRows } = useMemo(() => {
    const all = balances?.balances || [];

    const isCoreLeave = (b: any) => {
      const code = String(b.code || '').toUpperCase();
      const name = String(b.leaveTypeName || '').toLowerCase();
      return (
        code === 'CAS' ||
        code === 'MED' ||
        code === 'SICK' ||
        code === 'ANNUAL' ||
        code === 'VAC' ||
        name.includes('casual') ||
        name.includes('medical') ||
        name.includes('sick')
      );
    };

    const withQuota = all.filter(
      (b) =>
        isCoreLeave(b) ||
        b.allocatedDays + (b.carriedForwardDays || 0) > 0 ||
        b.usedDays > 0
    );
    const quotaFree = all.filter(
      (b) =>
        !isCoreLeave(b) &&
        b.allocatedDays + (b.carriedForwardDays || 0) === 0 &&
        b.usedDays === 0
    );

    const unsortedRings = withQuota.length > 0 ? withQuota : all;
    const displayRings = [...unsortedRings].sort((a, b) => {
      const getPriority = (item: any) => {
        const c = String(item.code || '').toUpperCase();
        const n = String(item.leaveTypeName || '').toLowerCase();
        if (c === 'CAS' || n.includes('casual')) return 1;
        if (c === 'MED' || c === 'SICK' || n.includes('medical') || n.includes('sick')) return 2;
        if (c === 'VAC' || c === 'ANNUAL' || n.includes('annual')) return 3;
        if (c === 'DL' || c === 'DUTY' || n.includes('duty')) return 4;
        if (c === 'CO' || c === 'COMP' || n.includes('comp')) return 5;
        return 10;
      };
      return getPriority(a) - getPriority(b);
    });

    const rows: [typeof displayRings[number], typeof displayRings[number] | undefined][] = [];
    for (let i = 0; i < displayRings.length; i += 2) {
      rows.push([displayRings[i], displayRings[i + 1]]);
    }
    return {
      quotaBalances: withQuota,
      quotaFreeBalances: quotaFree,
      balanceRows: rows,
    };
  }, [balances]);

  const goPrevMonth = useCallback(() => {
    triggerHaptic.selection();
    setMonthlyCursor((prev) => {
      if (prev.month === 0) return { year: prev.year - 1, month: 11 };
      return { year: prev.year, month: prev.month - 1 };
    });
  }, []);

  const goNextMonth = useCallback(() => {
    const nowD = new Date();
    const curY = nowD.getFullYear();
    const curM = nowD.getMonth();
    setMonthlyCursor((prev) => {
      if (prev.year > curY || (prev.year === curY && prev.month >= curM)) return prev;
      triggerHaptic.selection();
      if (prev.month === 11) return { year: prev.year + 1, month: 0 };
      return { year: prev.year, month: prev.month + 1 };
    });
  }, []);

  const handleDailyTabPress = useCallback(() => {
    const nowTs = Date.now();
    const delta = nowTs - lastDailyTapRef.current;
    lastDailyTapRef.current = nowTs;
    triggerHaptic.selection();

    if (delta > 0 && delta < 380) {
      lastDailyTapRef.current = 0;
      if (attendanceViewMode === 'monthly') {
        setAttendanceViewMode('daily');
      } else {
        const d = new Date();
        setMonthlyCursor({ year: d.getFullYear(), month: d.getMonth() });
        setAttendanceViewMode('monthly');
      }
      return;
    }

    if (attendanceViewMode !== 'daily') {
      setAttendanceViewMode('daily');
    }
  }, [attendanceViewMode]);

  const monthlySwipeResponder = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_evt, gestureState) =>
          Math.abs(gestureState.dx) > 26 && Math.abs(gestureState.dx) > Math.abs(gestureState.dy) * 1.35,
        onPanResponderRelease: (_evt, gestureState) => {
          if (gestureState.dx > 40) {
            // Swipe right -> previous month
            goPrevMonth();
          } else if (gestureState.dx < -40) {
            // Swipe left -> next month
            goNextMonth();
          }
        },
      }),
    [goPrevMonth, goNextMonth]
  );

  const monthlyAttendanceData = useMemo(() => {
    const ymPrefix = `${monthlyCursor.year}-${String(monthlyCursor.month + 1).padStart(2, '0')}`;
    const rows = (dailyAttendance || [])
      .filter((d) => String(d.date || '').startsWith(ymPrefix))
      .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));

    const totalDays = rows.length;
    let fullDays = 0;
    let graceOrHalfDays = 0;
    let totalMinutes = 0;

    rows.forEach((d) => {
      const st = String(d.dailyStatus || '').toLowerCase();
      if (st.includes('full day')) fullDays += 1;
      else if (st.includes('grace') || st.includes('half') || st.includes('late') || st.includes('short')) {
        graceOrHalfDays += 1;
      }
      totalMinutes += Number(d.workedMinutes) || 0;
    });

    const totalHrs = Math.floor(totalMinutes / 60);
    const totalRemMins = Math.round(totalMinutes % 60);
    const monthLabel = new Date(monthlyCursor.year, monthlyCursor.month, 1).toLocaleDateString('en-US', {
      month: 'long',
      year: 'numeric',
    });

    const nowD = new Date();
    const isCurrentMonth =
      monthlyCursor.year === nowD.getFullYear() && monthlyCursor.month === nowD.getMonth();

    return {
      rows,
      totalDays,
      fullDays,
      graceOrHalfDays,
      totalHoursFormatted: `${totalHrs}h ${String(totalRemMins).padStart(2, '0')}m`,
      monthLabel,
      isCurrentMonth,
    };
  }, [dailyAttendance, monthlyCursor]);

  const upcomingApprovedLeave = useMemo(() => {
    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);
    return requests.find(
      (r) =>
        (r.status === 'approved' || String(r.status || '').toLowerCase() === 'approved') &&
        Boolean(r.startDate || (r as any).start_date) &&
        !isNaN(new Date(r.startDate || (r as any).start_date).getTime()) &&
        new Date(r.startDate || (r as any).start_date) >= startOfToday
    );
  }, [requests]);

  // Live Departure Countdown based on today's first biometric punch, shift policy & selected mode
  const todayCoverInfo = useMemo(() => {
    const now = new Date(countdownNowMs);
    const todayStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    const currentMonthPrefix = todayStr.slice(0, 7);

    const ownIds = new Set(
      [fpId, user?.rawUserId, user?.uid]
        .filter(Boolean)
        .map((id) => String(id).replace(/^emp_/, '').trim())
    );
    const matchesCurrentUser = (rowUserId?: string) => {
      if (ownIds.size === 0 || !rowUserId) return true;
      const clean = String(rowUserId).replace(/^emp_/, '').trim();
      return ownIds.has(clean) || ownIds.has(String(rowUserId).trim());
    };

    const rowsToday = (dailyAttendance || []).filter((d) => d.date === todayStr);
    const todayRow = rowsToday.find((d) => matchesCurrentUser(d.userId)) || rowsToday[0];
    if (!todayRow) return null;

    // Disappear once the employee has already punched out (check-out punch recorded)
    const rawOut = String(todayRow.checkOutTime || '').trim();
    const hasCheckedOut =
      (todayRow.punchCount || 0) >= 2 ||
      (Boolean(rawOut) && rawOut !== '-' && rawOut !== '--' && rawOut.toLowerCase() !== 'pending');
    if (hasCheckedOut) return null;

    let checkInDate: Date | null = null;
    const firstPunchTime = todayRow.punches?.[0]?.punchTime;
    if (firstPunchTime) {
      checkInDate = parseTimeOnDate(todayStr, firstPunchTime);
      if (!checkInDate) {
        const parsed = new Date(firstPunchTime);
        if (!isNaN(parsed.getTime())) checkInDate = parsed;
      }
    }
    if (!checkInDate && todayRow.checkInTime) {
      checkInDate = parseTimeOnDate(todayStr, todayRow.checkInTime);
    }
    if (!checkInDate) return null;

    // Count monthly Short Leaves already consumed this month (excluding today)
    const shortLeavesUsedThisMonth = (dailyAttendance || []).reduce((count, row) => {
      if (!row.date || !row.date.startsWith(currentMonthPrefix) || row.date === todayStr) return count;
      if (todayRow.userId && row.userId && row.userId !== todayRow.userId) return count;
      const ci = String(row.checkInLabel || '').toLowerCase();
      const st = String(row.dailyStatus || '').toLowerCase();
      if (ci.includes('morning short leave') || st.includes('short leave')) {
        return count + 1;
      }
      return count;
    }, 0);

    const holidayEntries: HolidayEntry[] = (holidays || []).map((h) => ({
      holidayDate: h.date,
      name: h.title || (h as any).name || 'Holiday',
      isRecurring: Boolean((h as any).isRecurring),
    }));

    const checkInMins = checkInDate.getHours() * 60 + checkInDate.getMinutes();
    const shiftCfg = workingShift || DEFAULT_SHIFT_CONFIG;
    const targets = computeDepartureTargets(checkInMins, shiftCfg, shortLeavesUsedThisMonth, {
      dateStr: todayStr,
      holidays: holidayEntries,
    });

    const activeMode: CountdownDepartureMode = targets.options[departureMode]?.available
      ? departureMode
      : targets.defaultMode;
    const activeOption = targets.options[activeMode];
    const targetMins =
      activeOption.targetMinutes ??
      targets.options.full_day.targetMinutes ??
      checkInMins + Math.round((Number(shiftCfg.fullDayHours) || 7.75) * 60);

    const [yr, mo, dy] = todayStr.split('-').map(Number);
    const targetEndDate = new Date(yr, mo - 1, dy, Math.floor(targetMins / 60), targetMins % 60, 0, 0);
    const targetEndMs = targetEndDate.getTime();

    const totalSpanMs = Math.max(1, targetEndMs - checkInDate.getTime());
    const elapsedMs = Math.max(0, countdownNowMs - checkInDate.getTime());
    const remainingMs = Math.max(0, targetEndMs - countdownNowMs);
    const progressPct = Math.min(100, Math.round((elapsedMs / totalSpanMs) * 100));

    return {
      todayStr,
      checkInDate,
      targetEndDate,
      activeMode,
      activeOption,
      targets,
      fullDayHours: Number(shiftCfg.fullDayHours) > 0 ? Number(shiftCfg.fullDayHours) : 7.75,
      remainingMs,
      progressPct,
      isCompleted: remainingMs === 0,
      isLateCovering: targets.isLateCovering,
    };
  }, [dailyAttendance, workingShift, holidays, countdownNowMs, departureMode, fpId, user?.rawUserId, user?.uid]);

  const hasTodayCover = Boolean(todayCoverInfo);

  // 1-second timer while today's check-in exists
  useEffect(() => {
    if (!hasTodayCover) return;
    const timer = setInterval(() => {
      setCountdownNowMs(Date.now());
    }, 1000);
    return () => clearInterval(timer);
  }, [hasTodayCover]);

  // Trigger completion notification with sound once when the selected countdown finishes
  useEffect(() => {
    if (!todayCoverInfo) {
      prevRemainingMsRef.current = null;
      return;
    }
    const { todayStr, remainingMs, targetEndDate, activeMode } = todayCoverInfo;
    if (prevDepartureModeRef.current !== activeMode) {
      prevDepartureModeRef.current = activeMode;
      prevRemainingMsRef.current = remainingMs;
      return;
    }
    const prevRem = prevRemainingMsRef.current;
    prevRemainingMsRef.current = remainingMs;
    const notifKey = `${todayStr}_${activeMode}`;

    if (
      remainingMs === 0 &&
      prevRem !== null &&
      prevRem > 0 &&
      notifiedFullDayKeyRef.current !== notifKey
    ) {
      notifiedFullDayKeyRef.current = notifKey;
      const clockStr = formatClockTime(targetEndDate);
      const title =
        activeMode === 'short_leave'
          ? 'Short Leave Time Reached!'
          : activeMode === 'half_day'
          ? 'Half Day Time Completed!'
          : 'Full Day Cover Time Completed!';
      const body =
        activeMode === 'short_leave'
          ? `You reached your Evening Short Leave time (${clockStr}). You may check out now.`
          : activeMode === 'half_day'
          ? `You reached your Half Day target (${clockStr}). You may check out now.`
          : `You reached your full-day target (${clockStr}). You may check out now.`;
      if (countdownSoundEnabled) {
        playFullDayCompleteCue(title, body);
      } else {
        triggerHaptic.success();
      }
      toast.success(title, body);
    }
  }, [todayCoverInfo, countdownSoundEnabled]);

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <AnimatedHeader />

      <ScrollView
        contentContainerStyle={[
          styles.scrollContent,
          {
            paddingHorizontal: horizontalPadding,
            paddingTop: 14,
            paddingBottom: insets.bottom + 104,
            gap: isCompact ? 16 : 20,
          },
        ]}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={colors.primary}
          />
        }
      >
        {loading && !balances ? (
          <DashboardSkeleton />
        ) : (
          <>
            {/* App Update Banner (if available and not dismissed) */}
            {availableUpdate && dismissedUpdateVersion !== availableUpdate.version && (
              <AppUpdateBanner
                updateInfo={availableUpdate}
                onPress={() => setShowUpdateModal(true)}
                onDismiss={() => setDismissedUpdateVersion(availableUpdate.version)}
              />
            )}

            {/* Executive Gradient Organization & Summary Hero Card */}
            <LinearGradient
              colors={
                isDark
                  ? ['#0F172A', '#1E3A8A', '#2563EB']
                  : ['#1E3A8A', '#1D4ED8', '#2563EB']
              }
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 1 }}
              style={[
                styles.heroOrgCard,
                {
                  borderRadius: borderRadius.xl,
                  padding: isCompact ? 14 : 18,
                },
              ]}
            >
              <View style={styles.heroOrgTopRow}>
                <View style={styles.orgBannerLeft}>
                  <View style={styles.heroIconGlass}>
                    <Building2 size={18} color="#FFFFFF" />
                  </View>
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text
                      style={[typography.subtitle1, { color: '#FFFFFF', fontWeight: '800' }]}
                      numberOfLines={1}
                    >
                      {currentOrgName || 'DS Office Lunugamwehera'}
                    </Text>
                    <Text
                      numberOfLines={1}
                      style={[typography.caption, { color: 'rgba(255,255,255,0.78)', fontSize: 11 }]}
                    >
                      Partition: {currentOrgId || 'DSOFFICE_LUNUGAMWEHERA'}
                    </Text>
                  </View>
                </View>

                <View style={styles.heroSyncPill}>
                  <View
                    style={[
                      styles.liveDot,
                      {
                        backgroundColor: !isFirebaseConfigured
                          ? '#FBBF24'
                          : firebaseInitError || syncError
                          ? '#F87171'
                          : '#34D399',
                      },
                    ]}
                  />
                  <Text style={styles.heroSyncText}>
                    {!isFirebaseConfigured
                      ? 'Demo'
                      : firebaseInitError || syncError
                      ? 'Sync Issue'
                      : 'Live'}
                  </Text>
                </View>
              </View>

              <View style={styles.heroStatsStrip}>
                <View style={styles.heroStatItem}>
                  <Text style={styles.heroStatValue}>
                    {quotaBalances.length > 0
                      ? quotaBalances.reduce((acc, b) => acc + Math.max(0, b.remainingDays - (b.pendingDays || 0)), 0)
                      : (balances?.casual.total ?? 21) - (balances?.casual.used ?? 0)}
                  </Text>
                  <Text style={styles.heroStatLabel}>Days Left</Text>
                </View>
                <View style={styles.heroStatDivider} />
                <View style={styles.heroStatItem}>
                  <Text style={styles.heroStatValue}>{recentPunches.length}</Text>
                  <Text style={styles.heroStatLabel}>Recent Punches</Text>
                </View>
                <View style={styles.heroStatDivider} />
                <View style={styles.heroStatItem}>
                  <Text style={styles.heroStatValue}>
                    {requests.filter((r) => r.status === 'pending' || r.status === 'awaiting_confirmation').length}
                  </Text>
                  <Text style={styles.heroStatLabel}>Open Leaves</Text>
                </View>
              </View>
            </LinearGradient>

            {/* KPI Leave Balance Cards Section */}
            <View style={styles.sectionHeaderRow}>
              <View>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  <Text style={[typography.h3, { color: colors.textPrimary }]}>
                    Leave Balances
                  </Text>
                  {balances?.leaveCategoryName ? (
                    <View
                      style={[
                        styles.catBadge,
                        {
                          backgroundColor: (balances.leaveCategoryColor || colors.primary) + '20',
                          borderColor: balances.leaveCategoryColor || colors.primary,
                          borderRadius: borderRadius.sm,
                        },
                      ]}
                    >
                      <Text
                        style={[
                          typography.caption,
                          {
                            color: balances.leaveCategoryColor || colors.primary,
                            fontWeight: '700',
                            fontSize: 10,
                          },
                        ]}
                      >
                        {balances.leaveCategoryName}
                      </Text>
                    </View>
                  ) : null}
                </View>
                <Text style={[typography.caption, { color: colors.textSecondary }]}>
                  Allowance for Year {balances?.year || 2026}
                  {balances?.balances && balances.balances.length > 0
                    ? ` • ${balances.balances.length} Types Active`
                    : ''}
                </Text>
              </View>

              <Pressable
                onPress={() => navigation.navigate('Apply')}
                style={[
                  styles.quickApplyBtn,
                  {
                    backgroundColor: colors.primary,
                    borderRadius: borderRadius.full,
                  },
                ]}
              >
                <Plus size={14} color="#FFFFFF" strokeWidth={2.5} />
                <Text style={[typography.caption, { color: '#FFFFFF', fontWeight: '700' }]}>
                  Apply
                </Text>
              </Pressable>
            </View>

            {/* Dynamic Leave Balance Grid from Cloud Firestore */}
            {balances?.balances && balances.balances.length > 0 ? (
              <View style={[styles.balanceGrid, { gap: gridGap }]}>
                {balanceRows.map(([first, second], rowIdx) => (
                  <View key={`bal_row_${rowIdx}`} style={[styles.gridRow, { gap: gridGap }]}>
                    <LeaveBalanceRingCard
                      title={first.leaveTypeName}
                      code={first.code}
                      total={first.allocatedDays + (first.carriedForwardDays || 0)}
                      used={first.usedDays}
                      pending={first.pendingDays || 0}
                      remaining={first.remainingDays}
                      accentColor={first.color || colors.primary}
                      isPaid={first.isPaid}
                    />
                    {second ? (
                      <LeaveBalanceRingCard
                        title={second.leaveTypeName}
                        code={second.code}
                        total={second.allocatedDays + (second.carriedForwardDays || 0)}
                        used={second.usedDays}
                        pending={second.pendingDays || 0}
                        remaining={second.remainingDays}
                        accentColor={second.color || colors.primary}
                        isPaid={second.isPaid}
                      />
                    ) : (
                      <View style={{ flex: 1, minWidth: 132 }} />
                    )}
                  </View>
                ))}

                {/* Quota-Free Entitlements Badge Row */}
                {quotaFreeBalances.length > 0 && quotaBalances.length > 0 && (
                        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 4 }}>
                          {quotaFreeBalances.map((qf) => (
                            <View
                              key={`qf_${qf.leaveTypeId}`}
                              style={{
                                flexDirection: 'row',
                                alignItems: 'center',
                                gap: 6,
                                paddingVertical: 5,
                                paddingHorizontal: 10,
                                borderRadius: borderRadius.sm,
                                backgroundColor: (qf.color || colors.primary) + '14',
                                borderWidth: 1,
                                borderColor: (qf.color || colors.primary) + '30',
                              }}
                            >
                              <View
                                style={{
                                  width: 6,
                                  height: 6,
                                  borderRadius: 3,
                                  backgroundColor: qf.color || colors.primary,
                                }}
                              />
                              <Text style={[typography.caption, { color: colors.textPrimary, fontWeight: '600' }]}>
                                {qf.leaveTypeName}
                              </Text>
                              <Text style={[typography.caption, { color: colors.textTertiary, fontSize: 11 }]}>
                                • Quota-Free
                              </Text>
                            </View>
                          ))}
                        </View>
                      )}
              </View>
            ) : (
              /* Fallback 2x2 Leave Balance Grid (Using Real Org Policy: Casual 21, Medical 24) */
              <View style={styles.balanceGrid}>
                <View style={styles.gridRow}>
                  <LeaveBalanceRingCard
                    type="casual"
                    title="Casual Leave"
                    code="CAS"
                    total={balances?.casual.total ?? 21}
                    used={balances?.casual.used ?? 0}
                    pending={balances?.casual.pending ?? 0}
                    accentColor={palette.leaveTypes.casual.color}
                  />
                  <LeaveBalanceRingCard
                    type="sick"
                    title="Medical / Sick"
                    code="MED"
                    total={balances?.sick.total ?? 24}
                    used={balances?.sick.used ?? 0}
                    pending={balances?.sick.pending ?? 0}
                    accentColor={palette.leaveTypes.sick.color}
                  />
                </View>

                <View style={styles.gridRow}>
                  <LeaveBalanceRingCard
                    type="duty"
                    title="Duty Leave"
                    code="DL"
                    total={balances?.duty?.total ?? 0}
                    used={balances?.duty?.used ?? 0}
                    pending={balances?.duty?.pending ?? 0}
                    accentColor={palette.leaveTypes.duty.color}
                  />
                  <LeaveBalanceRingCard
                    type="unpaid"
                    title="Unpaid"
                    code="UNPAID"
                    total={balances?.unpaid.used ?? 0}
                    used={balances?.unpaid.used ?? 0}
                    pending={0}
                    accentColor={palette.leaveTypes.unpaid.color}
                  />
                </View>
              </View>
            )}

            {/* Biometric Attendance (SpeedFace) Section */}
            <View style={styles.punchesSection}>
              <View style={styles.sectionTitleRow}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flex: 1 }}>
                  <Fingerprint size={18} color={colors.primary} />
                  <View>
                    <Text style={[typography.subtitle1, { color: colors.textPrimary, fontWeight: '700' }]}>
                      Biometric Attendance
                    </Text>
                    <Text style={[typography.caption, { color: colors.textTertiary, fontSize: 11 }]}>
                      {attendanceViewMode === 'monthly'
                        ? 'Monthly View • Swipe right for previous month'
                        : 'Double-tap Daily for Monthly view'}
                    </Text>
                  </View>
                </View>

                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  {/* View Mode Toggle */}
                  <View
                    style={[
                      styles.toggleTabs,
                      {
                        backgroundColor: colors.surfaceSubtle,
                        borderColor: colors.border,
                        borderRadius: borderRadius.sm,
                      },
                    ]}
                  >
                    <Pressable
                      onPress={handleDailyTabPress}
                      style={[
                        styles.toggleTab,
                        (attendanceViewMode === 'daily' || attendanceViewMode === 'monthly') && {
                          backgroundColor: colors.card,
                          borderRadius: borderRadius.xs,
                          ...elevation.sm,
                        },
                      ]}
                    >
                      <Text
                        style={[
                          typography.caption,
                          {
                            color:
                              attendanceViewMode === 'daily' || attendanceViewMode === 'monthly'
                                ? colors.primary
                                : colors.textTertiary,
                            fontWeight:
                              attendanceViewMode === 'daily' || attendanceViewMode === 'monthly'
                                ? '700'
                                : '500',
                            fontSize: 11,
                          },
                        ]}
                      >
                        {attendanceViewMode === 'monthly' ? 'Monthly' : 'Daily'}
                      </Text>
                    </Pressable>
                    <Pressable
                      onPress={() => {
                        triggerHaptic.selection();
                        setAttendanceViewMode('raw');
                      }}
                      style={[
                        styles.toggleTab,
                        attendanceViewMode === 'raw' && {
                          backgroundColor: colors.card,
                          borderRadius: borderRadius.xs,
                          ...elevation.sm,
                        },
                      ]}
                    >
                      <Text
                        style={[
                          typography.caption,
                          {
                            color: attendanceViewMode === 'raw' ? colors.primary : colors.textTertiary,
                            fontWeight: attendanceViewMode === 'raw' ? '700' : '500',
                            fontSize: 11,
                          },
                        ]}
                      >
                        Logs
                      </Text>
                    </Pressable>
                  </View>

                  <Pressable
                    onPress={() => {
                      triggerHaptic.selection();
                      loadRecentPunches();
                    }}
                    style={[
                      styles.refreshPunchesBtn,
                      {
                        backgroundColor: colors.surfaceSubtle,
                        borderRadius: borderRadius.sm,
                      },
                    ]}
                  >
                    <RefreshCw size={13} color={colors.textSecondary} />
                  </Pressable>
                </View>
              </View>

              {/* Live Departure Countdown Card (Today's Biometric Check-In — Tappable Label to Adjust Mode) */}
              {todayCoverInfo && (() => {
                const modeAccent = todayCoverInfo.isCompleted
                  ? colors.success
                  : todayCoverInfo.activeMode === 'half_day'
                  ? colors.warning
                  : todayCoverInfo.activeMode === 'short_leave'
                  ? '#7C3AED'
                  : colors.primary;
                const modeHeading = todayCoverInfo.isCompleted
                  ? todayCoverInfo.activeMode === 'short_leave'
                    ? 'SHORT LEAVE TIME REACHED'
                    : todayCoverInfo.activeMode === 'half_day'
                    ? 'HALF DAY TIME COMPLETED'
                    : 'FULL DAY COVER TIME COMPLETED'
                  : todayCoverInfo.activeMode === 'short_leave'
                  ? 'EVENING SHORT LEAVE COUNTDOWN'
                  : todayCoverInfo.activeMode === 'half_day'
                  ? 'HALF DAY COUNTDOWN'
                  : todayCoverInfo.isLateCovering
                  ? 'LATE COVER • FULL DAY COUNTDOWN'
                  : 'FULL DAY COVER TIME COUNTDOWN';
                const targetFooterLabel =
                  todayCoverInfo.activeMode === 'short_leave'
                    ? 'Short Leave'
                    : todayCoverInfo.activeMode === 'half_day'
                    ? `Half Day (${todayCoverInfo.activeOption.targetDurationHours ?? 3.5}h)`
                    : `Target (${todayCoverInfo.fullDayHours}h)`;

                return (
                <View
                  style={{
                    backgroundColor: todayCoverInfo.isCompleted ? colors.successBg : colors.card,
                    borderColor: todayCoverInfo.isCompleted ? colors.success : modeAccent + '55',
                    borderWidth: 1.5,
                    borderRadius: borderRadius.lg,
                    padding: 14,
                    marginBottom: 12,
                    gap: 10,
                    ...elevation.sm,
                  }}
                >
                  <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1 }}>
                      {todayCoverInfo.isCompleted ? (
                        <CheckCircle2 size={20} color={colors.success} />
                      ) : (
                        <Timer size={20} color={modeAccent} />
                      )}
                      <View style={{ flex: 1 }}>
                        <Pressable
                          onPress={() => {
                            triggerHaptic.selection();
                            setShowDepartureModal(true);
                          }}
                          accessibilityRole="button"
                          accessibilityLabel="Adjust departure countdown mode"
                          style={({ pressed }) => ({
                            flexDirection: 'row',
                            alignItems: 'center',
                            alignSelf: 'flex-start',
                            gap: 4,
                            paddingHorizontal: 7,
                            paddingVertical: 3,
                            marginLeft: -7,
                            borderRadius: borderRadius.sm,
                            backgroundColor: pressed ? modeAccent + '22' : modeAccent + '12',
                          })}
                        >
                          <Text
                            style={[
                              typography.caption,
                              {
                                color: modeAccent,
                                fontWeight: '800',
                                fontSize: 10.5,
                                letterSpacing: 0.3,
                              },
                            ]}
                            numberOfLines={1}
                          >
                            {modeHeading}
                          </Text>
                          <ChevronDown size={13} color={modeAccent} />
                        </Pressable>
                        <Text
                          style={[
                            typography.h3,
                            {
                              color: todayCoverInfo.isCompleted ? colors.success : colors.textPrimary,
                              fontWeight: '800',
                              fontVariant: ['tabular-nums'],
                              marginTop: 2,
                            },
                          ]}
                        >
                          {todayCoverInfo.isCompleted
                            ? '00:00:00 • Ready to Check Out'
                            : `${formatCountdownHms(todayCoverInfo.remainingMs)} remaining`}
                        </Text>
                      </View>
                    </View>

                    <Pressable
                      onPress={() => {
                        triggerHaptic.selection();
                        setCountdownSoundEnabled((prev) => !prev);
                      }}
                      style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        gap: 4,
                        paddingHorizontal: 8,
                        paddingVertical: 5,
                        borderRadius: borderRadius.full,
                        backgroundColor: colors.surfaceSubtle,
                        borderWidth: 1,
                        borderColor: colors.border,
                      }}
                    >
                      {countdownSoundEnabled ? (
                        <Volume2 size={13} color={modeAccent} />
                      ) : (
                        <VolumeX size={13} color={colors.textTertiary} />
                      )}
                      <Text style={[typography.caption, { color: colors.textSecondary, fontWeight: '700', fontSize: 10.5 }]}>
                        {countdownSoundEnabled ? 'Sound On' : 'Muted'}
                      </Text>
                    </Pressable>
                  </View>

                  {/* Progress Bar */}
                  <View
                    style={{
                      height: 7,
                      borderRadius: borderRadius.full,
                      backgroundColor: colors.surfaceSubtle,
                      overflow: 'hidden',
                    }}
                  >
                    <View
                      style={{
                        height: '100%',
                        width: `${todayCoverInfo.progressPct}%`,
                        backgroundColor: modeAccent,
                        borderRadius: borderRadius.full,
                      }}
                    />
                  </View>

                  <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                    <Text style={[typography.caption, { color: colors.textSecondary, fontSize: 11 }]}>
                      In: <Text style={{ fontWeight: '700', color: colors.textPrimary }}>{formatClockTime(todayCoverInfo.checkInDate)}</Text>
                    </Text>
                    <Text style={[typography.caption, { color: colors.textSecondary, fontSize: 11 }]}>
                      {targetFooterLabel}:{' '}
                      <Text style={{ fontWeight: '700', color: modeAccent }}>
                        {formatClockTime(todayCoverInfo.targetEndDate)}
                      </Text>
                    </Text>
                    <Text style={[typography.caption, { color: colors.textSecondary, fontWeight: '700', fontSize: 11 }]}>
                      {todayCoverInfo.progressPct}%
                    </Text>
                  </View>
                </View>
                );
              })()}

              {(firebaseInitError || syncError) && (
                <Pressable
                  onPress={() => {
                    triggerHaptic.selection();
                    loadRecentPunches();
                  }}
                  style={[
                    styles.emptyPunchesBox,
                    {
                      backgroundColor: colors.dangerBg,
                      borderColor: colors.danger,
                      borderRadius: borderRadius.md,
                      marginBottom: 10,
                      paddingVertical: 12,
                    },
                  ]}
                >
                  <AlertCircle size={20} color={colors.danger} />
                  <Text style={[typography.subtitle2, { color: colors.danger, textAlign: 'center' }]}>
                    {firebaseInitError || syncError}
                  </Text>
                  <Text style={[typography.caption, { color: colors.textSecondary, textAlign: 'center' }]}>
                    Tap here to retry syncing from Cloud Firestore
                  </Text>
                </Pressable>
              )}

              {attendanceViewMode === 'monthly' ? (
                <View
                  {...monthlySwipeResponder.panHandlers}
                  style={{
                    backgroundColor: colors.card,
                    borderColor: colors.border,
                    borderWidth: 1,
                    borderRadius: borderRadius.lg,
                    overflow: 'hidden',
                    ...elevation.sm,
                  }}
                >
                  {/* Month Navigation Bar */}
                  <View
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      paddingHorizontal: 12,
                      paddingVertical: 10,
                      borderBottomWidth: 1,
                      borderBottomColor: colors.border,
                      backgroundColor: colors.surfaceSubtle,
                    }}
                  >
                    <Pressable
                      onPress={goPrevMonth}
                      hitSlop={8}
                      style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        gap: 2,
                        paddingHorizontal: 8,
                        paddingVertical: 4,
                        borderRadius: borderRadius.sm,
                        backgroundColor: colors.card,
                        borderWidth: 1,
                        borderColor: colors.border,
                      }}
                    >
                      <ChevronLeft size={14} color={colors.primary} />
                      <Text style={[typography.caption, { color: colors.primary, fontWeight: '700', fontSize: 11 }]}>
                        Prev
                      </Text>
                    </Pressable>

                    <View style={{ alignItems: 'center' }}>
                      <Text style={[typography.subtitle2, { color: colors.textPrimary, fontWeight: '800' }]}>
                        {monthlyAttendanceData.monthLabel}
                      </Text>
                      <Text style={[typography.caption, { color: colors.textTertiary, fontSize: 10 }]}>
                        Swipe right → previous month
                      </Text>
                    </View>

                    <Pressable
                      onPress={goNextMonth}
                      disabled={monthlyAttendanceData.isCurrentMonth}
                      hitSlop={8}
                      style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        gap: 2,
                        paddingHorizontal: 8,
                        paddingVertical: 4,
                        borderRadius: borderRadius.sm,
                        backgroundColor: colors.card,
                        borderWidth: 1,
                        borderColor: colors.border,
                        opacity: monthlyAttendanceData.isCurrentMonth ? 0.4 : 1,
                      }}
                    >
                      <Text style={[typography.caption, { color: colors.primary, fontWeight: '700', fontSize: 11 }]}>
                        Next
                      </Text>
                      <ChevronRight size={14} color={colors.primary} />
                    </Pressable>
                  </View>

                  {/* Monthly Summary KPI Strip */}
                  <View
                    style={{
                      flexDirection: 'row',
                      paddingHorizontal: 10,
                      paddingVertical: 10,
                      gap: 6,
                      borderBottomWidth: 1,
                      borderBottomColor: colors.border,
                    }}
                  >
                    {[
                      { label: 'Present', val: `${monthlyAttendanceData.totalDays}d`, color: colors.primary },
                      { label: 'Full Day', val: `${monthlyAttendanceData.fullDays}d`, color: colors.success },
                      { label: 'Grace/Half', val: `${monthlyAttendanceData.graceOrHalfDays}d`, color: colors.warning },
                      { label: 'Total Hrs', val: monthlyAttendanceData.totalHoursFormatted, color: colors.textPrimary },
                    ].map((stat) => (
                      <View
                        key={stat.label}
                        style={{
                          flex: 1,
                          backgroundColor: colors.surfaceSubtle,
                          borderRadius: borderRadius.sm,
                          paddingVertical: 6,
                          paddingHorizontal: 6,
                          alignItems: 'center',
                        }}
                      >
                        <Text style={[typography.caption, { color: colors.textTertiary, fontSize: 10 }]}>
                          {stat.label}
                        </Text>
                        <Text
                          numberOfLines={1}
                          style={[typography.caption, { color: stat.color, fontWeight: '800', fontSize: 12, marginTop: 1 }]}
                        >
                          {stat.val}
                        </Text>
                      </View>
                    ))}
                  </View>

                  {/* Tidy Monthly Attendance Table */}
                  {monthlyAttendanceData.rows.length > 0 ? (
                    <View>
                      {/* Table Header */}
                      <View
                        style={{
                          flexDirection: 'row',
                          alignItems: 'center',
                          paddingHorizontal: 12,
                          paddingVertical: 7,
                          backgroundColor: colors.surfaceSubtle,
                          borderBottomWidth: 1,
                          borderBottomColor: colors.border,
                        }}
                      >
                        <Text style={[typography.caption, { flex: 1.35, color: colors.textSecondary, fontWeight: '700', fontSize: 10.5 }]}>
                          DATE
                        </Text>
                        <Text style={[typography.caption, { flex: 0.9, color: colors.textSecondary, fontWeight: '700', fontSize: 10.5, textAlign: 'center' }]}>
                          IN
                        </Text>
                        <Text style={[typography.caption, { flex: 0.9, color: colors.textSecondary, fontWeight: '700', fontSize: 10.5, textAlign: 'center' }]}>
                          OUT
                        </Text>
                        <Text style={[typography.caption, { flex: 0.85, color: colors.textSecondary, fontWeight: '700', fontSize: 10.5, textAlign: 'center' }]}>
                          HRS
                        </Text>
                        <Text style={[typography.caption, { flex: 1.15, color: colors.textSecondary, fontWeight: '700', fontSize: 10.5, textAlign: 'right' }]}>
                          STATUS
                        </Text>
                      </View>

                      {monthlyAttendanceData.rows.map((day, idx) => {
                        const statusStr = String(day.dailyStatus || '');
                        const isFull = statusStr.toLowerCase().includes('full day');
                        const isGraceOrHalf =
                          statusStr.toLowerCase().includes('grace') ||
                          statusStr.toLowerCase().includes('half') ||
                          statusStr.toLowerCase().includes('late');
                        const badgeBg = isFull
                          ? colors.successBg
                          : isGraceOrHalf
                          ? colors.warningBg
                          : colors.surfaceSubtle;
                        const badgeColor = isFull
                          ? colors.success
                          : isGraceOrHalf
                          ? colors.warning
                          : colors.textSecondary;
                        const shortIn = day.checkInTime && day.checkInTime !== '-' ? day.checkInTime.slice(0, 5) : '-';
                        const shortOut = day.checkOutTime && day.checkOutTime !== '-' ? day.checkOutTime.slice(0, 5) : '-';
                        const dayNum = String(day.date || '').slice(8, 10);
                        const shortDay = String(day.dayName || '').slice(0, 3);
                        const compactStatus = isFull
                          ? 'Full'
                          : statusStr.toLowerCase().includes('half')
                          ? 'Half'
                          : statusStr.toLowerCase().includes('grace')
                          ? 'Grace'
                          : day.punchCount === 1
                          ? '1 Punch'
                          : statusStr.slice(0, 10) || '-';

                        return (
                          <View
                            key={day.id}
                            style={{
                              flexDirection: 'row',
                              alignItems: 'center',
                              paddingHorizontal: 12,
                              paddingVertical: 9,
                              borderBottomWidth: idx === monthlyAttendanceData.rows.length - 1 ? 0 : StyleSheet.hairlineWidth,
                              borderBottomColor: colors.border,
                            }}
                          >
                            <View style={{ flex: 1.35 }}>
                              <Text style={[typography.caption, { color: colors.textPrimary, fontWeight: '700', fontSize: 11.5 }]}>
                                {shortDay} {dayNum}
                              </Text>
                              <Text style={[typography.caption, { color: colors.textTertiary, fontSize: 9.5 }]}>
                                {day.date}
                              </Text>
                            </View>
                            <Text style={[typography.caption, { flex: 0.9, color: colors.textPrimary, fontWeight: '600', fontSize: 11, textAlign: 'center', fontVariant: ['tabular-nums'] }]}>
                              {shortIn}
                            </Text>
                            <Text style={[typography.caption, { flex: 0.9, color: colors.textPrimary, fontWeight: '600', fontSize: 11, textAlign: 'center', fontVariant: ['tabular-nums'] }]}>
                              {shortOut}
                            </Text>
                            <Text style={[typography.caption, { flex: 0.85, color: colors.textSecondary, fontWeight: '600', fontSize: 11, textAlign: 'center' }]}>
                              {day.workedFormatted || '-'}
                            </Text>
                            <View style={{ flex: 1.15, alignItems: 'flex-end' }}>
                              <View
                                style={{
                                  backgroundColor: badgeBg,
                                  paddingHorizontal: 7,
                                  paddingVertical: 2,
                                  borderRadius: borderRadius.full,
                                }}
                              >
                                <Text numberOfLines={1} style={[typography.caption, { color: badgeColor, fontWeight: '700', fontSize: 10 }]}>
                                  {compactStatus}
                                </Text>
                              </View>
                            </View>
                          </View>
                        );
                      })}
                    </View>
                  ) : (
                    <View style={{ paddingVertical: 28, paddingHorizontal: 16, alignItems: 'center', gap: 6 }}>
                      <CalendarDays size={28} color={colors.textTertiary} />
                      <Text style={[typography.subtitle2, { color: colors.textPrimary }]}>
                        No Attendance in {monthlyAttendanceData.monthLabel}
                      </Text>
                      <Text style={[typography.caption, { color: colors.textSecondary, textAlign: 'center' }]}>
                        Swipe right or tap Prev to check earlier months.
                      </Text>
                    </View>
                  )}
                </View>
              ) : attendanceViewMode === 'daily' ? (
                dailyAttendance && dailyAttendance.length > 0 ? (
                  <View style={{ gap: 10 }}>
                    {dailyAttendance.slice(0, 10).map((day) => {
                      const statusStr = String(day.dailyStatus || '');
                      const isFullDay = statusStr.includes('Full Day');
                      const isGrace = statusStr.includes('Grace');
                      const isSingle = day.punchCount === 1;

                      const statusBg = isFullDay ? colors.successBg : isGrace ? colors.warningBg : colors.surfaceSubtle;
                      const statusColor = isFullDay ? colors.success : isGrace ? colors.warning : colors.textSecondary;

                      return (
                        <View
                          key={day.id}
                          style={[
                            styles.dailyCard,
                            {
                              backgroundColor: colors.card,
                              borderColor: colors.border,
                              borderRadius: borderRadius.lg,
                              ...elevation.sm,
                            },
                          ]}
                        >
                          {/* Card Header: Employee Name, Date & Overall Daily Status */}
                          <View style={styles.dailyCardHeader}>
                            <View style={{ flexDirection: 'column', gap: 2, flex: 1, marginRight: 8 }}>
                              {Boolean(day.employeeName || day.userId) && (
                                <Text
                                  style={[
                                    typography.subtitle2,
                                    { color: colors.textPrimary, fontWeight: '800', fontSize: 13 },
                                  ]}
                                  numberOfLines={1}
                                >
                                  {day.employeeName || (day.userId ? `Employee #${day.userId}` : 'Employee')}
                                </Text>
                              )}
                              <View style={styles.dailyDatePill}>
                                <CalendarDays size={13} color={colors.primary} />
                                <Text style={[typography.caption, { color: colors.textSecondary, fontWeight: '700' }]}>
                                  {day.date}
                                </Text>
                                <Text style={[typography.caption, { color: colors.textTertiary, fontWeight: '600' }]}>
                                  • {day.dayName}
                                </Text>
                              </View>
                            </View>

                            <View
                              style={[
                                styles.statusBadgePill,
                                { backgroundColor: statusBg, borderRadius: borderRadius.full },
                              ]}
                            >
                              <Text
                                style={[
                                  typography.caption,
                                  { color: statusColor, fontWeight: '700', fontSize: 11 },
                                ]}
                              >
                                {day.dailyStatus}
                              </Text>
                            </View>
                          </View>

                          {/* Split Row: Check-In (First Punch) vs Check-Out (Last Punch) */}
                          <View style={styles.dailyPunchesSplit}>
                            {/* Check-In (First Punch) Box */}
                            <View
                              style={[
                                styles.punchColumnBox,
                                {
                                  backgroundColor: colors.surfaceSubtle,
                                  borderColor: colors.border,
                                  borderRadius: borderRadius.md,
                                },
                              ]}
                            >
                              <View style={styles.punchBoxHeader}>
                                <View style={[styles.punchIndicatorDot, { backgroundColor: colors.success }]} />
                                <Text
                                  style={[
                                    typography.caption,
                                    { color: colors.textSecondary, fontWeight: '700', fontSize: 11 },
                                  ]}
                                >
                                  Check-In (First Punch)
                                </Text>
                              </View>
                              <Text
                                style={[
                                  typography.subtitle1,
                                  { color: colors.textPrimary, fontWeight: '800', fontSize: 16, marginTop: 2 },
                                ]}
                              >
                                {day.checkInTime}
                              </Text>
                              <View
                                style={[
                                  styles.subPill,
                                  {
                                    backgroundColor:
                                      day.checkInLabel === 'On Time'
                                        ? colors.successBg
                                        : day.checkInLabel === 'Grace Applied'
                                        ? colors.warningBg
                                        : colors.dangerBg,
                                    borderRadius: borderRadius.xs,
                                  },
                                ]}
                              >
                                <Text
                                  style={[
                                    typography.caption,
                                    {
                                      color:
                                        day.checkInLabel === 'On Time'
                                          ? colors.success
                                          : day.checkInLabel === 'Grace Applied'
                                          ? colors.warning
                                          : colors.danger,
                                      fontSize: 10,
                                      fontWeight: '700',
                                    },
                                  ]}
                                >
                                  {day.checkInLabel}
                                </Text>
                              </View>
                            </View>

                            {/* Check-Out (Last Punch) Box */}
                            <View
                              style={[
                                styles.punchColumnBox,
                                {
                                  backgroundColor: colors.surfaceSubtle,
                                  borderColor: colors.border,
                                  borderRadius: borderRadius.md,
                                },
                              ]}
                            >
                              <View style={styles.punchBoxHeader}>
                                <View
                                  style={[
                                    styles.punchIndicatorDot,
                                    { backgroundColor: isSingle ? colors.textTertiary : colors.warning },
                                  ]}
                                />
                                <Text
                                  style={[
                                    typography.caption,
                                    { color: colors.textSecondary, fontWeight: '700', fontSize: 11 },
                                  ]}
                                >
                                  Check-Out (Last Punch)
                                </Text>
                              </View>
                              <Text
                                style={[
                                  typography.subtitle1,
                                  {
                                    color: isSingle ? colors.textTertiary : colors.textPrimary,
                                    fontWeight: '800',
                                    fontSize: 16,
                                    marginTop: 2,
                                  },
                                ]}
                              >
                                {day.checkOutTime}
                              </Text>
                              <View
                                style={[
                                  styles.subPill,
                                  {
                                    backgroundColor: isSingle ? colors.surface : colors.warningBg,
                                    borderRadius: borderRadius.xs,
                                  },
                                ]}
                              >
                                <Text
                                  style={[
                                    typography.caption,
                                    {
                                      color: isSingle ? colors.textTertiary : colors.warning,
                                      fontSize: 10,
                                      fontWeight: '700',
                                    },
                                  ]}
                                >
                                  {day.checkOutLabel}
                                </Text>
                              </View>
                            </View>
                          </View>

                          {/* Card Footer: Worked Duration & Punch Count */}
                          <View style={[styles.dailyCardFooter, { borderTopColor: colors.border }]}>
                            <View style={styles.footerItem}>
                              <Timer size={13} color={colors.textSecondary} />
                              <Text style={[typography.caption, { color: colors.textSecondary, fontWeight: '600' }]}>
                                Worked: {day.workedFormatted}
                              </Text>
                            </View>

                            <View style={styles.footerItem}>
                              <Fingerprint size={13} color={colors.primary} />
                              <Text style={[typography.caption, { color: colors.textTertiary, fontSize: 11 }]}>
                                {day.punchCount} {day.punchCount === 1 ? 'Punch' : 'Punches'} • SpeedFace
                              </Text>
                            </View>
                          </View>
                        </View>
                      );
                    })}
                  </View>
                ) : (
                  <View
                    style={[
                      styles.emptyPunchesBox,
                      {
                        backgroundColor: colors.card,
                        borderColor: colors.border,
                        borderRadius: borderRadius.md,
                      },
                    ]}
                  >
                    <Fingerprint size={28} color={colors.textTertiary} />
                    <Text style={[typography.subtitle2, { color: colors.textSecondary, marginTop: 4 }]}>
                      No Daily Attendance Records
                    </Text>
                    <Text style={[typography.caption, { color: colors.textTertiary, textAlign: 'center' }]}>
                      Daily Check-In (First Punch) and Check-Out (Last Punch) will appear here automatically
                    </Text>
                  </View>
                )
              ) : (
                /* Raw Biometric Logs View */
                recentPunches && recentPunches.length > 0 ? (
                  <View style={{ gap: 8 }}>
                    {recentPunches.slice(0, 6).map((punch) => {
                      const stateName = String(punch.punchStateName || '').toLowerCase();
                      const isCheckIn =
                        punch.isFirstPunch ||
                        stateName.includes('first') ||
                        stateName.includes('in');
                      const isCheckOut =
                        punch.isLastPunch ||
                        stateName.includes('last') ||
                        stateName.includes('out');

                      const badgeBg = isCheckIn ? colors.successBg : isCheckOut ? colors.warningBg : colors.surfaceSubtle;
                      const badgeColor = isCheckIn ? colors.success : isCheckOut ? colors.warning : colors.textSecondary;

                      return (
                        <View
                          key={punch.id}
                          style={[
                            styles.punchCard,
                            {
                              backgroundColor: colors.card,
                              borderColor: colors.border,
                              borderRadius: borderRadius.md,
                            },
                          ]}
                        >
                          <View style={styles.punchLeftCol}>
                            <View
                              style={[
                                styles.punchStateBadge,
                                { backgroundColor: badgeBg, borderRadius: borderRadius.sm },
                              ]}
                            >
                              <Text
                                style={[
                                  typography.caption,
                                  { color: badgeColor, fontWeight: '700', fontSize: 11 },
                                ]}
                              >
                                {punch.punchStateName}
                              </Text>
                            </View>
                            <Text
                              style={[
                                typography.subtitle2,
                                { color: colors.textPrimary, marginTop: 4 },
                              ]}
                              numberOfLines={1}
                            >
                              {punch.employeeName || (punch.userId ? `Employee #${punch.userId}` : user?.fullName || 'Employee')}
                            </Text>
                            <Text style={[typography.caption, { color: colors.textSecondary }]}>
                              {punch.department || user?.department || 'General'}
                            </Text>
                          </View>

                          <View style={styles.punchRightCol}>
                            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                              <Clock size={12} color={colors.textTertiary} />
                              <Text
                                style={[
                                  typography.caption,
                                  { color: colors.textPrimary, fontWeight: '600', fontSize: 12 },
                                ]}
                              >
                                {punch.punchTime ? punch.punchTime.slice(11, 19) : '--:--'}
                              </Text>
                            </View>
                            <Text style={[typography.caption, { color: colors.textSecondary, fontSize: 11 }]}>
                              {punch.punchDate || (punch.punchTime ? punch.punchTime.slice(0, 10) : '')}
                            </Text>
                            <View
                              style={[
                                styles.verifyPill,
                                { backgroundColor: colors.surfaceSubtle, borderRadius: borderRadius.full },
                              ]}
                            >
                              <Text
                                style={[
                                  typography.caption,
                                  { color: colors.textTertiary, fontSize: 10 },
                                ]}
                                numberOfLines={1}
                              >
                                {punch.verifyName || 'Biometric'}
                              </Text>
                            </View>
                          </View>
                        </View>
                      );
                    })}
                  </View>
                ) : (
                  <View
                    style={[
                      styles.emptyPunchesBox,
                      {
                        backgroundColor: colors.card,
                        borderColor: colors.border,
                        borderRadius: borderRadius.md,
                      },
                    ]}
                  >
                    <Fingerprint size={28} color={colors.textTertiary} />
                    <Text style={[typography.subtitle2, { color: colors.textSecondary, marginTop: 4 }]}>
                      No Biometric Punches Found
                    </Text>
                    <Text style={[typography.caption, { color: colors.textTertiary, textAlign: 'center' }]}>
                      Attendance logs from SpeedFace biometric terminal will appear here automatically
                    </Text>
                  </View>
                )
              )}
            </View>

            {/* Upcoming Time Off Banner */}
            <View
              style={[
                styles.upcomingBanner,
                {
                  backgroundColor: colors.card,
                  borderColor: colors.border,
                  borderRadius: borderRadius.lg,
                  ...elevation.sm,
                  shadowColor: colors.shadowColor,
                },
              ]}
            >
              <View style={styles.upcomingHeader}>
                <View
                  style={[
                    styles.sparkleIcon,
                    {
                      backgroundColor: colors.primaryLight + '22',
                      borderRadius: borderRadius.full,
                    },
                  ]}
                >
                  <Sparkles size={16} color={colors.primary} />
                </View>
                <Text style={[typography.subtitle2, { color: colors.textPrimary, flex: 1 }]}>
                  Upcoming Time Off
                </Text>
              </View>

              {upcomingApprovedLeave ? (
                <View style={styles.upcomingDetails}>
                  <Text style={[typography.h3, { color: colors.primary }]}>
                    {formatDate(upcomingApprovedLeave.startDate || (upcomingApprovedLeave as any).start_date || '')}
                  </Text>
                  <Text style={[typography.body2, { color: colors.textSecondary }]}>
                    {upcomingApprovedLeave.totalDays ?? (upcomingApprovedLeave as any).daysRequested ?? (upcomingApprovedLeave as any).days_requested ?? (upcomingApprovedLeave as any).days ?? 1} day(s) approved for{' '}
                    {String(upcomingApprovedLeave.leaveTypeName || upcomingApprovedLeave.leaveType || (upcomingApprovedLeave as any).leave_type || 'General').toUpperCase()} leave
                  </Text>
                </View>
              ) : (
                <Text style={[typography.body2, { color: colors.textSecondary, marginTop: 4 }]}>
                  No approved leaves upcoming. Need a break? Tap Apply above!
                </Text>
              )}
            </View>

            {/* Company Holidays Strip */}
            <View style={styles.holidaysSection}>
              <View style={styles.sectionTitleRow}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  <Gift size={16} color={colors.primary} />
                  <Text style={[typography.subtitle1, { color: colors.textPrimary }]}>
                    Company Holidays
                  </Text>
                </View>
                <Text style={[typography.caption, { color: colors.textSecondary }]}>
                  {holidays.length} observed
                </Text>
              </View>

              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={{ gap: 12, paddingVertical: 4 }}
              >
                {holidays.map((hol) => (
                  <View
                    key={hol.id}
                    style={[
                      styles.holidayChip,
                      {
                        backgroundColor: colors.card,
                        borderColor: colors.border,
                        borderRadius: borderRadius.md,
                      },
                    ]}
                  >
                    <View style={styles.holidayDatePill}>
                      <Calendar size={13} color={colors.secondary} />
                      <Text style={[typography.caption, { color: colors.secondary, fontWeight: '700' }]}>
                        {formatShortDate(hol.date)}
                      </Text>
                    </View>
                    <Text
                      numberOfLines={1}
                      style={[
                        typography.subtitle2,
                        { color: colors.textPrimary, marginTop: 4 },
                      ]}
                    >
                      {hol.title}
                    </Text>
                    {hol.description ? (
                      <Text
                        numberOfLines={1}
                        style={[
                          typography.caption,
                          { color: colors.textTertiary, fontSize: 10, marginTop: 2 },
                        ]}
                      >
                        {hol.description}
                      </Text>
                    ) : null}
                  </View>
                ))}
              </ScrollView>
            </View>

            {/* Recent Requests Section */}
            <View style={styles.requestsSection}>
              <View style={styles.sectionTitleRow}>
                <Text style={[typography.subtitle1, { color: colors.textPrimary }]}>
                  Recent Leave Requests
                </Text>
                <Pressable
                  onPress={() => navigation.navigate('Leaves')}
                  style={{ flexDirection: 'row', alignItems: 'center', gap: 2 }}
                >
                  <Text style={[typography.caption, { color: colors.primary, fontWeight: '600' }]}>
                    View All
                  </Text>
                  <ChevronRight size={14} color={colors.primary} />
                </Pressable>
              </View>

              {requests.slice(0, 3).map((req, index) => (
                <LeaveRequestCard
                  key={req.id}
                  request={req}
                  index={index}
                  onCancel={handleCancelRequest}
                />
              ))}

              {requests.length === 0 && (
                <View
                  style={[
                    styles.emptyBox,
                    {
                      backgroundColor: colors.card,
                      borderColor: colors.border,
                      borderRadius: borderRadius.lg,
                    },
                  ]}
                >
                  <Calendar size={32} color={colors.textTertiary} />
                  <Text style={[typography.subtitle2, { color: colors.textSecondary, marginTop: 8 }]}>
                    No leave requests found
                  </Text>
                  <Text style={[typography.caption, { color: colors.textTertiary, textAlign: 'center' }]}>
                    Plan your vacation or time off by tapping Apply Leave
                  </Text>
                </View>
              )}
            </View>
          </>
        )}
      </ScrollView>

      {/* Departure Mode Selector Modal (Full Day / Evening Short Leave / Half Day) */}
      <Modal
        visible={showDepartureModal && Boolean(todayCoverInfo)}
        transparent
        animationType="fade"
        onRequestClose={() => setShowDepartureModal(false)}
      >
        <Pressable
          style={{
            flex: 1,
            backgroundColor: 'rgba(15, 23, 42, 0.55)',
            justifyContent: 'center',
            alignItems: 'center',
            padding: 20,
          }}
          onPress={() => setShowDepartureModal(false)}
        >
          <Pressable
            onPress={(e) => e.stopPropagation()}
            style={{
              width: '100%',
              maxWidth: 400,
              backgroundColor: colors.card,
              borderRadius: borderRadius.xl,
              borderWidth: 1,
              borderColor: colors.border,
              padding: 18,
              gap: 12,
              ...elevation.md,
            }}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <Timer size={18} color={colors.primary} />
                <Text style={[typography.subtitle1, { color: colors.textPrimary, fontWeight: '800' }]}>
                  Adjust Departure Countdown
                </Text>
              </View>
              <Pressable
                onPress={() => setShowDepartureModal(false)}
                style={{
                  padding: 4,
                  borderRadius: borderRadius.full,
                  backgroundColor: colors.surfaceSubtle,
                }}
              >
                <X size={16} color={colors.textSecondary} />
              </Pressable>
            </View>

            <Text style={[typography.caption, { color: colors.textSecondary, lineHeight: 17 }]}>
              Choose when you plan to leave today. Target times follow your assigned shift policy.
            </Text>

            {todayCoverInfo &&
              (['full_day', 'short_leave', 'half_day'] as CountdownDepartureMode[]).map((modeKey) => {
                const opt = todayCoverInfo.targets.options[modeKey];
                const isSelected = todayCoverInfo.activeMode === modeKey;
                const accent =
                  modeKey === 'half_day'
                    ? colors.warning
                    : modeKey === 'short_leave'
                    ? '#7C3AED'
                    : colors.primary;

                return (
                  <Pressable
                    key={modeKey}
                    disabled={!opt.available}
                    onPress={() => handleSelectDepartureMode(modeKey, todayCoverInfo.todayStr)}
                    style={({ pressed }) => ({
                      flexDirection: 'row',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      padding: 12,
                      borderRadius: borderRadius.md,
                      borderWidth: isSelected ? 1.5 : 1,
                      borderColor: isSelected ? accent : colors.border,
                      backgroundColor: !opt.available
                        ? colors.surfaceSubtle
                        : isSelected
                        ? accent + '14'
                        : pressed
                        ? colors.surfaceSubtle
                        : colors.background,
                      opacity: opt.available ? 1 : 0.55,
                      gap: 10,
                    })}
                  >
                    <View style={{ flex: 1, gap: 3 }}>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                        <Text
                          style={[
                            typography.subtitle2,
                            { color: colors.textPrimary, fontWeight: '700' },
                          ]}
                        >
                          {opt.label}
                        </Text>
                        {opt.badgeText && (
                          <View
                            style={{
                              paddingHorizontal: 7,
                              paddingVertical: 2,
                              borderRadius: borderRadius.full,
                              backgroundColor: opt.available ? accent + '20' : colors.border,
                            }}
                          >
                            <Text
                              style={[
                                typography.caption,
                                {
                                  color: opt.available ? accent : colors.textSecondary,
                                  fontWeight: '700',
                                  fontSize: 10,
                                },
                              ]}
                            >
                              {opt.badgeText}
                            </Text>
                          </View>
                        )}
                      </View>
                      <Text
                        style={[
                          typography.caption,
                          {
                            color: opt.available ? colors.textSecondary : colors.textTertiary,
                            fontSize: 11.5,
                          },
                        ]}
                      >
                        {opt.available && opt.targetMinutes !== null
                          ? `Target check-out: ${formatMinsAsClockTime(opt.targetMinutes)}`
                          : opt.unavailableReason || 'Unavailable'}
                      </Text>
                    </View>

                    {isSelected && (
                      <View
                        style={{
                          width: 24,
                          height: 24,
                          borderRadius: 12,
                          backgroundColor: accent,
                          alignItems: 'center',
                          justifyContent: 'center',
                        }}
                      >
                        <Check size={14} color="#FFFFFF" />
                      </View>
                    )}
                  </Pressable>
                );
              })}

            <Text style={[typography.caption, { color: colors.textTertiary, fontSize: 10.5, textAlign: 'center' }]}>
              Adjusts countdown alert only — punch out at or after the target time.
            </Text>
          </Pressable>
        </Pressable>
      </Modal>

      {/* In-App Update Modal */}
      <AppUpdateModal
        visible={showUpdateModal}
        updateInfo={availableUpdate}
        onClose={() => setShowUpdateModal(false)}
      />
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  scrollContent: {
    width: '100%',
    maxWidth: 680,
    alignSelf: 'center',
  },
  heroOrgCard: {
    gap: 14,
    shadowColor: '#1D4ED8',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.24,
    shadowRadius: 16,
    elevation: 5,
  },
  heroOrgTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  heroIconGlass: {
    width: 38,
    height: 38,
    borderRadius: 12,
    backgroundColor: 'rgba(255, 255, 255, 0.16)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.22)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroSyncPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
    backgroundColor: 'rgba(15, 23, 42, 0.3)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.18)',
  },
  heroSyncText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '700',
  },
  heroStatsStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-around',
    backgroundColor: 'rgba(15, 23, 42, 0.24)',
    borderRadius: 12,
    paddingVertical: 10,
    paddingHorizontal: 8,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.12)',
  },
  heroStatItem: {
    flex: 1,
    alignItems: 'center',
  },
  heroStatValue: {
    color: '#FFFFFF',
    fontSize: 17,
    fontWeight: '800',
  },
  heroStatLabel: {
    color: 'rgba(255, 255, 255, 0.78)',
    fontSize: 10.5,
    fontWeight: '600',
    marginTop: 1,
  },
  heroStatDivider: {
    width: 1,
    height: 24,
    backgroundColor: 'rgba(255, 255, 255, 0.16)',
  },
  orgBannerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flex: 1,
  },
  orgIconWrap: {
    width: 36,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
  },
  syncBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  liveDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  catBadge: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderWidth: 1,
  },
  quickApplyBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingVertical: 7,
    paddingHorizontal: 14,
  },
  balanceGrid: {
    gap: 12,
  },
  gridRow: {
    flexDirection: 'row',
    gap: 12,
  },
  punchesSection: {
    gap: 10,
  },
  toggleTabs: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 2,
    borderWidth: 1,
  },
  toggleTab: {
    paddingVertical: 3,
    paddingHorizontal: 8,
  },
  dailyCard: {
    borderWidth: 1,
    padding: 14,
    gap: 10,
  },
  dailyCardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  dailyDatePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  statusBadgePill: {
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  dailyPunchesSplit: {
    flexDirection: 'row',
    gap: 8,
  },
  punchColumnBox: {
    flex: 1,
    padding: 10,
    borderWidth: 1,
    gap: 3,
  },
  punchBoxHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  punchIndicatorDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  subPill: {
    alignSelf: 'flex-start',
    paddingHorizontal: 6,
    paddingVertical: 2,
    marginTop: 4,
  },
  dailyCardFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: 8,
    borderTopWidth: 1,
  },
  footerItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  refreshPunchesBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  punchCard: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    padding: 12,
    borderWidth: 1,
    alignItems: 'center',
  },
  punchLeftCol: {
    flex: 1,
    paddingRight: 8,
  },
  punchRightCol: {
    alignItems: 'flex-end',
    gap: 2,
  },
  punchStateBadge: {
    alignSelf: 'flex-start',
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  verifyPill: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    marginTop: 2,
  },
  emptyPunchesBox: {
    alignItems: 'center',
    justifyContent: 'center',
    padding: 20,
    borderWidth: 1,
    gap: 4,
  },
  upcomingBanner: {
    padding: 16,
    borderWidth: 1,
  },
  upcomingHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 6,
  },
  sparkleIcon: {
    width: 28,
    height: 28,
    alignItems: 'center',
    justifyContent: 'center',
  },
  upcomingDetails: {
    marginTop: 4,
    gap: 2,
  },
  holidaysSection: {
    gap: 10,
  },
  sectionTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  holidayChip: {
    padding: 12,
    borderWidth: 1,
    minWidth: 145,
  },
  holidayDatePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  requestsSection: {
    gap: 10,
  },
  emptyBox: {
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
    borderWidth: 1,
    gap: 4,
  },
});
