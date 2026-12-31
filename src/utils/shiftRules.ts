/**
 * Shift & Attendance Evaluation Engine
 * Mirrors Attendance_System/attendance_system/src/shiftEngine.js so the mobile app
 * and web/backend attendance system apply the exact same rules, holiday/weekend
 * classification, dynamic rule priority, and monthly quota tracking:
 *   - Weekend & Holiday detection (workDays + organization holidays; no quota consumption)
 *   - Priority 1: Morning Grace & Late Covered (LC)
 *   - Priority 2: Morning / Evening Short Leave (shared monthly quota, no OT)
 *   - Priority 3: Half Day (clock-time targets & post-cutoff cap) / Full Day / Single Punch
 *   - Priority 4: Overtime (minimum threshold + step increments)
 */

export const DEFAULT_RULE_PRIORITY = [
  'morning_grace',
  'short_leave',
  'half_day',
  'overtime',
] as const;

export type ShiftRuleKey = (typeof DEFAULT_RULE_PRIORITY)[number];

export interface HolidayEntry {
  holidayDate: string; // 'YYYY-MM-DD'
  name: string;
  isRecurring?: boolean;
  holidayType?: string;
}

export interface DayClassification {
  type: 'WEEKDAY' | 'WEEKEND' | 'HOLIDAY';
  isWorkingDay: boolean;
  label: string;
  name: string;
}

export interface WorkingShiftConfig {
  id?: string | number;
  name?: string;
  startTime: string;
  endTime: string;
  fullDayHours: number;
  workDays: string;
  enableMorningGrace: boolean;
  gracePeriodMins: number;
  monthlyGraceDays: number;
  lateCoverEnd: boolean;
  enableShortLeave: boolean;
  monthlyShortLeaves: number;
  morningShortLeaveStart: string;
  morningShortLeaveEnd: string;
  eveningShortLeaveStart: string;
  eveningShortLeaveEnd: string;
  disallowGraceAndShortLeaveSameDay: boolean;
  enableHalfDayCalc: boolean;
  halfDayHours: number;
  lateHalfDayHours: number;
  enableOvertime: boolean;
  otMinMins: number;
  otStepMins: number;
  rulePriority: ShiftRuleKey[];
}

export const DEFAULT_SHIFT_CONFIG: WorkingShiftConfig = {
  startTime: '08:30',
  endTime: '16:15',
  fullDayHours: 7.75,
  workDays: '1,2,3,4,5',
  enableMorningGrace: true,
  gracePeriodMins: 30,
  monthlyGraceDays: 2,
  lateCoverEnd: true,
  enableShortLeave: true,
  monthlyShortLeaves: 2,
  morningShortLeaveStart: '09:00',
  morningShortLeaveEnd: '10:00',
  eveningShortLeaveStart: '14:45',
  eveningShortLeaveEnd: '16:15',
  disallowGraceAndShortLeaveSameDay: true,
  enableHalfDayCalc: true,
  halfDayHours: 3.5,
  lateHalfDayHours: 4.0,
  enableOvertime: true,
  otMinMins: 60,
  otStepMins: 15,
  rulePriority: [...DEFAULT_RULE_PRIORITY],
};

export interface MonthlyShiftCounters {
  graceUsed: number;
  shortLeaveUsed: number;
}

export interface EvaluateDailyAttendanceOptions {
  dateStr?: string;
  holidays?: HolidayEntry[];
}

export interface DailyAttendanceEvaluation {
  checkInLabel: string;
  checkOutLabel: string;
  dailyStatus: string;
  workedMinutes: number;
  workedFormatted: string;
  otHours: number;
}

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export function parseRulePriority(raw: any): ShiftRuleKey[] {
  const parts = Array.isArray(raw)
    ? raw.map((s) => String(s || '').trim().toLowerCase()).filter(Boolean)
    : String(raw || '')
        .split(',')
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean);

  const ordered: ShiftRuleKey[] = [];
  for (const k of parts) {
    if ((DEFAULT_RULE_PRIORITY as readonly string[]).includes(k) && !ordered.includes(k as ShiftRuleKey)) {
      ordered.push(k as ShiftRuleKey);
    }
  }
  for (const k of DEFAULT_RULE_PRIORITY) {
    if (!ordered.includes(k)) ordered.push(k);
  }
  return ordered;
}

