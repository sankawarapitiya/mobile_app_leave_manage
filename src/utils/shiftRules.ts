/**
 * Shift & Attendance Evaluation Engine
 * Mirrors Attendance_System/attendance_system/src/shiftEngine.js so the mobile app
 * and web/backend attendance system apply the exact same rules and conditions:
 *   Priority 1: Morning Grace & Late Covered (LC)
 *   Priority 2: Morning / Evening Short Leave (shared monthly quota, no OT)
 *   Priority 3: Half Day / Full Day / Single Punch
 *   Priority 4: Overtime (minimum threshold + step increments)
 */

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
};

export interface MonthlyShiftCounters {
  graceUsed: number;
  shortLeaveUsed: number;
}

export interface DailyAttendanceEvaluation {
  checkInLabel: string;
  checkOutLabel: string;
  dailyStatus: string;
  workedMinutes: number;
  workedFormatted: string;
  otHours: number;
}

export function normalizeShiftConfig(raw?: Record<string, any> | null): WorkingShiftConfig {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_SHIFT_CONFIG };

  const toBool = (val: any, fallback: boolean) => {
    if (val === undefined || val === null) return fallback;
    if (typeof val === 'boolean') return val;
    if (typeof val === 'number') return val !== 0;
    return String(val).toLowerCase() === 'true' || String(val) === '1';
  };

  const toNum = (val: any, fallback: number) => {
    const n = Number(val);
    return Number.isFinite(n) && n >= 0 ? n : fallback;
  };

  return {
    id: raw.id ?? raw.shiftId ?? raw.shift_id,
    name: raw.name ? String(raw.name) : undefined,
    startTime: String(raw.startTime || raw.start_time || DEFAULT_SHIFT_CONFIG.startTime),
    endTime: String(raw.endTime || raw.end_time || DEFAULT_SHIFT_CONFIG.endTime),
    fullDayHours: toNum(raw.fullDayHours ?? raw.full_day_hours, DEFAULT_SHIFT_CONFIG.fullDayHours),
    workDays: String(raw.workDays || raw.work_days || DEFAULT_SHIFT_CONFIG.workDays),
    enableMorningGrace: toBool(raw.enableMorningGrace ?? raw.enable_morning_grace, DEFAULT_SHIFT_CONFIG.enableMorningGrace),
    gracePeriodMins: toNum(raw.gracePeriodMins ?? raw.grace_period_mins, DEFAULT_SHIFT_CONFIG.gracePeriodMins),
    monthlyGraceDays: toNum(raw.monthlyGraceDays ?? raw.monthly_grace_days, DEFAULT_SHIFT_CONFIG.monthlyGraceDays),
    lateCoverEnd: toBool(raw.lateCoverEnd ?? raw.late_cover_end, DEFAULT_SHIFT_CONFIG.lateCoverEnd),
    enableShortLeave: toBool(raw.enableShortLeave ?? raw.enable_short_leave, DEFAULT_SHIFT_CONFIG.enableShortLeave),
    monthlyShortLeaves: toNum(raw.monthlyShortLeaves ?? raw.monthly_short_leaves, DEFAULT_SHIFT_CONFIG.monthlyShortLeaves),
    morningShortLeaveStart: String(raw.morningShortLeaveStart || raw.morning_short_leave_start || DEFAULT_SHIFT_CONFIG.morningShortLeaveStart),
    morningShortLeaveEnd: String(raw.morningShortLeaveEnd || raw.morning_short_leave_end || DEFAULT_SHIFT_CONFIG.morningShortLeaveEnd),
    eveningShortLeaveStart: String(raw.eveningShortLeaveStart || raw.evening_short_leave_start || DEFAULT_SHIFT_CONFIG.eveningShortLeaveStart),
    eveningShortLeaveEnd: String(raw.eveningShortLeaveEnd || raw.evening_short_leave_end || DEFAULT_SHIFT_CONFIG.eveningShortLeaveEnd),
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
  };
}

function parseTimeToMins(timeStr: string): number | null {
  if (!timeStr) return null;
  const parts = timeStr.split(':').map(Number);
  if (parts.length < 2 || isNaN(parts[0]) || isNaN(parts[1])) return null;
  return parts[0] * 60 + parts[1];
}

