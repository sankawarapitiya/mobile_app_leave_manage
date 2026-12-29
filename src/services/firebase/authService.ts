import {
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  sendPasswordResetEmail,
  signOut,
} from 'firebase/auth';
import {
  doc,
  setDoc,
  getDoc,
  collection,
  query,
  where,
  getDocs,
  limit,
  orderBy,
  onSnapshot,
  Unsubscribe,
} from 'firebase/firestore';
import { auth, db, isFirebaseConfigured } from './config';
import {
  assertClientIsLatestVersion,
  isClientOutdatedForDatabase,
} from '../updateService';
import {
  UserProfile,
  UserRole,
  OrganizationInfo,
  AttendanceRecord,
  DailyAttendanceSummary,
  EmployeeMobileAccess,
} from '../../types';
import { MOCK_USERS } from '../mock/mockData';
import {
  DEFAULT_SHIFT_CONFIG,
  HolidayEntry,
  WorkingShiftConfig,
  MonthlyShiftCounters,
  normalizeShiftConfig,
  evaluateDailyAttendance,
} from '../../utils/shiftRules';

// Short-lived cache of organization working shifts so pull-to-refresh picks up shift changes promptly
const ORG_SHIFTS_CACHE_TTL_MS = 60_000;
const orgShiftsListCache: Record<string, { fetchedAt: number; shifts: { docId: string; data: Record<string, any> }[] }> = {};
const orgHolidaysCache: Record<string, { fetchedAt: number; holidays: HolidayEntry[] }> = {};
const orgEmpShiftIdCache: Record<string, { fetchedAt: number; byUserId: Record<string, string> }> = {};

export const DEFAULT_ORG_ID =
  process.env.EXPO_PUBLIC_DEFAULT_ORG_ID || 'DSOFFICE_LUNUGAMWEHERA';
export const DEFAULT_ORG_NAME =
  process.env.EXPO_PUBLIC_DEFAULT_ORG_NAME || 'DS Office Lunugamwehera';

class AuthValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AuthValidationError';
  }
}

export const normalizeOrgId = (orgId?: string): string =>
  (orgId || DEFAULT_ORG_ID).trim().toUpperCase();

const isAdminOrManagerIdentifier = (userId: string): boolean => {
  const cleanUserId = String(userId || '').trim();
  return (
    !cleanUserId ||
    cleanUserId === 'admin' ||
    cleanUserId === 'manager' ||
    cleanUserId.startsWith('admin') ||
    cleanUserId.startsWith('manager') ||
    cleanUserId.startsWith('usr_')
  );
};

const mapAttendanceDocToRecord = (
  docId: string,
  data: Record<string, any>,
  fallbackUserId = ''
): AttendanceRecord => {
  const punchTime = String(data.punchTime || data.punchIso || '');
  const punchDate = String(data.punchDate || (punchTime ? punchTime.slice(0, 10) : ''));
  return {
    id: docId,
    userId: String(data.userId || data.rawUserId || fallbackUserId),
    employeeName: data.employeeName || '',
    department: data.department || 'General',
    punchTime,
    punchDate,
    punchState: data.punchState,
    punchStateName: data.punchStateName || 'Check-In',
    verifyName: data.verifyName || 'Biometric',
  };
};

export const mapAuthErrorToMessage = (errorCode: string, fallbackMessage?: string): string => {
  switch (errorCode) {
    case 'auth/invalid-email':
      return 'The email address is improperly formatted.';
    case 'auth/user-disabled':
      return 'This user account has been disabled.';
    case 'auth/user-not-found':
      return 'No account found with this email.';
    case 'auth/wrong-password':
    case 'auth/invalid-credential':
      return 'Incorrect credentials. Please verify your email or employee ID and password.';
    case 'auth/email-already-in-use':
      return 'An account already exists with this email. Please sign in instead.';
    case 'auth/operation-not-allowed':
      return 'Email/password sign-in is not enabled for this project.';
    case 'auth/weak-password':
      return 'Password is too weak. Please use at least 6 characters.';
    case 'auth/network-request-failed':
      return 'Network connection failed. Please check your internet connection.';
    case 'auth/too-many-requests':
      return 'Too many unsuccessful attempts. Please try again later.';
    default:
      return fallbackMessage || 'An unexpected authentication error occurred. Please try again.';
  }
};