export function normalizeShiftConfig(raw?: Record<string, any> | null): WorkingShiftConfig {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_SHIFT_CONFIG, rulePriority: [...DEFAULT_RULE_PRIORITY] };

  const toBool = (val: any, fallback: boolean) => {
    if (val === undefined || val === null) return fallback;
    if (typeof val === 'boolean') return val;
    if (typeof val === 'number') return val !== 0;
    const s = String(val).trim().toLowerCase();
    return s === 'true' || s === '1';
  };

  const toNum = (val: any, fallback: number) => {
    if (val === undefined || val === null || val === '') return fallback;
    const n = Number(val);
    return Number.isFinite(n) && n >= 0 ? n : fallback;
  };

  const endTime = String(raw.endTime || raw.end_time || DEFAULT_SHIFT_CONFIG.endTime);

  return {
    id: raw.id ?? raw.shiftId ?? raw.shift_id,
    name: raw.name ? String(raw.name) : undefined,
    startTime: String(raw.startTime || raw.start_time || DEFAULT_SHIFT_CONFIG.startTime),
    endTime,
    fullDayHours: toNum(raw.fullDayHours ?? raw.full_day_hours, DEFAULT_SHIFT_CONFIG.fullDayHours),
    workDays: String(raw.workDays || raw.work_days || DEFAULT_SHIFT_CONFIG.workDays),
    enableMorningGrace: toBool(raw.enableMorningGrace ?? raw.enable_morning_grace, DEFAULT_SHIFT_CONFIG.enableMorningGrace),
    gracePeriodMins: toNum(raw.gracePeriodMins ?? raw.grace_period_mins, DEFAULT_SHIFT_CONFIG.gracePeriodMins),
    monthlyGraceDays: toNum(raw.monthlyGraceDays ?? raw.monthly_grace_days, DEFAULT_SHIFT_CONFIG.monthlyGraceDays),
    lateCoverEnd: toBool(raw.lateCoverEnd ?? raw.late_cover_end, DEFAULT_SHIFT_CONFIG.lateCoverEnd),
    enableShortLeave: toBool(raw.enableShortLeave ?? raw.enable_short_leave, DEFAULT_SHIFT_CONFIG.enableShortLeave),
    monthlyShortLeaves: toNum(raw.monthlyShortLeaves ?? raw.monthly_short_leaves, DEFAULT_SHIFT_CONFIG.monthlyShortLeaves),
    morningShortLeaveStart: String(
      raw.morningShortLeaveStart || raw.morning_short_leave_start || DEFAULT_SHIFT_CONFIG.morningShortLeaveStart
    ),
    morningShortLeaveEnd: String(
      raw.morningShortLeaveEnd || raw.morning_short_leave_end || DEFAULT_SHIFT_CONFIG.morningShortLeaveEnd
    ),
    eveningShortLeaveStart: String(
      raw.eveningShortLeaveStart || raw.evening_short_leave_start || DEFAULT_SHIFT_CONFIG.eveningShortLeaveStart
    ),
    eveningShortLeaveEnd: String(
      raw.eveningShortLeaveEnd || raw.evening_short_leave_end || endTime
    ),
    disallowGraceAndShortLeaveSameDay: toBool(
      raw.disallowGraceAndShortLeaveSameDay ?? raw.disallow_grace_and_short_leave_same_day,
      DEFAULT_SHIFT_CONFIG.disallowGraceAndShortLeaveSameDay
    ),
    enableHalfDayCalc: toBool(raw.enableHalfDayCalc ?? raw.enable_half_day_calc, DEFAULT_SHIFT_CONFIG.enableHalfDayCalc),
    halfDayHours: toNum(raw.halfDayHours ?? raw.half_day_hours, DEFAULT_SHIFT_CONFIG.halfDayHours),
    lateHalfDayHours: toNum(raw.lateHalfDayHours ?? raw.late_half_day_hours, DEFAULT_SHIFT_CONFIG.lateHalfDayHours),
    enableOvertime: toBool(raw.enableOvertime ?? raw.enable_overtime, DEFAULT_SHIFT_CONFIG.enableOvertime),
    otMinMins: toNum(raw.otMinMins ?? raw.ot_min_mins, DEFAULT_SHIFT_CONFIG.otMinMins),
    otStepMins: toNum(raw.otStepMins ?? raw.ot_step_mins, DEFAULT_SHIFT_CONFIG.otStepMins) || 15,
    rulePriority: parseRulePriority(raw.rulePriority ?? raw.rule_priority),
  };
}

function parseTimeToMins(timeStr: string): number | null {
  if (!timeStr) return null;
  const parts = String(timeStr).split(':').map(Number);
  if (parts.length < 2 || isNaN(parts[0]) || isNaN(parts[1])) return null;
  return parts[0] * 60 + parts[1];
}