export function evaluateDailyAttendance(
  checkInTime: string,
  checkOutTime: string | null,
  punchCount: number,
  shift: WorkingShiftConfig = DEFAULT_SHIFT_CONFIG,
  counters?: MonthlyShiftCounters
): DailyAttendanceEvaluation {
  const shiftStartMins = parseTimeToMins(shift.startTime) ?? 510; // 08:30
  const shiftEndMins = parseTimeToMins(shift.endTime) ?? 975;     // 16:15
  const mSlStart = parseTimeToMins(shift.morningShortLeaveStart) ?? 540; // 09:00
  const mSlEnd = parseTimeToMins(shift.morningShortLeaveEnd) ?? 600;     // 10:00
  const eSlStart = parseTimeToMins(shift.eveningShortLeaveStart) ?? 885; // 14:45
  const eSlEnd = parseTimeToMins(shift.eveningShortLeaveEnd) ?? 975;     // 16:15

  const firstMins = parseTimeToMins(checkInTime);
  const lastMins = checkOutTime ? parseTimeToMins(checkOutTime) : null;

  // Single punch on a working day -> Half Day (Single Punch), does not consume Grace or Short Leave
  if (punchCount <= 1 || firstMins === null || lastMins === null || lastMins <= firstMins) {
    let checkInLabel = 'On Time';
    if (firstMins !== null) {
      if (firstMins <= shiftStartMins) {
        checkInLabel = 'On Time';
      } else if (shift.enableMorningGrace && firstMins <= shiftStartMins + shift.gracePeriodMins) {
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

  const lateMins = Math.max(0, firstMins - shiftStartMins);
  let usedGraceToday = false;
  let usedShortLeaveToday = false;
  let checkInLabel = 'On Time';
  let checkOutLabel = 'Full Day';
  let dailyStatus = 'Full Day';
  let otHours = 0;

  // Priority 1: Morning Grace & Late Covered (LC)
  if (lateMins === 0) {
    checkInLabel = 'On Time';
  } else if (shift.enableMorningGrace && lateMins <= shift.gracePeriodMins) {
    if (shift.lateCoverEnd && lastMins >= shiftEndMins + lateMins) {
      checkInLabel = 'Late Covered';
    } else if (lastMins >= shiftEndMins) {
      const canUseGrace = !counters || counters.graceUsed < shift.monthlyGraceDays;
      if (canUseGrace) {
        if (counters) counters.graceUsed += 1;
        usedGraceToday = true;
        checkInLabel = 'Morning Grace';
      } else {
        checkInLabel = 'Late In';
      }
    } else {
      checkInLabel = 'Late In';
    }
  } else if (
    shift.enableShortLeave &&
    firstMins > mSlStart &&
    firstMins <= mSlEnd &&
    (!counters || counters.shortLeaveUsed < shift.monthlyShortLeaves)
  ) {
    // Priority 2a: Morning Short Leave (09:00 - 10:00)
    if (counters) counters.shortLeaveUsed += 1;
    usedShortLeaveToday = true;
    checkInLabel = 'Morning Short Leave';
  } else {
    checkInLabel = 'Late In';
  }

  // Priority 2b: Evening Short Leave (14:45 - 16:15)
  const canUseEveningSl =
    shift.enableShortLeave &&
    !usedShortLeaveToday &&
    !(shift.disallowGraceAndShortLeaveSameDay && usedGraceToday) &&
    lastMins >= eSlStart &&
    lastMins < eSlEnd &&
    (!counters || counters.shortLeaveUsed < shift.monthlyShortLeaves);

  // Priority 3: Half Day / Full Day evaluation
  const onTimeHalfDayMins = Math.round(shift.halfDayHours * 60);
  const lateHalfDayMins = Math.round(shift.lateHalfDayHours * 60);
  const fullDaySatisfied =
    (lateMins === 0 || checkInLabel === 'Morning Grace' || checkInLabel === 'Late Covered' || checkInLabel === 'Morning Short Leave') &&
    lastMins >= shiftEndMins;

  if (fullDaySatisfied) {
    checkOutLabel = 'Full Day';
    dailyStatus = usedShortLeaveToday ? 'Full Day (Short Leave)' : 'Full Day';
  } else if (canUseEveningSl && (lateMins === 0 || checkInLabel === 'Late Covered')) {
    if (counters) counters.shortLeaveUsed += 1;
    usedShortLeaveToday = true;
    checkOutLabel = 'Evening Short Leave';
    dailyStatus = 'Full Day (Short Leave)';
  } else if (shift.enableHalfDayCalc) {
    const requiredHalfDayMins = lateMins > shift.gracePeriodMins ? lateHalfDayMins : onTimeHalfDayMins;
    if (workedMinutes >= requiredHalfDayMins) {
      checkOutLabel = 'Half Day';
      dailyStatus = 'Half Day';
    } else {
      checkOutLabel = 'Early Out';
      dailyStatus = 'Early Out';
    }
  } else {
    checkOutLabel = 'Early Out';
    dailyStatus = 'Early Out';
  }

  // Priority 4: Overtime (only when Full Day satisfied and NO Short Leave / Half Day)
  if (shift.enableOvertime && fullDaySatisfied && !usedShortLeaveToday) {
    const effectiveEnd = checkInLabel === 'Late Covered' ? shiftEndMins + lateMins : shiftEndMins;
    const extraMins = lastMins - effectiveEnd;
    if (extraMins >= shift.otMinMins) {
      otHours = Math.floor(extraMins / shift.otStepMins) * (shift.otStepMins / 60);
      if (otHours > 0) {
        dailyStatus = `Full Day (+${otHours.toFixed(2).replace(/\.00$/, '')}H OT)`;
      }
    }
  }

  return {
    checkInLabel,
    checkOutLabel,
    dailyStatus,
    workedMinutes,
    workedFormatted,
    otHours,
  };
}