export const authService = {
  /**
   * Fetch list of available organizations from Cloud Firestore
   */
  fetchAvailableOrganizations: async (): Promise<OrganizationInfo[]> => {
    if (!isFirebaseConfigured || !db) {
      return [
        {
          orgId: 'DSOFFICE_LUNUGAMWEHERA',
          organizationName: 'DS Office Lunugamwehera',
          totalEmployees: 202,
        },
        {
          orgId: 'DSOFFICE_TISSAMAHARAMA',
          organizationName: 'DS Office Tissamaharama',
          totalEmployees: 150,
        },
      ];
    }

    try {
      const snap = await getDocs(collection(db, 'organizations'));
      const list: OrganizationInfo[] = [];
      snap.forEach((d) => {
        const data = d.data();
        list.push({
          orgId: d.id,
          organizationName: data.organizationName || d.id,
          lastSyncAt: data.lastSyncAt ? String(data.lastSyncAt) : undefined,
          totalEmployees: data.totalEmployees || 0,
        });
      });

      return list.length > 0
        ? list
        : [
            {
              orgId: DEFAULT_ORG_ID,
              organizationName: DEFAULT_ORG_NAME,
              totalEmployees: 202,
            },
          ];
    } catch (err) {
      console.warn('[Firestore] fetchAvailableOrganizations fallback:', err);
      return [
        {
          orgId: DEFAULT_ORG_ID,
          organizationName: DEFAULT_ORG_NAME,
          totalEmployees: 202,
        },
      ];
    }
  },

  /**
   * Verify an organization code in Cloud Firestore
   */
  verifyOrganization: async (orgId: string): Promise<OrganizationInfo | null> => {
    const cleanId = (orgId || '').trim().toUpperCase();
    if (!cleanId) return null;

    if (!isFirebaseConfigured || !db) {
      if (cleanId === DEFAULT_ORG_ID) {
        return {
          orgId: DEFAULT_ORG_ID,
          organizationName: DEFAULT_ORG_NAME,
          totalEmployees: 202,
        };
      }
      return {
        orgId: cleanId,
        organizationName: cleanId,
        totalEmployees: 0,
      };
    }

    try {
      const docSnap = await getDoc(doc(db, 'organizations', cleanId));
      if (docSnap.exists()) {
        const data = docSnap.data();
        return {
          orgId: docSnap.id,
          organizationName: data.organizationName || docSnap.id,
          lastSyncAt: data.lastSyncAt ? String(data.lastSyncAt) : undefined,
          totalEmployees: data.totalEmployees || (cleanId === DEFAULT_ORG_ID ? 202 : 0),
        };
      }
      return null;
    } catch (err) {
      console.warn('[Firestore] verifyOrganization error:', err);
      return null;
    }
  },

  /**
   * Look up existing SpeedFace terminal employee by Biometric Fingerprint ID
   */
  lookupEmployeeByFingerprintId: async (
    orgId: string,
    fingerprintId: string
  ): Promise<{
    name: string;
    department: string;
    employeeServiceId: string;
    role: string;
    userId: string;
  } | null> => {
    const cleanId = String(fingerprintId || '').trim();
    const cleanOrg = normalizeOrgId(orgId);
    if (!cleanId || !isFirebaseConfigured || !db) return null;

    try {
      const empDoc = await getDoc(doc(db, 'organizations', cleanOrg, 'employees', cleanId));
      if (empDoc.exists()) {
        const d = empDoc.data();
        return {
          name: d.name || '',
          department: d.department || 'General',
          employeeServiceId: d.employeeServiceId || '',
          role: d.role || 'Staff',
          userId: cleanId,
        };
      }
      return null;
    } catch {
      return null;
    }
  },

  /**
   * Fetch Recent Raw Biometric Punches with Accurate First/Last Punch Classification
   */
  fetchRecentPunches: async (
    orgId: string,
    userId: string,
    options?: { throwOnError?: boolean }
  ): Promise<AttendanceRecord[]> => {
    if (!isFirebaseConfigured || !db) return [];
    if (isClientOutdatedForDatabase()) return [];

    try {
      await assertClientIsLatestVersion(orgId);
      const cleanUserId = String(userId || '').trim();
      const cleanOrg = normalizeOrgId(orgId);
      const isAdminOrManager = isAdminOrManagerIdentifier(cleanUserId);
      const attCol = collection(db, 'organizations', cleanOrg, 'attendance');

      const rawPunches: AttendanceRecord[] = [];

      if (!isAdminOrManager) {
        let snap = await getDocs(
          query(attCol, where('userId', '==', cleanUserId), limit(1000))
        );

        if (snap.empty) {
          snap = await getDocs(
            query(attCol, where('rawUserId', '==', cleanUserId), limit(1000))
          );
        }

        snap.forEach((d) => {
          rawPunches.push(mapAttendanceDocToRecord(d.id, d.data(), cleanUserId));
        });
      } else {
        let snap;
        try {
          snap = await getDocs(query(attCol, orderBy('punchTime', 'desc'), limit(200)));
        } catch {
          snap = await getDocs(query(attCol, limit(500)));
        }

        snap.forEach((d) => {
          rawPunches.push(mapAttendanceDocToRecord(d.id, d.data(), ''));
        });
      }

      // Group by user and date to accurately label First Punch (Check-In) vs Last Punch (Check-Out)
      const userDateGroups: Record<string, AttendanceRecord[]> = {};
      rawPunches.forEach((p) => {
        const key = `${p.userId || 'USER'}___${p.punchDate}`;
        if (!userDateGroups[key]) userDateGroups[key] = [];
        userDateGroups[key].push(p);
      });

      // Accurately label Check-In (First Punch) vs Check-Out (Last Punch)
      Object.values(userDateGroups).forEach((dayPunches) => {
        dayPunches.sort((a, b) => (a.punchTime || '').localeCompare(b.punchTime || ''));
        if (dayPunches.length === 1) {
          dayPunches[0].isFirstPunch = true;
          dayPunches[0].punchStateName = 'Check-In (First Punch)';
        } else {
          dayPunches[0].isFirstPunch = true;
          dayPunches[0].punchStateName = 'Check-In (First Punch)';

          dayPunches[dayPunches.length - 1].isLastPunch = true;
          dayPunches[dayPunches.length - 1].punchStateName = 'Check-Out (Last Punch)';

          for (let i = 1; i < dayPunches.length - 1; i++) {
            dayPunches[i].punchStateName = 'Mid Punch / Break';
          }
        }
      });

      // Sort by punchTime descending so newest biometric punches appear first
      return rawPunches.sort((a, b) => (b.punchTime || '').localeCompare(a.punchTime || ''));
    } catch (err) {
      console.warn('[Firestore] fetchRecentPunches error:', err);
      if (options?.throwOnError) {
        throw err;
      }
      return [];
    }
  },

  /**
   * Fetch the assigned working shift for a specific employee (by reading `shiftId` from
   * `organizations/{orgId}/employees/{userId}` and matching against `organizations/{orgId}/working_shifts`),
   * falling back to the organization's default shift when unassigned.
   */
  fetchOrgShiftConfig: async (orgId: string, userId?: string): Promise<WorkingShiftConfig> => {
    const cleanOrg = (orgId || DEFAULT_ORG_ID).trim().toUpperCase();
    if (!isFirebaseConfigured || !db) return { ...DEFAULT_SHIFT_CONFIG };

    try {
      const now = Date.now();
      let cached = orgShiftsListCache[cleanOrg];
      if (!cached || now - cached.fetchedAt > ORG_SHIFTS_CACHE_TTL_MS) {
        const snap = await getDocs(collection(db, 'organizations', cleanOrg, 'working_shifts'));
        cached = {
          fetchedAt: now,
          shifts: snap.docs.map((d) => ({ docId: d.id, data: d.data() || {} })),
        };
        orgShiftsListCache[cleanOrg] = cached;
      }

      if (cached.shifts.length === 0) {
        return { ...DEFAULT_SHIFT_CONFIG };
      }

      // 1. Resolve employee's assigned shiftId if a specific userId was supplied
      const cleanUserId = String(userId || '').replace(/^emp_/, '').trim();
      if (cleanUserId && cleanUserId.toLowerCase() !== 'admin') {
        let assignedShiftId: string | null = null;
        try {
          let empSnap = await getDoc(doc(db, 'organizations', cleanOrg, 'employees', cleanUserId));
          if (!empSnap.exists()) {
            empSnap = await getDoc(doc(db, 'organizations', cleanOrg, 'employees', `emp_${cleanUserId}`));
          }
          if (empSnap.exists()) {
            const empData = empSnap.data() || {};
            const rawShiftId = empData.shiftId ?? empData.shift_id;
            if (rawShiftId !== undefined && rawShiftId !== null && String(rawShiftId).trim() !== '') {
              assignedShiftId = String(rawShiftId).trim();
            }
          }
        } catch {
          // Fall back to org default shift
        }

        if (assignedShiftId) {
          const assignedMatch = cached.shifts.find(({ docId, data }) => {
            const candidateIds = [
              docId,
              docId.replace(/^shift_/, ''),
              data.id !== undefined ? String(data.id) : '',
              data.shiftId !== undefined ? String(data.shiftId) : '',
              data.shift_id !== undefined ? String(data.shift_id) : '',
            ].filter(Boolean);
            return (
              candidateIds.includes(assignedShiftId!) ||
              candidateIds.includes(`shift_${assignedShiftId}`)
            );
          });
          if (assignedMatch) {
            return normalizeShiftConfig({ id: assignedMatch.docId.replace(/^shift_/, ''), ...assignedMatch.data });
          }
        }
      }

      // 2. Fallback to organization default shift
      const defaultEntry =
        cached.shifts.find(
          ({ data }) => data.isDefault === true || data.is_default === 1 || data.is_default === true
        ) || cached.shifts[0];
      return normalizeShiftConfig({ id: defaultEntry.docId.replace(/^shift_/, ''), ...defaultEntry.data });
    } catch {
      // Fallback to default shift rules
    }
    return { ...DEFAULT_SHIFT_CONFIG };
  },

  /**
   * Fetch organization holidays from `organizations/{orgId}/holidays` (cached 60s)
   * so weekend/holiday attendance classification matches Web shiftEngine.js.
   */
  fetchOrgHolidays: async (orgId: string): Promise<HolidayEntry[]> => {
    const cleanOrg = (orgId || DEFAULT_ORG_ID).trim().toUpperCase();
    if (!isFirebaseConfigured || !db) return [];

    try {
      const now = Date.now();
      const cached = orgHolidaysCache[cleanOrg];
      if (cached && now - cached.fetchedAt < ORG_SHIFTS_CACHE_TTL_MS) {
        return cached.holidays;
      }

      const snap = await getDocs(collection(db, 'organizations', cleanOrg, 'holidays'));
      const holidays: HolidayEntry[] = [];
      snap.docs.forEach((d) => {
        const data = d.data() || {};
        const hDate = String(data.holidayDate || data.holiday_date || data.date || '').slice(0, 10);
        if (!hDate) return;
        holidays.push({
          holidayDate: hDate,
          name: String(data.name || 'Holiday'),
          isRecurring: Boolean(data.isRecurring ?? data.is_recurring),
          holidayType: data.holidayType || data.holiday_type || undefined,
        });
      });

      orgHolidaysCache[cleanOrg] = { fetchedAt: now, holidays };
      return holidays;
    } catch {
      return [];
    }
  },

  /**
   * Fetch a map of `userId -> WorkingShiftConfig` for multi-employee (Admin/Manager) views
   * so every employee's attendance is evaluated against their own assigned shift.
   */
  fetchEmployeeShiftMap: async (
    orgId: string
  ): Promise<Record<string, WorkingShiftConfig>> => {
    const cleanOrg = (orgId || DEFAULT_ORG_ID).trim().toUpperCase();
    if (!isFirebaseConfigured || !db) return {};

    try {
      const now = Date.now();
      let shiftsCached = orgShiftsListCache[cleanOrg];
      if (!shiftsCached || now - shiftsCached.fetchedAt > ORG_SHIFTS_CACHE_TTL_MS) {
        const snap = await getDocs(collection(db, 'organizations', cleanOrg, 'working_shifts'));
        shiftsCached = {
          fetchedAt: now,
          shifts: snap.docs.map((d) => ({ docId: d.id, data: d.data() || {} })),
        };
        orgShiftsListCache[cleanOrg] = shiftsCached;
      }
      if (shiftsCached.shifts.length === 0) return {};

      let empCached = orgEmpShiftIdCache[cleanOrg];
      if (!empCached || now - empCached.fetchedAt > ORG_SHIFTS_CACHE_TTL_MS) {
        const empSnap = await getDocs(collection(db, 'organizations', cleanOrg, 'employees'));
        const byUserId: Record<string, string> = {};
        empSnap.docs.forEach((d) => {
          const data = d.data() || {};
          const rawShiftId = data.shiftId ?? data.shift_id;
          if (rawShiftId === undefined || rawShiftId === null || String(rawShiftId).trim() === '') return;
          const sid = String(rawShiftId).trim();
          const uid1 = String(data.rawUserId || data.userId || d.id).replace(/^emp_/, '').trim();
          if (uid1) byUserId[uid1] = sid;
          byUserId[d.id] = sid;
        });
        empCached = { fetchedAt: now, byUserId };
        orgEmpShiftIdCache[cleanOrg] = empCached;
      }

      const resolveShiftById = (sid: string): WorkingShiftConfig | null => {
        const match = shiftsCached!.shifts.find(({ docId, data }) => {
          const ids = [
            docId,
            docId.replace(/^shift_/, ''),
            data.id !== undefined ? String(data.id) : '',
            data.shiftId !== undefined ? String(data.shiftId) : '',
            data.shift_id !== undefined ? String(data.shift_id) : '',
          ].filter(Boolean);
          return ids.includes(sid) || ids.includes(`shift_${sid}`);
        });
        return match ? normalizeShiftConfig({ id: match.docId.replace(/^shift_/, ''), ...match.data }) : null;
      };

      const resolvedMap: Record<string, WorkingShiftConfig> = {};
      const memoByShiftId: Record<string, WorkingShiftConfig | null> = {};
      for (const [uid, sid] of Object.entries(empCached.byUserId)) {
        if (!(sid in memoByShiftId)) {
          memoByShiftId[sid] = resolveShiftById(sid);
        }
        if (memoByShiftId[sid]) {
          resolvedMap[uid] = memoByShiftId[sid]!;
        }
      }
      return resolvedMap;
    } catch {
      return {};
    }
  },

  /**
   * Synchronously build Daily Biometric Attendance Summary from already-fetched punches
   */
  buildDailyAttendanceSummary: (
    punches: AttendanceRecord[],
    userId: string,
    shiftConfig: WorkingShiftConfig = DEFAULT_SHIFT_CONFIG,
    holidays: HolidayEntry[] = [],
    employeeShiftMap?: Record<string, WorkingShiftConfig>
  ): DailyAttendanceSummary[] => {
    try {
      if (!punches || punches.length === 0) return [];

      const isAdminOrManager = isAdminOrManagerIdentifier(userId);

      // Group punches: for single user by date, for admin/manager by date and employee
      const userDateMap: Record<string, AttendanceRecord[]> = {};
      punches.forEach((p) => {
        const date = p.punchDate || (p.punchTime ? p.punchTime.slice(0, 10) : 'unknown');
        const groupKey = isAdminOrManager ? `${date}___${p.userId || p.employeeName || 'USER'}` : date;
        if (!userDateMap[groupKey]) userDateMap[groupKey] = [];
        userDateMap[groupKey].push(p);
      });

      const dailySummaries: DailyAttendanceSummary[] = [];

      // Process strictly chronologically (date ASC) so monthly Grace & Short Leave quotas match Web shiftEngine.js
      const sortedDayEntries = Object.entries(userDateMap).sort(([kA], [kB]) => {
        const dateA = kA.split('___')[0] || '';
        const dateB = kB.split('___')[0] || '';
        if (dateA !== dateB) return dateA.localeCompare(dateB);
        return kA.localeCompare(kB);
      });

      const monthlyCounters: Record<string, MonthlyShiftCounters> = {};

      for (const [, dayPunches] of sortedDayEntries) {
        dayPunches.sort((a, b) => (a.punchTime || '').localeCompare(b.punchTime || ''));
        const firstPunch = dayPunches[0];
        const lastPunch = dayPunches.length > 1 ? dayPunches[dayPunches.length - 1] : null;

        const date = firstPunch.punchDate || (firstPunch.punchTime ? firstPunch.punchTime.slice(0, 10) : 'unknown');
        const checkInTime = firstPunch.punchTime ? firstPunch.punchTime.slice(11, 19) : '--:--';
        const checkOutTime = lastPunch && lastPunch.punchTime ? lastPunch.punchTime.slice(11, 19) : '-';

        const monthKey = `${firstPunch.userId}___${date.slice(0, 7)}`;
        if (!monthlyCounters[monthKey]) {
          monthlyCounters[monthKey] = { graceUsed: 0, shortLeaveUsed: 0 };
        }

        // Resolve per-employee shift in multi-employee (Admin/Manager) views
        const cleanEmpId = String(firstPunch.userId || '').replace(/^emp_/, '').trim();
        const effectiveShift =
          (isAdminOrManager && employeeShiftMap && (employeeShiftMap[cleanEmpId] || employeeShiftMap[firstPunch.userId])) ||
          shiftConfig;

        const evalResult = evaluateDailyAttendance(
          checkInTime,
          lastPunch && lastPunch.punchTime ? checkOutTime : null,
          dayPunches.length,
          effectiveShift,
          monthlyCounters[monthKey],
          { dateStr: date, holidays }
        );

        const dateParts = date.split('-').map(Number);
        let dayName = '';
        if (dateParts.length === 3) {
          const dObj = new Date(dateParts[0], dateParts[1] - 1, dateParts[2]);
          dayName = dObj.toLocaleDateString('en-US', { weekday: 'short' });
        }

        dailySummaries.push({
          id: `${date}_${firstPunch.userId}_${firstPunch.id}`,
          date,
          dayName,
          userId: firstPunch.userId,
          employeeName: firstPunch.employeeName,
          department: firstPunch.department,
          checkInTime,
          checkInLabel: evalResult.checkInLabel,
          checkOutTime,
          checkOutLabel: evalResult.checkOutLabel,
          workedFormatted: evalResult.workedFormatted,
          workedMinutes: evalResult.workedMinutes,
          dailyStatus: evalResult.dailyStatus,
          punchCount: dayPunches.length,
          punches: dayPunches,
        });
      }

      // Sort: newest date first, then latest checkInTime
      return dailySummaries.sort((a, b) => {
        const dComp = (b.date || '').localeCompare(a.date || '');
        if (dComp !== 0) return dComp;
        return (b.checkInTime || '').localeCompare(a.checkInTime || '');
      });
    } catch (err) {
      console.warn('[Firestore] buildDailyAttendanceSummary error:', err);
      return [];
    }
  },

  /**
   * Fetch Daily Biometric Attendance Summary
   * Calculates Check-In (First Punch), Check-Out (Last Punch), worked duration, and daily status.
   */
  fetchDailyAttendanceSummary: async (
    orgId: string,
    userId: string
  ): Promise<DailyAttendanceSummary[]> => {
    try {
      const [punches, shiftConfig] = await Promise.all([
        authService.fetchRecentPunches(orgId, userId),
        authService.fetchOrgShiftConfig(orgId, userId),
      ]);
      return authService.buildDailyAttendanceSummary(punches, userId, shiftConfig);
    } catch (err) {
      console.warn('[Firestore] fetchDailyAttendanceSummary error:', err);
      return [];
    }
  },

  /**
   * Sign In with Organization Partition & Cloud Firestore Lookup
   * Supports:
   * - Email/Password with Firebase Auth
   * - System Users (admin/manager/staff) from organizations/{orgId}/system_users
   * - Employee ID / User ID (e.g. '10', '2', '5') from organizations/{orgId}/employees
   */
  signIn: async (
    identifier: string,
    password: string,
    orgId: string = DEFAULT_ORG_ID
  ): Promise<UserProfile> => {
    const trimmedId = identifier.trim();
    const cleanOrg = normalizeOrgId(orgId);

    if (!isFirebaseConfigured || !db) {
      // Offline / Local Mock Fallback
      await new Promise((resolve) => setTimeout(resolve, 500));
      const matched = MOCK_USERS.find(
        (u) =>
          u.email.toLowerCase() === trimmedId.toLowerCase() ||
          u.uid.toLowerCase() === trimmedId.toLowerCase()
      );
      if (matched) return { ...matched, orgId: cleanOrg, orgName: DEFAULT_ORG_NAME };

      const isMgr =
        trimmedId.toLowerCase().includes('admin') ||
        trimmedId.toLowerCase().includes('manager');
      return {
        uid: `user_${Date.now()}`,
        fullName: trimmedId.includes('@') ? trimmedId.split('@')[0] : `Employee ${trimmedId}`,
        email: trimmedId.includes('@') ? trimmedId : `${trimmedId}@lunugamwehera.gov.lk`,
        role: isMgr ? 'manager' : 'employee',
        department: 'General',
        designation: isMgr ? 'System Administrator' : 'Staff Member',
        orgId: cleanOrg,
        orgName: DEFAULT_ORG_NAME,
        createdAt: new Date().toISOString(),
      };
    }

    try {
      await assertClientIsLatestVersion(cleanOrg);
      // 1. Fetch organization metadata
      let orgName = DEFAULT_ORG_NAME;
      try {
        const orgDoc = await getDoc(doc(db, 'organizations', cleanOrg));
        if (orgDoc.exists() && orgDoc.data().organizationName) {
          orgName = orgDoc.data().organizationName;
        }
      } catch {
        // Continue with default
      }

      // 2. Try native Firebase Auth if input is an email
      let firebaseUid: string | null = null;
      if (trimmedId.includes('@') && auth) {
        try {
          const cred = await signInWithEmailAndPassword(auth, trimmedId, password);
          firebaseUid = cred.user.uid;
        } catch (authErr: any) {
          console.log('[Auth] Firebase Auth direct sign-in notice:', authErr.code);
        }
      }

      // 2.5 Check organizations/{orgId}/mobile_app_users in Cloud Firestore
      try {
        const mobCol = collection(db, 'organizations', cleanOrg, 'mobile_app_users');
        const empCol = collection(db, 'organizations', cleanOrg, 'employees');
        let mobDocSnap = null;

        if (firebaseUid) {
          const uidDoc = await getDoc(doc(mobCol, firebaseUid));
          if (uidDoc.exists()) mobDocSnap = uidDoc;
        }

        if (!mobDocSnap && trimmedId) {
          const idDoc = await getDoc(doc(mobCol, trimmedId));
          if (idDoc.exists()) mobDocSnap = idDoc;
        }

        if (!mobDocSnap) {
          const searchQueries = [
            query(mobCol, where('email', '==', trimmedId.toLowerCase()), limit(1)),
            query(mobCol, where('fingerprint_id', '==', trimmedId), limit(1)),
            query(mobCol, where('fingerprintId', '==', trimmedId), limit(1)),
            query(mobCol, where('rawUserId', '==', trimmedId), limit(1)),
            query(mobCol, where('employeeServiceId', '==', trimmedId.toUpperCase()), limit(1)),
          ];
          for (const mq of searchQueries) {
            const s = await getDocs(mq);
            if (!s.empty) {
              mobDocSnap = s.docs[0];
              break;
            }
          }
        }

        if (mobDocSnap && mobDocSnap.exists()) {
          const mobData = mobDocSnap.data();
          const isEnabled = mobData.isMobileEnabled !== false && mobData.status !== 'disabled';
          if (!isEnabled) {
            throw new AuthValidationError(
              `Mobile app login is currently disabled for ${mobData.fullName || trimmedId}. Please contact an administrator to activate your mobile access.`
            );
          }

          const configuredPin = String(mobData.pin || '').trim();
          const enteredSecret = password.trim();
          const isValidSecret =
            Boolean(firebaseUid) ||
            (configuredPin.length >= 4 && enteredSecret === configuredPin);

          if (!isValidSecret) {
            throw new AuthValidationError(
              'Incorrect PIN or password. Please enter your valid 4-6 digit PIN.'
            );
          }

          let mobFp = String(
            mobData.fingerprint_id || mobData.fingerprintId || mobData.rawUserId || ''
          ).trim();
          let resolvedServiceId = mobData.employeeServiceId || '';
          let resolvedDept = mobData.department || '';
          let resolvedName = mobData.fullName || '';
          let resolvedDesignation = mobData.designation || '';
          let resolvedEmail = mobData.email || '';

          // Enrich sparse mobile_app_users docs (e.g. PIN-only docs keyed by employeeId) from employees/{id}
          const candidateEmpIds = Array.from(
            new Set([mobFp, !firebaseUid ? mobDocSnap.id : '', trimmedId].filter(Boolean))
          );

          let linkedEmpData: Record<string, any> | null = null;
          let linkedEmpId = '';

          for (const empCand of candidateEmpIds) {
            try {
              const eDoc = await getDoc(doc(empCol, empCand));
              if (eDoc.exists()) {
                linkedEmpData = eDoc.data();
                linkedEmpId = eDoc.id;
                break;
              }
            } catch {
              // Continue
            }
          }

          if (!linkedEmpData && (mobData.email || trimmedId.includes('@'))) {
            try {
              const eq = query(
                empCol,
                where('email', '==', (mobData.email || trimmedId).toLowerCase()),
                limit(1)
              );
              const es = await getDocs(eq);
              if (!es.empty) {
                linkedEmpData = es.docs[0].data();
                linkedEmpId = es.docs[0].id;
              }
            } catch {
              // Continue
            }
          }

          if (linkedEmpData) {
            mobFp = mobFp || String(linkedEmpData.rawUserId || linkedEmpData.userId || linkedEmpId);
            resolvedServiceId = resolvedServiceId || linkedEmpData.employeeServiceId || '';
            resolvedDept = resolvedDept || linkedEmpData.department || 'General';
            resolvedName = resolvedName || linkedEmpData.name || `Employee ${mobFp}`;
            resolvedDesignation = resolvedDesignation || linkedEmpData.role || 'Staff Member';
            resolvedEmail =
              resolvedEmail ||
              (linkedEmpData.email && linkedEmpData.email !== '-'
                ? linkedEmpData.email
                : `${mobFp}@lunugamwehera.gov.lk`);
          }

          const finalFp = mobFp || (!firebaseUid ? mobDocSnap.id : '');
          const roleStr = String(mobData.role || resolvedDesignation || 'employee').toLowerCase();
          const resolvedRole: UserRole =
            roleStr.includes('admin') || roleStr.includes('manager') || roleStr.includes('head')
              ? 'manager'
              : 'employee';

          return {
            uid: mobDocSnap.id,
            fullName: resolvedName || (finalFp ? `Employee #${finalFp}` : 'Staff Member'),
            email: resolvedEmail || (trimmedId.includes('@') ? trimmedId : `${finalFp || trimmedId}@lunugamwehera.gov.lk`),
            role: resolvedRole,
            department: resolvedDept || 'General',
            designation: resolvedDesignation || 'Staff Member',
            fingerprintId: finalFp || undefined,
            fingerprint_id: finalFp || undefined,
            rawUserId: finalFp || mobDocSnap.id,
            employeeServiceId: resolvedServiceId,
            orgId: cleanOrg,
            orgName: mobData.orgName || orgName,
            attendanceLinked: Boolean(finalFp),
            isMobileEnabled: true,
            pin: configuredPin || undefined,
            createdAt: mobData.createdAt || new Date().toISOString(),
          };
        }
      } catch (mobErr) {
        if (mobErr instanceof AuthValidationError) throw mobErr;
        console.warn('[Firestore] mobile_app_users lookup notice:', mobErr);
      }

      // 3. Check organizations/{orgId}/system_users in Cloud Firestore
      try {
        const sysCol = collection(db, 'organizations', cleanOrg, 'system_users');
        let sysSnap = await getDocs(
          query(sysCol, where('email', '==', trimmedId.toLowerCase()))
        );

        if (sysSnap.empty) {
          sysSnap = await getDocs(
            query(sysCol, where('username', '==', trimmedId.toLowerCase()))
          );
        }

        if (!sysSnap.empty) {
          const sysData = sysSnap.docs[0].data();
          const sysRole = (sysData.role || 'staff').toLowerCase();
          const isManager = sysRole === 'admin' || sysRole === 'manager';

          const storedSecret = String(sysData.passwordHash || '').trim();
          const hasPlainSecret = Boolean(storedSecret && !storedSecret.startsWith('$'));
          const isPasswordValid =
            Boolean(firebaseUid) ||
            (hasPlainSecret && password === storedSecret);

          if (!isPasswordValid) {
            // Web-console accounts store a one-way hash that the app cannot verify (by design).
            if (!storedSecret || storedSecret.startsWith('$')) {
              throw new AuthValidationError(
                'This administrator account must sign in with your Employee ID and PIN, or use the web console.'
              );
            }
            throw new AuthValidationError('Incorrect password for system account.');
          }

          // Lookup corresponding employee record in organizations/{cleanOrg}/employees
          let empData: any = null;
          let empDocId = '';
          try {
            const empCol = collection(db, 'organizations', cleanOrg, 'employees');
            if (sysData.rawUserId || sysData.fingerprintId) {
              const targetEmpId = String(sysData.rawUserId || sysData.fingerprintId);
              const eDoc = await getDoc(doc(empCol, targetEmpId));
              if (eDoc.exists()) {
                empData = eDoc.data();
                empDocId = eDoc.id;
              }
            }

            if (!empData && sysData.email) {
              const eq = query(empCol, where('email', '==', sysData.email.toLowerCase()), limit(1));
              const es = await getDocs(eq);
              if (!es.empty) {
                empData = es.docs[0].data();
                empDocId = es.docs[0].id;
              }
            }

            if (!empData) {
              const searchTerms = [sysData.username, sysData.displayName]
                .filter(Boolean)
                .map((s: string) => s.toLowerCase().trim());
              const allEmpSnap = await getDocs(empCol);
              for (const d of allEmpSnap.docs) {
                const ed = d.data();
                const empName = String(ed.name || '').toLowerCase().trim();
                const empServiceId = String(ed.employeeServiceId || '').toLowerCase().trim();
                if (searchTerms.some((t) => t && (empName === t || empName.includes(t) || t.includes(empName) || empServiceId === t))) {
                  empData = ed;
                  empDocId = d.id;
                  break;
                }
              }
            }
          } catch (empLookupErr) {
            console.warn('[Auth] Employee resolution for system user notice:', empLookupErr);
          }

          const resolvedFp = String(empData?.rawUserId || empData?.fingerprintId || empDocId || sysData.rawUserId || sysData.fingerprintId || '').trim();

          return {
            uid: sysData.uid || sysSnap.docs[0].id,
            fullName: empData?.name || sysData.displayName || sysData.username || 'System User',
            email: sysData.email || trimmedId,
            role: isManager ? 'manager' : 'employee',
            department: empData?.department || 'Administration',
            designation: isManager ? 'System Administrator' : (empData?.role || 'Staff Member'),
            fingerprintId: resolvedFp || undefined,
            fingerprint_id: resolvedFp || undefined,
            rawUserId: resolvedFp || undefined,
            employeeServiceId: empData?.employeeServiceId || '',
            orgId: cleanOrg,
            orgName,
            phone: sysData.phone || '',
            attendanceLinked: Boolean(resolvedFp),
            createdAt: sysData.updatedAt
              ? new Date(sysData.updatedAt.seconds ? sysData.updatedAt.seconds * 1000 : Date.now()).toISOString()
              : new Date().toISOString(),
          };
        }
      } catch (sysErr) {
        if (sysErr instanceof AuthValidationError) throw sysErr;
        console.warn('[Firestore] system_users check notice:', sysErr);
      }

      // 4. Check organizations/{orgId}/employees in Cloud Firestore
      try {
        const empCol = collection(db, 'organizations', cleanOrg, 'employees');
        let empDoc = await getDoc(doc(empCol, trimmedId));

        if (!empDoc.exists()) {
          const employeeQueries = [
            query(empCol, where('rawUserId', '==', trimmedId), limit(1)),
            query(empCol, where('employeeServiceId', '==', trimmedId), limit(1)),
            query(empCol, where('employeeServiceId', '==', trimmedId.toUpperCase()), limit(1)),
            ...(trimmedId.includes('@')
              ? [query(empCol, where('email', '==', trimmedId.toLowerCase()), limit(1))]
              : []),
          ];
          for (const eq of employeeQueries) {
            const s = await getDocs(eq);
            if (!s.empty) {
              empDoc = s.docs[0] as any;
              break;
            }
          }
        }

        if (empDoc.exists()) {
          const empData = empDoc.data();
          const empRawId = String(empData.rawUserId || empData.userId || empDoc.id).trim();

          // Check if employee has a linked mobile_app_users record
          let mobUserDoc: any = null;
          try {
            const mRef = doc(db, 'organizations', cleanOrg, 'mobile_app_users', empRawId);
            const mSnap = await getDoc(mRef);
            if (mSnap.exists()) mobUserDoc = mSnap.data();
          } catch {
            // Continue
          }

          const isEnabled = Boolean(
            (mobUserDoc && mobUserDoc.isMobileEnabled !== false && mobUserDoc.status !== 'disabled') ||
            empData.isMobileEnabled === true
          );

          if (!isEnabled) {
            throw new AuthValidationError(
              `Mobile app login is not activated for ${empData.name || trimmedId}. Please contact your administrator to activate your mobile login.`
            );
          }

          const configuredPin = String(mobUserDoc?.pin || empData.mobilePin || '').trim();
          const enteredSecret = password.trim();
          const isValidSecret =
            Boolean(firebaseUid) ||
            (configuredPin.length >= 4 && enteredSecret === configuredPin);

          if (!isValidSecret) {
            throw new AuthValidationError(
              'Incorrect PIN or password. Please enter your valid 4-6 digit PIN.'
            );
          }

          const roleStr = String(mobUserDoc?.role || empData.mobileRole || empData.role || 'Staff').toLowerCase();
          const isManager =
            /\b(admin|administrator|super[\s_-]?admin)\b/i.test(roleStr) ||
            /\b(manager|head)\b/i.test(roleStr);

          return {
            uid: mobUserDoc?.uid || `emp_${empRawId}`,
            rawUserId: empRawId,
            fullName: mobUserDoc?.fullName || empData.name || `Employee ${empRawId}`,
            email: mobUserDoc?.email || (empData.email && empData.email !== '-' ? empData.email : `${empRawId}@lunugamwehera.gov.lk`),
            role: isManager ? 'manager' : 'employee',
            department: mobUserDoc?.department || empData.department || 'General',
            designation: mobUserDoc?.designation || empData.role || 'Staff',
            employeeServiceId: empData.employeeServiceId || '',
            fingerprintId: empRawId,
            fingerprint_id: empRawId,
            attendanceLinked: true,
            isMobileEnabled: true,
            pin: configuredPin || undefined,
            orgId: cleanOrg,
            orgName,
            createdAt: new Date().toISOString(),
          };
        }
      } catch (empErr) {
        if (empErr instanceof AuthValidationError) throw empErr;
        console.warn('[Firestore] employees check notice:', empErr);
      }

      // 5. Fallback check on top-level users collection
      if (firebaseUid) {
        const userDoc = await getDoc(doc(db, 'users', firebaseUid));
        if (userDoc.exists()) {
          return { ...(userDoc.data() as UserProfile), orgId: cleanOrg, orgName };
        }
      }

      throw new Error(
        `User "${trimmedId}" not found in organization "${cleanOrg}". Please verify your credentials or select the correct organization.`
      );
    } catch (err: any) {
      console.error('[AuthService] signIn error:', err);
      throw new Error(err.message || 'Authentication failed. Please verify credentials.');
    }
  },

  signUp: async (
    email: string,
    password: string,
    fullName: string,
    fingerprintId: string = '',
    role: UserRole = 'employee',
    department: string = 'General',
    designation: string = 'Staff Member',
    orgId: string = DEFAULT_ORG_ID
  ): Promise<UserProfile> => {
    const cleanOrg = normalizeOrgId(orgId);
    await assertClientIsLatestVersion(cleanOrg);
    const cleanFingerprintId = String(fingerprintId || '').trim();
    let orgName = DEFAULT_ORG_NAME;

    // Normalize email: ensure it has a valid @domain format for Firebase Auth
    let cleanEmail = (email || '').trim().toLowerCase();
    if (!cleanEmail.includes('@')) {
      const safeUser =
        cleanEmail.replace(/[^a-z0-9._-]/g, '') ||
        (cleanFingerprintId ? `emp${cleanFingerprintId}` : `user${Date.now()}`);
      cleanEmail = `${safeUser}@lunugamwehera.gov.lk`;
    }

    // Ensure password satisfies Firebase Auth requirements (minimum 6 characters)
    let cleanPassword = String(password || '').trim();
    if (cleanPassword.length < 6) {
      cleanPassword = cleanPassword.padEnd(6, '0');
    }

    // 1. Fetch organization metadata if available
    if (isFirebaseConfigured && db) {
      try {
        const orgDoc = await getDoc(doc(db, 'organizations', cleanOrg));
        if (orgDoc.exists() && orgDoc.data().organizationName) {
          orgName = orgDoc.data().organizationName;
        }
      } catch {
        // Continue
      }
    }

    // 2. Link with existing terminal employee if fingerprint ID matches
    let resolvedName = fullName;
    let resolvedDept = department;
    let resolvedDesignation = designation;
    let resolvedServiceId = '';

    if (cleanFingerprintId && isFirebaseConfigured && db) {
      try {
        const empDoc = await getDoc(doc(db, 'organizations', cleanOrg, 'employees', cleanFingerprintId));
        if (empDoc.exists()) {
          const empData = empDoc.data();
          if (empData.name && !fullName.trim()) resolvedName = empData.name;
          if (empData.department) resolvedDept = empData.department;
          if (empData.employeeServiceId) resolvedServiceId = empData.employeeServiceId;
          if (empData.role) resolvedDesignation = empData.role;
        }
      } catch (linkErr) {
        console.warn('[Firestore] employee auto-link notice:', linkErr);
      }
    }

    if (!isFirebaseConfigured || !auth || !db) {
      await new Promise((resolve) => setTimeout(resolve, 500));
      return {
        uid: `user_${Date.now()}`,
        fullName: resolvedName || fullName || `Employee #${cleanFingerprintId}`,
        email: cleanEmail,
        role,
        department: resolvedDept,
        designation: resolvedDesignation,
        fingerprintId: cleanFingerprintId,
        fingerprint_id: cleanFingerprintId,
        rawUserId: cleanFingerprintId,
        employeeServiceId: resolvedServiceId,
        orgId: cleanOrg,
        orgName,
        attendanceLinked: Boolean(cleanFingerprintId),
        createdAt: new Date().toISOString(),
      };
    }

    try {
      let uid: string;
      try {
        const userCredential = await createUserWithEmailAndPassword(auth, cleanEmail, cleanPassword);
        uid = userCredential.user.uid;
      } catch (createErr: any) {
        if (createErr.code === 'auth/email-already-in-use') {
          // If already exists in Firebase Auth, attempt to sign in to link the mobile profile
          try {
            const signCred = await signInWithEmailAndPassword(auth, cleanEmail, cleanPassword);
            uid = signCred.user.uid;
          } catch {
            throw new Error(
              `An account already exists for ${cleanEmail}. Please go to Sign In or use a different email/username.`
            );
          }
        } else {
          throw createErr;
        }
      }

      const profile: UserProfile = {
        uid,
        fullName: resolvedName || fullName || `Employee #${cleanFingerprintId}`,
        email: cleanEmail,
        role,
        department: resolvedDept,
        designation: resolvedDesignation,
        fingerprintId: cleanFingerprintId,
        fingerprint_id: cleanFingerprintId,
        rawUserId: cleanFingerprintId,
        employeeServiceId: resolvedServiceId,
        orgId: cleanOrg,
        orgName,
        attendanceLinked: Boolean(cleanFingerprintId),
        createdAt: new Date().toISOString(),
      };

      // 1. SAVE TO organizations/{orgId}/mobile_app_users/{uid} (Core requirement)
      await setDoc(doc(db, 'organizations', cleanOrg, 'mobile_app_users', uid), {
        ...profile,
        fingerprint_id: cleanFingerprintId,
        attendanceQueryId: cleanFingerprintId,
        registeredVia: 'mobile_app',
        updatedAt: new Date().toISOString(),
      });

      // 2. Also save to root users/{uid} for global directory index
      await setDoc(doc(db, 'users', uid), profile).catch((e) =>
        console.warn('[Firestore] users profile write notice:', e.message)
      );

      return profile;
    } catch (err: any) {
      console.error('[AuthService] signUp error:', err);
      if (err.message && !err.code) {
        throw err;
      }
      throw new Error(mapAuthErrorToMessage(err.code || '', err.message));
    }
  },

  sendPasswordReset: async (email: string): Promise<void> => {
    if (!isFirebaseConfigured || !auth) {
      await new Promise((resolve) => setTimeout(resolve, 500));
      return;
    }
    try {
      await sendPasswordResetEmail(auth, email);
    } catch (err: any) {
      throw new Error(mapAuthErrorToMessage(err.code || ''));
    }
  },

  signOutUser: async (): Promise<void> => {
    if (isFirebaseConfigured && auth) {
      await signOut(auth);
    }
  },

  /**
   * Subscribe to all employees in the system merged with their real-time mobile app access & PIN status
   */
  subscribeToMobileAppUsers: (
    orgId: string,
    onData: (users: EmployeeMobileAccess[]) => void
  ): Unsubscribe => {
    const cleanOrg = normalizeOrgId(orgId);
    if (!isFirebaseConfigured || !db) {
      onData([]);
      return () => {};
    }

    try {
      const empCol = collection(db, 'organizations', cleanOrg, 'employees');
      const mobCol = collection(db, 'organizations', cleanOrg, 'mobile_app_users');

      const empMap = new Map<string, any>();
      const mobMap = new Map<string, any>();

      const mergeAndEmit = () => {
        const unifiedList: EmployeeMobileAccess[] = [];

        // 1. Process all employees from organizations/{cleanOrg}/employees
        empMap.forEach((empData, empId) => {
          const rawId = String(empData.rawUserId || empData.userId || empId).trim();
          const mobData =
            mobMap.get(rawId) ||
            mobMap.get(empId) ||
            mobMap.get(String(empData.fingerprintId || '')) ||
            (empData.email && mobMap.get(String(empData.email).toLowerCase()));

          const isMobileEnabled = Boolean(
            (mobData && mobData.isMobileEnabled !== false && mobData.status !== 'disabled') ||
            empData.isMobileEnabled === true
          );

          const pin = String(mobData?.pin || empData.mobilePin || '').trim();
          const roleStr = String(mobData?.role || empData.mobileRole || empData.role || 'Staff').toLowerCase();
          const isManager = roleStr.includes('admin') || roleStr.includes('manager') || roleStr.includes('head');

          unifiedList.push({
            userId: empId,
            rawUserId: rawId,
            name: empData.name || (rawId ? `Employee #${rawId}` : 'Unnamed Employee'),
            department: mobData?.department || empData.department || 'General',
            role: empData.role || 'Staff',
            designation: mobData?.designation || empData.role || 'Staff Member',
            employeeServiceId: empData.employeeServiceId || mobData?.employeeServiceId || '',
            email: mobData?.email || (empData.email && empData.email !== '-' ? empData.email : `${rawId}@lunugamwehera.gov.lk`),
            phone: mobData?.phone || empData.phone || '',
            nic: empData.nic || '',
            isMobileEnabled,
            pin: pin || undefined,
            pinSetAt: mobData?.pinSetAt || empData.pinSetAt,
            mobileRole: (isManager ? 'manager' : 'employee') as UserRole,
            mobileUserId: mobData?.uid || empId,
            attendanceLinked: true,
            photoUrl: empData.photoUrl || empData.photo || null,
            updatedAt: mobData?.updatedAt || empData.updatedAt,
          });
        });

        // 2. Also check if any standalone mobile_app_users exist that are not yet in employees
        mobMap.forEach((mobData, mobId) => {
          if (String(mobId).startsWith('_')) return;
          const rawId = String(mobData.rawUserId || mobData.fingerprintId || mobId).trim();
          if (!empMap.has(rawId) && !empMap.has(mobId)) {
            const roleStr = String(mobData.role || mobData.designation || 'Staff').toLowerCase();
            const isManager = roleStr.includes('admin') || roleStr.includes('manager');
            unifiedList.push({
              userId: mobId,
              rawUserId: rawId || mobId,
              name: mobData.fullName || 'Mobile User',
              department: mobData.department || 'General',
              role: mobData.designation || 'Staff',
              designation: mobData.designation || 'Staff Member',
              employeeServiceId: mobData.employeeServiceId || '',
              email: mobData.email || '',
              phone: mobData.phone || '',
              isMobileEnabled: mobData.isMobileEnabled !== false && mobData.status !== 'disabled',
              pin: mobData.pin || undefined,
              pinSetAt: mobData.pinSetAt,
              mobileRole: (isManager ? 'manager' : 'employee') as UserRole,
              mobileUserId: mobId,
              attendanceLinked: Boolean(rawId),
              updatedAt: mobData.updatedAt,
            });
          }
        });

        // Sort: mobile enabled first, then by numeric rawUserId
        unifiedList.sort((a, b) => {
          if (a.isMobileEnabled && !b.isMobileEnabled) return -1;
          if (!a.isMobileEnabled && b.isMobileEnabled) return 1;
          const numA = parseInt(a.rawUserId, 10);
          const numB = parseInt(b.rawUserId, 10);
          if (!isNaN(numA) && !isNaN(numB)) return numA - numB;
          return a.name.localeCompare(b.name);
        });

        onData(unifiedList);
      };

      const unsubEmp = onSnapshot(
        empCol,
        (snap) => {
          empMap.clear();
          snap.forEach((d) => empMap.set(d.id, d.data()));
          mergeAndEmit();
        },
        (err) => console.warn('[Firestore] employees listener notice:', err.message)
      );

      const unsubMob = onSnapshot(
        mobCol,
        (snap) => {
          mobMap.clear();
          snap.forEach((d) => {
            if (d.id.startsWith('_')) return;
            const data = d.data();
            mobMap.set(d.id, { ...data, uid: d.id });
            if (data.rawUserId) mobMap.set(String(data.rawUserId), { ...data, uid: d.id });
            if (data.fingerprint_id) mobMap.set(String(data.fingerprint_id), { ...data, uid: d.id });
            if (data.email) mobMap.set(String(data.email).toLowerCase(), { ...data, uid: d.id });
          });
          mergeAndEmit();
        },
        (err) => console.warn('[Firestore] mobile_app_users listener notice:', err.message)
      );

      return () => {
        unsubEmp();
        unsubMob();
      };
    } catch (e) {
      console.warn('[Firestore] subscribeToMobileAppUsers error:', e);
      onData([]);
      return () => {};
    }
  },

  /**
   * Enable or disable mobile app login access for an employee, optionally setting PIN and role
   */
  setEmployeeMobileAccess: async (
    orgId: string,
    employeeId: string,
    enabled: boolean,
    pin?: string,
    role?: UserRole,
    details?: Partial<EmployeeMobileAccess>
  ): Promise<void> => {
    const cleanOrg = normalizeOrgId(orgId);
    if (!isFirebaseConfigured || !db) return;

    try {
      const cleanId = String(employeeId).trim();
      const mobDocRef = doc(db, 'organizations', cleanOrg, 'mobile_app_users', cleanId);
      const empDocRef = doc(db, 'organizations', cleanOrg, 'employees', cleanId);
      const nowIso = new Date().toISOString();

      const mobPayload: Record<string, any> = {
        uid: cleanId,
        rawUserId: cleanId,
        fingerprintId: cleanId,
        fingerprint_id: cleanId,
        isMobileEnabled: enabled,
        status: enabled ? 'active' : 'disabled',
        updatedAt: nowIso,
      };

      if (pin !== undefined) {
        mobPayload.pin = pin.trim();
        mobPayload.pinSetAt = nowIso;
      }
      if (role) {
        mobPayload.role = role;
      }
      if (details) {
        if (details.name) mobPayload.fullName = details.name;
        if (details.department) mobPayload.department = details.department;
        if (details.designation) mobPayload.designation = details.designation;
        if (details.employeeServiceId) mobPayload.employeeServiceId = details.employeeServiceId;
        if (details.email) mobPayload.email = details.email;
        if (details.phone) mobPayload.phone = details.phone;
      }

      const empPayload: Record<string, any> = {
        isMobileEnabled: enabled,
        updatedAt: nowIso,
      };
      if (pin !== undefined) empPayload.mobilePin = pin.trim();
      if (role) empPayload.mobileRole = role;
      if (details) {
        if (details.name) empPayload.name = details.name;
        if (details.department) empPayload.department = details.department;
        if (details.designation) empPayload.role = details.designation;
        if (details.employeeServiceId) empPayload.employeeServiceId = details.employeeServiceId;
        if (details.email) empPayload.email = details.email;
        if (details.phone) empPayload.phone = details.phone;
      }

      await Promise.all([
        setDoc(mobDocRef, mobPayload, { merge: true }),
        setDoc(empDocRef, empPayload, { merge: true }),
      ]);
    } catch (err: any) {
      console.error('[AuthService] setEmployeeMobileAccess error:', err);
      throw new Error(err.message || 'Failed to update employee mobile access');
    }
  },

  /**
   * Set or update login PIN for an employee
   */
  setEmployeePin: async (
    orgId: string,
    employeeId: string,
    pin: string
  ): Promise<void> => {
    const cleanOrg = normalizeOrgId(orgId);
    if (!isFirebaseConfigured || !db) return;

    try {
      const cleanId = String(employeeId).trim();
      const cleanPin = pin.trim();
      const nowIso = new Date().toISOString();

      const mobDocRef = doc(db, 'organizations', cleanOrg, 'mobile_app_users', cleanId);
      const empDocRef = doc(db, 'organizations', cleanOrg, 'employees', cleanId);

      const mobPayload: Record<string, any> = {
        uid: cleanId,
        rawUserId: cleanId,
        fingerprintId: cleanId,
        fingerprint_id: cleanId,
        pin: cleanPin,
        pinSetAt: nowIso,
        isMobileEnabled: true,
        status: 'active',
        updatedAt: nowIso,
      };

      try {
        const empSnap = await getDoc(empDocRef);
        if (empSnap.exists()) {
          const empData = empSnap.data();
          if (empData.name) mobPayload.fullName = empData.name;
          if (empData.department) mobPayload.department = empData.department;
          if (empData.role) mobPayload.designation = empData.role;
          if (empData.employeeServiceId) mobPayload.employeeServiceId = empData.employeeServiceId;
          if (empData.email && empData.email !== '-') mobPayload.email = empData.email;
          if (empData.phone) mobPayload.phone = empData.phone;
          const roleStr = String(empData.mobileRole || empData.role || '').toLowerCase();
          if (
            /\b(admin|administrator|super[\s_-]?admin)\b/i.test(roleStr) ||
            /\b(manager|head)\b/i.test(roleStr)
          ) {
            mobPayload.role = 'manager';
          } else {
            mobPayload.role = 'employee';
          }
        }
      } catch {
        // Proceed with base identity & PIN fields
      }

      await Promise.all([
        setDoc(mobDocRef, mobPayload, { merge: true }),
        setDoc(
          empDocRef,
          {
            mobilePin: cleanPin,
            pinSetAt: nowIso,
            isMobileEnabled: true,
            updatedAt: nowIso,
          },
          { merge: true }
        ),
      ]);
    } catch (err: any) {
      console.error('[AuthService] setEmployeePin error:', err);
      throw new Error(err.message || 'Failed to set employee PIN');
    }
  },

  /**
   * Update employee mobile management details (role, department, designation, etc.)
   */
  updateEmployeeMobileDetails: async (
    orgId: string,
    employeeId: string,
    updates: Partial<EmployeeMobileAccess>
  ): Promise<void> => {
    const cleanOrg = normalizeOrgId(orgId);
    if (!isFirebaseConfigured || !db) return;

    try {
      const cleanId = String(employeeId).trim();
      const nowIso = new Date().toISOString();

      const mobDocRef = doc(db, 'organizations', cleanOrg, 'mobile_app_users', cleanId);
      const empDocRef = doc(db, 'organizations', cleanOrg, 'employees', cleanId);

      const mobUpdates: Record<string, any> = { updatedAt: nowIso };
      const empUpdates: Record<string, any> = { updatedAt: nowIso };

      if (updates.name !== undefined) {
        mobUpdates.fullName = updates.name;
        empUpdates.name = updates.name;
      }
      if (updates.department !== undefined) {
        mobUpdates.department = updates.department;
        empUpdates.department = updates.department;
      }
      if (updates.designation !== undefined) {
        mobUpdates.designation = updates.designation;
        empUpdates.role = updates.designation;
      }
      if (updates.employeeServiceId !== undefined) {
        mobUpdates.employeeServiceId = updates.employeeServiceId;
        empUpdates.employeeServiceId = updates.employeeServiceId;
      }
      if (updates.email !== undefined) {
        mobUpdates.email = updates.email;
        empUpdates.email = updates.email;
      }
      if (updates.phone !== undefined) {
        mobUpdates.phone = updates.phone;
        empUpdates.phone = updates.phone;
      }
      if (updates.mobileRole !== undefined) {
        mobUpdates.role = updates.mobileRole;
        empUpdates.mobileRole = updates.mobileRole;
      }
      if (updates.isMobileEnabled !== undefined) {
        mobUpdates.isMobileEnabled = updates.isMobileEnabled;
        mobUpdates.status = updates.isMobileEnabled ? 'active' : 'disabled';
        empUpdates.isMobileEnabled = updates.isMobileEnabled;
      }
      if (updates.pin !== undefined) {
        mobUpdates.pin = updates.pin.trim();
        mobUpdates.pinSetAt = nowIso;
        empUpdates.mobilePin = updates.pin.trim();
      }

      await Promise.all([
        setDoc(mobDocRef, mobUpdates, { merge: true }),
        setDoc(empDocRef, empUpdates, { merge: true }),
      ]);
    } catch (err: any) {
      console.error('[AuthService] updateEmployeeMobileDetails error:', err);
      throw new Error(err.message || 'Failed to update employee details');
    }
  },

  /**
   * Legacy alias: Update a mobile app user's profile/role under organization (Admin feature)
   */
  updateMobileAppUser: async (
    orgId: string,
    uid: string,
    updates: Partial<UserProfile>
  ): Promise<void> => {
    return authService.updateEmployeeMobileDetails(orgId, uid, {
      name: updates.fullName,
      department: updates.department,
      designation: updates.designation,
      mobileRole: updates.role,
      email: updates.email,
      phone: updates.phone,
    });
  },

  /**
   * Delete / Revoke mobile app user under organization (Admin feature)
   */
  deleteMobileAppUser: async (
    orgId: string,
    uid: string
  ): Promise<void> => {
    return authService.setEmployeeMobileAccess(orgId, uid, false);
  },
};