export function classifyAttendanceDay(
  dateStr?: string,
  shift?: WorkingShiftConfig | null,
  holidays: HolidayEntry[] = []
): DayClassification {
  if (!dateStr || !/^\d{4}-\d{2}-\d{2}/.test(dateStr)) {
    return { type: 'WEEKDAY', isWorkingDay: true, label: 'Working Day', name: '' };
  }

  const cleanDate = dateStr.slice(0, 10);
  const parts = cleanDate.split('-').map(Number);
  const dt = new Date(parts[0], parts[1] - 1, parts[2]);
  const dayOfWeek = dt.getDay(); // 0=Sun..6=Sat
  const dayName = DAY_NAMES[dayOfWeek] || '';
  const monthDay = cleanDate.slice(5); // 'MM-DD'

  // 1. Check holidays first (matches shiftEngine.js)
  if (holidays && holidays.length > 0) {
    const matched = holidays.filter((h) => {
      const hDate = String(h.holidayDate || '').slice(0, 10);
      if (!hDate) return false;
      if (hDate === cleanDate) return true;
      if (h.isRecurring && hDate.slice(5) === monthDay) return true;
      return false;
    });
    if (matched.length > 0) {
      return {
        type: 'HOLIDAY',
        isWorkingDay: false,
        label: 'Holiday',
        name: matched.map((h) => h.name).filter(Boolean).join(' / ') || 'Holiday',
      };
    }
  }

  // 2. Check shift workDays (default '1,2,3,4,5')
  const workDaysList = shift?.workDays
    ? String(shift.workDays)
        .split(',')
        .map((d) => parseInt(d.trim(), 10))
        .filter((n) => !isNaN(n))
    : [1, 2, 3, 4, 5];

  if (workDaysList.includes(dayOfWeek)) {
    return {
      type: 'WEEKDAY',
      isWorkingDay: true,
      label: 'Working Day',
      name: dayName,
    };
  }

  return {
    type: 'WEEKEND',
    isWorkingDay: false,
    label: 'Weekend Off',
    name: dayName,
  };
}

export function calculateOvertimeHours(
  extraMinutes: number,
  isFullDayEligible = true,
  options: { minOtMins?: number; otStepMins?: number } = {}
): number {
  if (!isFullDayEligible || extraMinutes < 0) return 0;
  const minOtMins = options.minOtMins !== undefined ? options.minOtMins : 60;
  const otStepMins = options.otStepMins !== undefined && options.otStepMins > 0 ? options.otStepMins : 15;
  if (extraMinutes < minOtMins) return 0;
  const quarters = Math.floor(extraMinutes / otStepMins);
  return parseFloat(((quarters * otStepMins) / 60).toFixed(2));
}

function formatOtSuffix(otHours: number): string {
  return `+${otHours}H OT`;
}

export function evaluateDailyAttendance(
  checkInTime: string,
  checkOutTime: string | null,
  punchCount: number,
  shift: WorkingShiftConfig = DEFAULT_SHIFT_CONFIG,
  counters?: MonthlyShiftCounters,
  options?: EvaluateDailyAttendanceOptions
): DailyAttendanceEvaluation {
  const shiftStartMins = parseTimeToMins(shift.startTime) ?? 510; // 08:30
  const shiftEndMins = parseTimeToMins(shift.endTime) ?? 975;     // 16:15
  const mShortStartMins = parseTimeToMins(shift.morningShortLeaveStart) ?? 540; // 09:00
  const mShortEndMins = parseTimeToMins(shift.morningShortLeaveEnd) ?? 600;     // 10:00
  const eShortStartMins = parseTimeToMins(shift.eveningShortLeaveStart) ?? 885; // 14:45
  const eShortEndMins = parseTimeToMins(shift.eveningShortLeaveEnd) ?? shiftEndMins;

  const isMorningGraceEnabled = Boolean(shift.enableMorningGrace);
  const graceMins = shift.gracePeriodMins ?? 30;
  const maxMonthlyGraceDays = shift.monthlyGraceDays ?? 2;
  const isShortLeaveEnabled = Boolean(shift.enableShortLeave);
  const maxMonthlyShortLeaves = shift.monthlyShortLeaves ?? 2;
  const disallowGraceAndShortLeaveSameDay = Boolean(shift.disallowGraceAndShortLeaveSameDay);
  const isHalfDayCalcEnabled = Boolean(shift.enableHalfDayCalc);
  const requireLateCover = Boolean(shift.lateCoverEnd);
  const halfDayHours = shift.halfDayHours || 3.5;
  const lateHalfDayHours = shift.lateHalfDayHours || 4.0;
  const standardHalfDayEndMins = shiftStartMins + Math.round(halfDayHours * 60);
  const lateHalfDayDurationMins = Math.round(lateHalfDayHours * 60);
  const lateHalfDayBaseMins = shiftStartMins + lateHalfDayDurationMins;
  const isOvertimeEnabled = Boolean(shift.enableOvertime);
  const otMinMins = shift.otMinMins ?? 60;
  const otStepMins = shift.otStepMins || 15;
  const rulePriority =
    Array.isArray(shift.rulePriority) && shift.rulePriority.length > 0
      ? shift.rulePriority
      : [...DEFAULT_RULE_PRIORITY];
  const halfDayBeforeShortLeave = rulePriority.indexOf('half_day') < rulePriority.indexOf('short_leave');

  const firstMins = parseTimeToMins(checkInTime);
  const lastMins = checkOutTime ? parseTimeToMins(checkOutTime) : null;

  // 0. Weekend & Holiday classification (matches shiftEngine.js: no Grace/SL consumed; OT on worked duration)
  const dayClass = classifyAttendanceDay(options?.dateStr, shift, options?.holidays || []);
  if (!dayClass.isWorkingDay) {
    const baseOffLabel = dayClass.type === 'HOLIDAY' ? 'Holiday Worked' : 'Weekend Worked';
    if (punchCount <= 1 || firstMins === null || lastMins === null || lastMins <= firstMins) {
      return {
        checkInLabel: baseOffLabel,
        checkOutLabel: 'Pending Check-Out',
        dailyStatus: baseOffLabel,
        workedMinutes: 0,
        workedFormatted: '-',
        otHours: 0,
      };
    }
    const workedMinutes = lastMins - firstMins;
    const hrs = Math.floor(workedMinutes / 60);
    const mins = workedMinutes % 60;
    const workedFormatted = `${hrs}h ${mins}m`;
    const otHours = isOvertimeEnabled
      ? calculateOvertimeHours(workedMinutes, true, { minOtMins: otMinMins, otStepMins })
      : 0;
    const labelWithOt = otHours > 0 ? `${baseOffLabel} (${formatOtSuffix(otHours)})` : baseOffLabel;
    return {
      checkInLabel: baseOffLabel,
      checkOutLabel: labelWithOt,
      dailyStatus: labelWithOt,
      workedMinutes,
      workedFormatted,
      otHours,
    };
  }

  // 1. Single punch on a working day -> Half Day (Single Punch), does not consume Grace or Short Leave
  if (punchCount <= 1 || firstMins === null || lastMins === null || lastMins <= firstMins) {
    let checkInLabel = 'On Time';
    if (firstMins !== null) {
      if (firstMins <= shiftStartMins) {
        checkInLabel = 'On Time';
      } else if (isMorningGraceEnabled && firstMins <= shiftStartMins + graceMins) {
        checkInLabel = 'Grace Window';
      } else {
        checkInLabel = 'Late In';
      }
    }
    return {
      checkInLabel,
      checkOutLabel: 'Pending Check-Out',
      dailyStatus: 'Half Day (Single Punch)',
      workedMinutes: 0,
      workedFormatted: '-',
      otHours: 0,
    };
  }

  const workedMinutes = lastMins - firstMins;
  const hrs = Math.floor(workedMinutes / 60);
  const mins = workedMinutes % 60;
  const workedFormatted = `${hrs}h ${mins}m`;

  // 2. Determine morning & evening Grace / Short Leave context (exact port of buildMonthlyGraceAndLateMap)
  let morningLateMinutes = 0;
  let isMorningGraceUsed = false;
  let isMorningShortLeave = false;
  let isEveningShortLeave = false;
  let graceOrdinal = 0;
  let shortLeaveOrdinal = 0;
  let shortLeaveLimitExceeded = false;

  const canUseGraceQuota = () => !counters || counters.graceUsed < maxMonthlyGraceDays;
  const consumeGraceQuota = () => {
    if (counters) {
      counters.graceUsed += 1;
      return counters.graceUsed;
    }
    return 1;
  };
  const canUseShortLeaveQuota = () => !counters || counters.shortLeaveUsed < maxMonthlyShortLeaves;
  const consumeShortLeaveQuota = () => {
    if (counters) {
      counters.shortLeaveUsed += 1;
      return counters.shortLeaveUsed;
    }
    return 1;
  };

  if (firstMins <= shiftStartMins) {
    // Arrived on time / early -> check evening early sign-off (Short Leave -> else Half Day)
    morningLateMinutes = 0;
    if (
      lastMins >= eShortStartMins &&
      lastMins <= eShortEndMins &&
      lastMins < shiftEndMins &&
      !(halfDayBeforeShortLeave && isHalfDayCalcEnabled && lastMins >= standardHalfDayEndMins) &&
      isShortLeaveEnabled
    ) {
      if (canUseShortLeaveQuota()) {
        shortLeaveOrdinal = consumeShortLeaveQuota();
        isEveningShortLeave = true;
      } else {
        shortLeaveLimitExceeded = true;
      }
    }
  } else {
    const lateMins = firstMins - shiftStartMins;
    const inGraceWindow = isMorningGraceEnabled && firstMins <= shiftStartMins + graceMins;
    const coveredLateTime = requireLateCover && lastMins >= shiftEndMins + lateMins;
    const skipSlBecauseCoveredInGrace = inGraceWindow && coveredLateTime;

    let morningRuleResolved = false;
    for (const ruleKey of rulePriority) {
      if (morningRuleResolved) break;

      if (ruleKey === 'morning_grace') {
        if (inGraceWindow && !coveredLateTime && lastMins >= shiftEndMins) {
          if (canUseGraceQuota()) {
            graceOrdinal = consumeGraceQuota();
            isMorningGraceUsed = true;
            morningLateMinutes = 0;
            morningRuleResolved = true;
          }
          // When Grace quota is exhausted, intentionally fall through to next rule (e.g. short_leave)
        }
      } else if (ruleKey === 'short_leave') {
        if (
          !skipSlBecauseCoveredInGrace &&
          isShortLeaveEnabled &&
          firstMins >= mShortStartMins &&
          firstMins <= mShortEndMins
        ) {
          if (canUseShortLeaveQuota()) {
            shortLeaveOrdinal = consumeShortLeaveQuota();
            isMorningShortLeave = true;
            morningLateMinutes = 0;
            morningRuleResolved = true;
          } else {
            shortLeaveLimitExceeded = true;
          }
        }
      } else if (ruleKey === 'half_day') {
        if (coveredLateTime) {
          morningLateMinutes = lateMins;
          morningRuleResolved = true;
        }
      }
    }

    if (!isMorningGraceUsed && !isMorningShortLeave) {
      morningLateMinutes = lateMins;

      // Late arrival evening short-leave window (exact match with shiftEngine.js)
      if (!coveredLateTime && !halfDayBeforeShortLeave && isShortLeaveEnabled) {
        const effectiveLateMins = requireLateCover ? lateMins : 0;
        const requiredFullDayEndMins = shiftEndMins + effectiveLateMins;
        const requiredHalfDayEndMins =
          effectiveLateMins > 0 ? lateHalfDayBaseMins + effectiveLateMins : standardHalfDayEndMins;
        const requiredEveningSlMin = eShortStartMins + effectiveLateMins;

        if (
          firstMins <= mShortEndMins &&
          lastMins >= requiredHalfDayEndMins &&
          lastMins < requiredFullDayEndMins &&
          lastMins >= requiredEveningSlMin
        ) {
          if (canUseShortLeaveQuota()) {
            shortLeaveOrdinal = consumeShortLeaveQuota();
            isEveningShortLeave = true;
          } else {
            shortLeaveLimitExceeded = true;
          }
        }
      }
    }
  }

  // 3. Check-In Label
  let checkInLabel = 'On Time';
  if (firstMins <= shiftStartMins) {
    checkInLabel = 'On Time';
  } else if (isMorningGraceUsed) {
    checkInLabel = `Morning Grace (${graceOrdinal}/${maxMonthlyGraceDays})`;
  } else if (isMorningShortLeave) {
    checkInLabel = `Morning Short Leave (${shortLeaveOrdinal}/${maxMonthlyShortLeaves})`;
  } else {
    const rawLate = firstMins - shiftStartMins;
    if (requireLateCover && lastMins >= shiftEndMins + rawLate && !(isShortLeaveEnabled && firstMins > mShortEndMins)) {
      checkInLabel = 'Late Covered';
    } else {
      checkInLabel = `Late In (${rawLate}m)`;
    }
  }

  // 4. Check-Out & Daily Status Evaluation (exact port of evaluatePunchPunctuality CHECK_OUT)
  // 2a. Morning Short Leave -> NO OT
  if (isShortLeaveEnabled && isMorningShortLeave) {
    if (lastMins >= shiftEndMins) {
      return {
        checkInLabel,
        checkOutLabel: 'Full Day (Short Leave)',
        dailyStatus: 'Full Day (Short Leave)',
        workedMinutes,
        workedFormatted,
        otHours: 0,
      };
    }
    if (isHalfDayCalcEnabled && lastMins >= firstMins + lateHalfDayDurationMins) {
      return {
        checkInLabel,
        checkOutLabel: 'Half Day (Short Leave)',
        dailyStatus: 'Half Day (Short Leave)',
        workedMinutes,
        workedFormatted,
        otHours: 0,
      };
    }
    const targetMins = isHalfDayCalcEnabled ? firstMins + lateHalfDayDurationMins : shiftEndMins;
    const shortMins = Math.max(1, targetMins - lastMins);
    return {
      checkInLabel,
      checkOutLabel: `Early Out (${shortMins}m)`,
      dailyStatus: `Early Out (${shortMins}m)`,
      workedMinutes,
      workedFormatted,
      otHours: 0,
    };
  }

  // 2b. Evening Short Leave -> NO OT
  const eveningShortLeavePermitted =
    !isMorningShortLeave && (!disallowGraceAndShortLeaveSameDay || !isMorningGraceUsed);
  const effectiveLateForSl = isMorningGraceUsed || !requireLateCover ? 0 : morningLateMinutes;
  const requiredEveningSlMin = eShortStartMins + effectiveLateForSl;
  const requiredFullDayEndForSl = shiftEndMins + effectiveLateForSl;
  if (
    isShortLeaveEnabled &&
    isEveningShortLeave &&
    eveningShortLeavePermitted &&
    lastMins >= requiredEveningSlMin &&
    lastMins < requiredFullDayEndForSl
  ) {
    const lbl = `Full Day (Short Leave Evening ${shortLeaveOrdinal || 1}/${maxMonthlyShortLeaves})`;
    return {
      checkInLabel,
      checkOutLabel: lbl,
      dailyStatus: lbl,
      workedMinutes,
      workedFormatted,
      otHours: 0,
    };
  }

  // 3. Half Day & Full Day Calculation Rules
  const effectiveMorningLateMins = isMorningGraceUsed || !requireLateCover ? 0 : morningLateMinutes;
  const requiredFullDayEndMins = shiftEndMins + effectiveMorningLateMins;

  // 3a. Half Day calculation disabled -> simple Full Day + OT
  if (!isHalfDayCalcEnabled) {
    if (lastMins >= requiredFullDayEndMins) {
      const baseLabel = effectiveMorningLateMins > 0 ? 'Full Day (Late Covered)' : 'Full Day Completed';
      const otHours = isOvertimeEnabled
        ? calculateOvertimeHours(lastMins - requiredFullDayEndMins, true, { minOtMins: otMinMins, otStepMins })
        : 0;
      const displayLabel = otHours > 0 ? `${baseLabel} (${formatOtSuffix(otHours)})` : baseLabel;
      return {
        checkInLabel,
        checkOutLabel: displayLabel,
        dailyStatus: displayLabel,
        workedMinutes,
        workedFormatted,
        otHours,
      };
    }
    const earlyMins = Math.max(1, requiredFullDayEndMins - lastMins);
    return {
      checkInLabel,
      checkOutLabel: `Early Out (${earlyMins}m)`,
      dailyStatus: `Early Out (${earlyMins}m)`,
      workedMinutes,
      workedFormatted,
      otHours: 0,
    };
  }

  // 3b. Arrival after Morning Short Leave cutoff (e.g. > 10:00) -> capped at Half Day (lateHalfDayHours covered), NO OT
  if (isShortLeaveEnabled && !isMorningGraceUsed && firstMins > mShortEndMins) {
    const requiredHalfMins = firstMins + lateHalfDayDurationMins;
    if (lastMins >= requiredHalfMins) {
      const lbl = `Half Day (${lateHalfDayHours}h Covered)`;
      return {
        checkInLabel,
        checkOutLabel: lbl,
        dailyStatus: lbl,
        workedMinutes,
        workedFormatted,
        otHours: 0,
      };
    }
    const earlyMins = Math.max(1, requiredHalfMins - lastMins);
    return {
      checkInLabel,
      checkOutLabel: `Early Out (${earlyMins}m)`,
      dailyStatus: `Early Out (${earlyMins}m)`,
      workedMinutes,
      workedFormatted,
      otHours: 0,
    };
  }

  // 3c. Standard Full Day & Half Day Clock-Time Target Calculation
  const requiredHalfDayEndMins =
    effectiveMorningLateMins > 0 ? lateHalfDayBaseMins + effectiveMorningLateMins : standardHalfDayEndMins;

  // Full Day
  if (lastMins >= requiredFullDayEndMins) {
    const baseLabel = effectiveMorningLateMins > 0 ? 'Full Day (Late Covered)' : 'Full Day Completed';
    const otHours = isOvertimeEnabled
      ? calculateOvertimeHours(lastMins - requiredFullDayEndMins, true, { minOtMins: otMinMins, otStepMins })
      : 0;
    const displayLabel = otHours > 0 ? `${baseLabel} (${formatOtSuffix(otHours)})` : baseLabel;
    return {
      checkInLabel,
      checkOutLabel: displayLabel,
      dailyStatus: displayLabel,
      workedMinutes,
      workedFormatted,
      otHours,
    };
  }

  // Half Day -> NO OT
  if (lastMins >= requiredHalfDayEndMins) {
    let label = effectiveMorningLateMins > 0 ? 'Half Day (Late Covered)' : 'Half Day Completed';
    if (shortLeaveLimitExceeded && lastMins >= requiredEveningSlMin && lastMins < requiredFullDayEndMins) {
      label = 'Half Day (No Short Leaves Available)';
    }
    return {
      checkInLabel,
      checkOutLabel: label,
      dailyStatus: label,
      workedMinutes,
      workedFormatted,
      otHours: 0,
    };
  }

  // Early Out (matches shiftEngine.js: earlyMins measured against requiredFullDayEndMins)
  const earlyMins = Math.max(1, requiredFullDayEndMins - lastMins);
  return {
    checkInLabel,
    checkOutLabel: `Early Out (${earlyMins}m)`,
    dailyStatus: `Early Out (${earlyMins}m)`,
    workedMinutes,
    workedFormatted,
    otHours: 0,
  };
}

export type CountdownDepartureMode = 'full_day' | 'short_leave' | 'half_day';

export interface DepartureOption {
  mode: CountdownDepartureMode;
  label: string;
  shortLabel: string;
  available: boolean;
  unavailableReason?: string;
  targetMinutes: number | null;
  targetDurationHours?: number;
  badgeText?: string;
}

export interface DepartureTargetsResult {
  options: Record<CountdownDepartureMode, DepartureOption>;
  defaultMode: CountdownDepartureMode;
  shortLeavesUsed: number;
  shortLeavesMax: number;
  shortLeavesRemaining: number;
  isLateCovering: boolean;
  isOffDay: boolean;
}

/**
 * Compute live departure countdown targets (Full Day, Evening Short Leave, Half Day)
 * matching evaluateDailyAttendance / Web shiftEngine.js 100%.
 */
export function computeDepartureTargets(
  checkInMins: number,
  shift: WorkingShiftConfig = DEFAULT_SHIFT_CONFIG,
  shortLeavesUsedThisMonth = 0,
  options?: EvaluateDailyAttendanceOptions
): DepartureTargetsResult {
  const shiftStartMins = parseTimeToMins(shift.startTime) ?? 510; // 08:30
  const shiftEndMins = parseTimeToMins(shift.endTime) ?? 975; // 16:15
  const fullDayHours = Number(shift.fullDayHours) > 0 ? Number(shift.fullDayHours) : 7.75;
  const mShortStartMins = parseTimeToMins(shift.morningShortLeaveStart) ?? 540; // 09:00
  const mShortEndMins = parseTimeToMins(shift.morningShortLeaveEnd) ?? 600; // 10:00
  const eShortStartMins = parseTimeToMins(shift.eveningShortLeaveStart) ?? 885; // 14:45

  const isShortLeaveEnabled = Boolean(shift.enableShortLeave);
  const shortLeavesMax = shift.monthlyShortLeaves ?? 2;
  const shortLeavesUsed = Math.max(0, Math.floor(shortLeavesUsedThisMonth || 0));
  const shortLeavesRemaining = Math.max(0, shortLeavesMax - shortLeavesUsed);

  const requireLateCover = Boolean(shift.lateCoverEnd);
  const isHalfDayCalcEnabled = Boolean(shift.enableHalfDayCalc);
  const halfDayHours = shift.halfDayHours || 3.5;
  const lateHalfDayHours = shift.lateHalfDayHours || 4.0;
  const standardHalfDayEndMins = shiftStartMins + Math.round(halfDayHours * 60);
  const lateHalfDayDurationMins = Math.round(lateHalfDayHours * 60);

  const rulePriority =
    Array.isArray(shift.rulePriority) && shift.rulePriority.length > 0
      ? shift.rulePriority
      : [...DEFAULT_RULE_PRIORITY];
  const halfDayBeforeShortLeave = rulePriority.indexOf('half_day') < rulePriority.indexOf('short_leave');

  const dayClass = classifyAttendanceDay(options?.dateStr, shift, options?.holidays || []);
  if (!dayClass.isWorkingDay) {
    const offReason = `Not applicable on ${dayClass.label}`;
    return {
      options: {
        full_day: {
          mode: 'full_day',
          label: 'Full Day',
          shortLabel: 'Full Day',
          available: true,
          targetMinutes: checkInMins + Math.round(fullDayHours * 60),
          targetDurationHours: fullDayHours,
        },
        short_leave: {
          mode: 'short_leave',
          label: 'Short Leave (Evening)',
          shortLabel: 'Short Leave',
          available: false,
          unavailableReason: offReason,
          targetMinutes: null,
        },
        half_day: {
          mode: 'half_day',
          label: 'Half Day',
          shortLabel: 'Half Day',
          available: false,
          unavailableReason: offReason,
          targetMinutes: null,
        },
      },
      defaultMode: 'full_day',
      shortLeavesUsed,
      shortLeavesMax,
      shortLeavesRemaining,
      isLateCovering: false,
      isOffDay: true,
    };
  }

  const isLate = checkInMins > shiftStartMins;
  const lateMins = Math.max(0, checkInMins - shiftStartMins);
  const effectiveLateMins = requireLateCover ? lateMins : 0;
  const isLateCovering = isLate && requireLateCover;
  const arrivedPastCutoff = isShortLeaveEnabled && checkInMins > mShortEndMins;
  const inMorningShortLeaveWindow =
    isShortLeaveEnabled && checkInMins >= mShortStartMins && checkInMins <= mShortEndMins;

  // 1. Full Day Option
  let fullDayOption: DepartureOption;
  if (arrivedPastCutoff && isHalfDayCalcEnabled) {
    fullDayOption = {
      mode: 'full_day',
      label: 'Full Day',
      shortLabel: 'Full Day',
      available: false,
      unavailableReason: `Arrived after ${shift.morningShortLeaveEnd} — capped at Half Day`,
      targetMinutes: null,
    };
  } else {
    const fullDayTargetMins =
      inMorningShortLeaveWindow && shortLeavesRemaining > 0
        ? shiftEndMins
        : shiftEndMins + effectiveLateMins;
    fullDayOption = {
      mode: 'full_day',
      label: isLateCovering && !(inMorningShortLeaveWindow && shortLeavesRemaining > 0) ? 'Full Day (Late Cover)' : 'Full Day',
      shortLabel: 'Full Day',
      available: true,
      targetMinutes: fullDayTargetMins,
      targetDurationHours: fullDayHours,
    };
  }

  // 2. Evening Short Leave Option
  let shortLeaveOption: DepartureOption;
  if (!isShortLeaveEnabled) {
    shortLeaveOption = {
      mode: 'short_leave',
      label: 'Short Leave (Evening)',
      shortLabel: 'Short Leave',
      available: false,
      unavailableReason: 'Disabled in shift policy',
      targetMinutes: null,
    };
  } else if (halfDayBeforeShortLeave) {
    shortLeaveOption = {
      mode: 'short_leave',
      label: 'Short Leave (Evening)',
      shortLabel: 'Short Leave',
      available: false,
      unavailableReason: 'Half Day takes priority in shift policy',
      targetMinutes: null,
    };
  } else if (arrivedPastCutoff) {
    shortLeaveOption = {
      mode: 'short_leave',
      label: 'Short Leave (Evening)',
      shortLabel: 'Short Leave',
      available: false,
      unavailableReason: `Arrived after ${shift.morningShortLeaveEnd} — capped at Half Day`,
      targetMinutes: null,
    };
  } else if (inMorningShortLeaveWindow) {
    shortLeaveOption = {
      mode: 'short_leave',
      label: 'Short Leave (Evening)',
      shortLabel: 'Short Leave',
      available: false,
      unavailableReason: 'Morning Short Leave window active',
      targetMinutes: null,
    };
  } else if (shortLeavesRemaining <= 0) {
    shortLeaveOption = {
      mode: 'short_leave',
      label: 'Short Leave (Evening)',
      shortLabel: 'Short Leave',
      available: false,
      unavailableReason: `0/${shortLeavesMax} remaining this month`,
      targetMinutes: null,
      badgeText: `0/${shortLeavesMax} left`,
    };
  } else {
    const requiredEveningSlMin = eShortStartMins + effectiveLateMins;
    shortLeaveOption = {
      mode: 'short_leave',
      label: 'Short Leave (Evening)',
      shortLabel: 'Short Leave',
      available: true,
      targetMinutes: requiredEveningSlMin,
      badgeText: `${shortLeavesRemaining}/${shortLeavesMax} left`,
    };
  }

  // 3. Half Day Option
  let halfDayOption: DepartureOption;
  if (!isHalfDayCalcEnabled) {
    halfDayOption = {
      mode: 'half_day',
      label: 'Half Day',
      shortLabel: 'Half Day',
      available: false,
      unavailableReason: 'Disabled in shift policy',
      targetMinutes: null,
    };
  } else {
    const useLateHalfDay = arrivedPastCutoff || inMorningShortLeaveWindow || effectiveLateMins > 0;
    const halfDayTargetMins = useLateHalfDay
      ? checkInMins + lateHalfDayDurationMins
      : standardHalfDayEndMins;
    const durationHrs = useLateHalfDay ? lateHalfDayHours : halfDayHours;
    halfDayOption = {
      mode: 'half_day',
      label: useLateHalfDay ? `Half Day (${durationHrs}h)` : `Half Day (${durationHrs}h)`,
      shortLabel: 'Half Day',
      available: true,
      targetMinutes: halfDayTargetMins,
      targetDurationHours: durationHrs,
    };
  }

  const defaultMode: CountdownDepartureMode =
    !fullDayOption.available && halfDayOption.available ? 'half_day' : 'full_day';

  return {
    options: {
      full_day: fullDayOption,
      short_leave: shortLeaveOption,
      half_day: halfDayOption,
    },
    defaultMode,
    shortLeavesUsed,
    shortLeavesMax,
    shortLeavesRemaining,
    isLateCovering,
    isOffDay: false,
  };
}
