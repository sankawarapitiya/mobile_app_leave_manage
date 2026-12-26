import {
  collection,
  doc,
  query,
  where,
  limit,
  onSnapshot,
  runTransaction,
  getDocs,
  getDoc,
  setDoc,
  deleteDoc,
  Unsubscribe,
} from 'firebase/firestore';
import { db, isFirebaseConfigured } from './config';
import { DEFAULT_ORG_ID, normalizeOrgId } from './authService';
import {
  assertClientIsLatestVersion,
  isClientOutdatedForDatabase,
} from '../updateService';
import { parseApproverIds, parseApproverNames } from '../../utils/userUtils';
import {
  LeaveRequest,
  LeaveRequestStatus,
  UserLeaveBalances,
  EmployeeLeaveBalanceItem,
  CloudLeaveCategory,
  CompanyHoliday,
  DepartmentInfo,
} from '../../types';
import {
  MOCK_LEAVE_BALANCES,
  MOCK_LEAVE_REQUESTS,
  MOCK_COMPANY_HOLIDAYS,
  MOCK_USERS,
} from '../mock/mockData';
import { checkDateOverlap } from '../../utils/dateUtils';

// In-Memory fallback store for seamless interactive demo / offline mode
let localRequests: LeaveRequest[] = [...MOCK_LEAVE_REQUESTS];
let localBalances: Record<string, UserLeaveBalances> = JSON.parse(
  JSON.stringify(MOCK_LEAVE_BALANCES)
);
let localHolidays: CompanyHoliday[] = [...MOCK_COMPANY_HOLIDAYS];

const listeners: Set<() => void> = new Set();
const notifyListeners = () => {
  listeners.forEach((listener) => listener());
};

const matchesOrgPartition = (data: Record<string, any> | undefined, targetOrg: string): boolean => {
  const docOrg = String(data?.organizationId || data?.orgId || data?.org_id || '')
    .trim()
    .toUpperCase();
  if (docOrg) {
    return docOrg === targetOrg;
  }
  return targetOrg === normalizeOrgId(DEFAULT_ORG_ID);
};

const getStatusStageRank = (status?: string): number => {
  const st = String(status || '').toLowerCase();
  if (st === 'approved' || st === 'rejected' || st === 'cancelled') return 2;
  if (st === 'awaiting_confirmation') return 1;
  return 0; // pending
};

const mergeLeaveRequests = (rootList: LeaveRequest[], orgList: LeaveRequest[]): LeaveRequest[] => {
  const map = new Map<string, LeaveRequest>();
  [...rootList, ...orgList].forEach((req) => {
    const numId =
      req.requestId ||
      req.numericId ||
      (typeof req.id === 'string' && req.id.startsWith('req_') ? req.id.replace('req_', '') : req.id);
    const key = String(numId || `${req.userId}_${req.startDate}_${req.leaveTypeId}`);
    const existing = map.get(key);
    if (!existing) {
      map.set(key, req);
      return;
    }

    const existingRank = getStatusStageRank(existing.status);
    const incomingRank = getStatusStageRank(req.status);

    if (incomingRank > existingRank) {
      map.set(key, req);
    } else if (incomingRank < existingRank) {
      // Keep higher completed stage rank so stale root docs never resurrect completed requests
    } else {
      const existingTime = new Date(existing.updatedAt || existing.createdAt || 0).getTime();
      const incomingTime = new Date(req.updatedAt || req.createdAt || 0).getTime();
      if (incomingTime >= existingTime) {
        map.set(key, req);
      }
    }
  });
  return Array.from(map.values());
};

const subscribePartitionLeaveRequests = (
  firestore: NonNullable<typeof db>,
  targetOrg: string,
  matchesFilter: (data: Record<string, any>, docId: string) => boolean,
  onMerged: (merged: LeaveRequest[]) => void,
  label: string
): Unsubscribe => {
  let rootList: LeaveRequest[] = [];
  let orgList: LeaveRequest[] = [];

  const emitMerged = () => {
    onMerged(mergeLeaveRequests(rootList, orgList));
  };

  let unsubRoot: Unsubscribe = () => {};
  try {
    unsubRoot = onSnapshot(
      collection(firestore, 'leave_requests'),
      (snapshot) => {
        rootList = [];
        snapshot.forEach((docSnap) => {
          const data = docSnap.data() as Record<string, any>;
          if (matchesOrgPartition(data, targetOrg) && matchesFilter(data, docSnap.id)) {
            rootList.push(normalizeLeaveRequest(data, docSnap.id));
          }
        });
        emitMerged();
      },
      (error) => {
        console.warn(`[Firestore] ${label} root error:`, error.message);
      }
    );
  } catch (e) {
    console.warn(`[Firestore] ${label} root failed to attach:`, e);
  }

  let unsubOrg: Unsubscribe = () => {};
  try {
    unsubOrg = onSnapshot(
      collection(firestore, 'organizations', targetOrg, 'leave_requests'),
      (snapshot) => {
        orgList = [];
        snapshot.forEach((docSnap) => {
          const data = docSnap.data() as Record<string, any>;
          if (matchesFilter(data, docSnap.id)) {
            orgList.push(normalizeLeaveRequest({ ...data, organizationId: targetOrg }, docSnap.id));
          }
        });
        emitMerged();
      },
      (error) => {
        console.warn(`[Firestore] ${label} org error:`, error.message);
      }
    );
  } catch (e) {
    console.warn(`[Firestore] ${label} org failed to attach:`, e);
  }

  return () => {
    unsubRoot();
    unsubOrg();
  };
};

/**
 * Recursively removes all `undefined` fields from an object so Firestore accepts it without error
 */
export function cleanFirestorePayload<T extends Record<string, any>>(obj: T): T {
  if (!obj || typeof obj !== 'object' || obj instanceof Date) {
    return obj;
  }
  if (Array.isArray(obj)) {
    return obj.map((item) => cleanFirestorePayload(item)) as unknown as T;
  }
  const cleaned: Record<string, any> = {};
  for (const [key, val] of Object.entries(obj)) {
    if (val !== undefined) {
      if (val !== null && typeof val === 'object' && !(val instanceof Date)) {
        cleaned[key] = cleanFirestorePayload(val);
      } else {
        cleaned[key] = val;
      }
    }
  }
  return cleaned as T;
}

/**
 * Normalizes cloud leave balance document from organizations/{orgId}/leave_balances or leave_balances
 */
export function normalizeCloudLeaveBalances(data: any, fallbackUserId: string): UserLeaveBalances {
  const year = data.year || new Date().getFullYear();
  const balancesArray: EmployeeLeaveBalanceItem[] = Array.isArray(data.balances)
    ? data.balances.map((b: any) => ({
        leaveTypeId: b.leaveTypeId ?? b.id ?? b.leave_type_id ?? '',
        leaveTypeName: b.leaveTypeName || b.name || b.leave_type_name || 'Leave',
        code: (b.code || b.leave_type_code || '').toUpperCase(),
        allocatedDays: Number(b.allocatedDays ?? b.allocated_days ?? b.daysAllowed ?? 0),
        carriedForwardDays: Number(b.carriedForwardDays ?? b.carried_forward_days ?? 0),
        usedDays: Number(b.usedDays ?? b.used_days ?? 0),
        remainingDays: Number(b.remainingDays ?? b.remaining_days ?? 0),
        notes: b.notes || '',
        color: b.color || b.leave_type_color || '#2563eb',
        isPaid: Boolean(b.isPaid ?? b.is_paid ?? true),
        pendingDays: Number(b.pendingDays ?? 0),
        workCoverMode: (['none', 'optional', 'mandatory'].includes(
          String(b.workCoverMode || b.work_cover_mode || '').toLowerCase()
        )
          ? String(b.workCoverMode || b.work_cover_mode).toLowerCase()
          : undefined) as 'none' | 'optional' | 'mandatory' | undefined,
      }))
    : [];

  // Match items for standard categories
  const casualItem = balancesArray.find(
    (b) => b.code === 'CAS' || b.leaveTypeName.toLowerCase().includes('casual')
  );
  const sickItem = balancesArray.find(
    (b) =>
      b.code === 'MED' ||
      b.code === 'SICK' ||
      b.leaveTypeName.toLowerCase().includes('sick') ||
      b.leaveTypeName.toLowerCase().includes('medical')
  );
  const annualItem = balancesArray.find(
    (b) =>
      b.code === 'VAC' ||
      b.code === 'ANNUAL' ||
      b.leaveTypeName.toLowerCase().includes('annual') ||
      b.leaveTypeName.toLowerCase().includes('vacation')
  );
  const unpaidItem = balancesArray.find(
    (b) => b.code === 'UNPAID' || b.leaveTypeName.toLowerCase().includes('unpaid')
  );

  const casualTotal = casualItem
    ? casualItem.allocatedDays + (casualItem.carriedForwardDays || 0)
    : data.casual?.total ?? 21;
  const casualUsed = casualItem ? casualItem.usedDays : data.casual?.used ?? 0;
  const casualPending = casualItem ? (casualItem.pendingDays || 0) : data.casual?.pending ?? 0;

  const sickTotal = sickItem
    ? sickItem.allocatedDays + (sickItem.carriedForwardDays || 0)
    : data.sick?.total ?? 24;
  const sickUsed = sickItem ? sickItem.usedDays : data.sick?.used ?? 0;
  const sickPending = sickItem ? (sickItem.pendingDays || 0) : data.sick?.pending ?? 0;

  const annualTotal = annualItem
    ? annualItem.allocatedDays + (annualItem.carriedForwardDays || 0)
    : balancesArray.length > 0
    ? 0
    : data.annual?.total ?? 0;
  const annualUsed = annualItem ? annualItem.usedDays : data.annual?.used ?? 0;
  const annualPending = annualItem ? (annualItem.pendingDays || 0) : data.annual?.pending ?? 0;

  const unpaidUsed = unpaidItem ? unpaidItem.usedDays : data.unpaid?.used ?? 0;

  // Ensure core statutory leave types (Casual and Medical/Sick) are always present in balancesArray
  if (balancesArray.length > 0) {
    if (!casualItem && casualTotal > 0) {
      const casualRemaining = Math.max(0, casualTotal - casualUsed);
      balancesArray.unshift({
        leaveTypeId: 1,
        leaveTypeName: 'Casual Leave',
        code: 'CAS',
        allocatedDays: casualTotal,
        carriedForwardDays: 0,
        usedDays: casualUsed,
        remainingDays: casualRemaining,
        notes: 'Standard Casual Quota',
        color: '#10b981',
        isPaid: true,
        pendingDays: casualPending,
      });
    }

    if (!sickItem && sickTotal > 0) {
      const sickRemaining = Math.max(0, sickTotal - sickUsed);
      const casIdx = balancesArray.findIndex(
        (b) => b.code === 'CAS' || b.leaveTypeName.toLowerCase().includes('casual')
      );
      const newSick: EmployeeLeaveBalanceItem = {
        leaveTypeId: 3,
        leaveTypeName: 'Medical / Sick Leave',
        code: 'MED',
        allocatedDays: sickTotal,
        carriedForwardDays: 0,
        usedDays: sickUsed,
        remainingDays: sickRemaining,
        notes: 'Medical & Sick Quota',
        color: '#ef4444',
        isPaid: true,
        pendingDays: sickPending,
      };
      if (casIdx >= 0) {
        balancesArray.splice(casIdx + 1, 0, newSick);
      } else {
        balancesArray.push(newSick);
      }
    }
  }

  return {
    userId: data.userId || fallbackUserId,
    rawUserId: data.rawUserId || data.userId || fallbackUserId,
    name: data.name,
    department: data.department,
    organizationId: data.organizationId,
    year,
    leaveCategoryId: data.leaveCategoryId,
    leaveCategoryName: data.leaveCategoryName,
    leaveCategoryColor: data.leaveCategoryColor,
    balances: balancesArray.length > 0 ? balancesArray : undefined,
    annual: {
      total: annualTotal,
      used: annualUsed,
      pending: annualPending,
    },
    sick: {
      total: sickTotal,
      used: sickUsed,
      pending: sickPending,
    },
    casual: {
      total: casualTotal,
      used: casualUsed,
      pending: casualPending,
    },
    unpaid: {
      used: unpaidUsed,
    },
    updatedAt: data.updatedAt
      ? typeof data.updatedAt === 'object' && data.updatedAt.toDate
        ? data.updatedAt.toDate().toISOString()
        : String(data.updatedAt)
      : new Date().toISOString(),
  };
}

/**
 * Normalizes cloud leave request document to guarantee all required fields exist
 */
export function normalizeLeaveRequest(data: any, fallbackId?: string): LeaveRequest {
  if (!data) {
    return {
      id: fallbackId || String(Date.now()),
      userId: '',
      userName: 'Employee',
      department: 'General',
      leaveType: 'casual',
      leaveTypeName: 'Casual Leave',
      startDate: new Date().toISOString().slice(0, 10),
      endDate: new Date().toISOString().slice(0, 10),
      totalDays: 1,
      isHalfDay: false,
      status: 'pending',
      reason: '',
      appliedOn: new Date().toISOString(),
      createdAt: new Date().toISOString(),
    };
  }

  const rawId = String(
    data.rawUserId ||
    data.fingerprintId ||
    data.fingerprint_id ||
    data.user_id ||
    data.userId ||
    ''
  ).replace(/^emp_/, '').trim();

  const rawStatus = String(data.status || data.status_upper || 'pending').toLowerCase();
  const validStatus: LeaveRequestStatus = (
    ['approved', 'awaiting_confirmation', 'rejected', 'cancelled', 'pending'].includes(rawStatus)
      ? rawStatus
      : 'pending'
  ) as LeaveRequestStatus;

  const rawTypeName = String(data.leaveTypeName || data.leave_type_name || data.leaveType || data.leave_type || '').trim();
  const rawTypeCode = String(data.leaveTypeCode || data.leave_type_code || data.code || '').trim().toUpperCase();

  let resolvedLeaveType = 'casual';
  if (rawTypeName) {
    const lower = rawTypeName.toLowerCase();
    if (lower.includes('annual')) resolvedLeaveType = 'annual';
    else if (lower.includes('sick') || lower.includes('med')) resolvedLeaveType = 'sick';
    else if (lower.includes('cas')) resolvedLeaveType = 'casual';
    else if (lower.includes('unpaid') || lower.includes('nopay')) resolvedLeaveType = 'unpaid';
    else resolvedLeaveType = rawTypeName.toLowerCase().replace(/\s+/g, '_');
  } else if (rawTypeCode) {
    if (rawTypeCode === 'ANN' || rawTypeCode === 'AL') resolvedLeaveType = 'annual';
    else if (rawTypeCode === 'MED' || rawTypeCode === 'SL') resolvedLeaveType = 'sick';
    else if (rawTypeCode === 'CAS' || rawTypeCode === 'CL') resolvedLeaveType = 'casual';
    else if (rawTypeCode === 'NOPAY' || rawTypeCode === 'UL') resolvedLeaveType = 'unpaid';
    else resolvedLeaveType = rawTypeCode.toLowerCase();
  }

  const startDate = String(data.startDate || data.start_date || new Date().toISOString().slice(0, 10));
  const endDate = String(data.endDate || data.end_date || startDate);
  const totalDays = Number(data.totalDays ?? data.daysRequested ?? data.days_requested ?? data.days ?? 1) || 1;
  const numIdMatch = String(data.numericId || data.requestId || fallbackId || data.id || '').match(/\d+/);
  const numericId = numIdMatch ? parseInt(numIdMatch[0], 10) : undefined;
  const rawDocId = String(fallbackId || data.cloudDocId || data.id || '').trim();
  const finalId = rawDocId
    ? /^\d+$/.test(rawDocId)
      ? `req_${rawDocId}`
      : rawDocId
    : numericId
    ? `req_${numericId}`
    : `req_${Date.now()}`;

  const displayName = data.employeeName || data.userName || (rawId ? `Employee #${rawId}` : 'Employee');
  const displayTypeName = rawTypeName || (resolvedLeaveType ? resolvedLeaveType.charAt(0).toUpperCase() + resolvedLeaveType.slice(1) + ' Leave' : 'Leave');

  const rawDayType = String(data.dayType || data.day_type || '').trim().toUpperCase();
  const resolvedIsHalfDay =
    Boolean(data.isHalfDay ?? data.is_half_day ?? false) ||
    rawDayType === 'FIRST_HALF' ||
    rawDayType === 'SECOND_HALF' ||
    rawDayType === 'HALF_DAY';
  const resolvedHalfDayPeriod =
    data.halfDayPeriod ||
    data.half_day_period ||
    (rawDayType === 'SECOND_HALF' ? 'second_half' : rawDayType === 'FIRST_HALF' ? 'first_half' : undefined);

  return {
    ...data,
    id: finalId,
    cloudDocId: finalId,
    numericId,
    requestId: numericId,
    userId: String(data.userId || data.user_id || (rawId ? `emp_${rawId}` : 'emp_user')),
    user_id: rawId || String(data.user_id || data.userId || ''),
    rawUserId: rawId,
    fingerprintId: rawId,
    authUid: data.authUid || (data.userId && String(data.userId).startsWith('emp_') ? data.userId : undefined),
    organizationId: data.organizationId || data.orgId || data.org_id || DEFAULT_ORG_ID,
    org_id: data.org_id || data.orgId || data.organizationId || DEFAULT_ORG_ID,
    userName: displayName,
    employeeName: displayName,
    department: data.department || data.employee_department || 'General',
    leaveType: resolvedLeaveType,
    leaveTypeName: displayTypeName,
    leaveTypeCode: rawTypeCode,
    startDate,
    start_date: startDate,
    endDate,
    end_date: endDate,
    totalDays,
    daysRequested: totalDays,
    days_requested: totalDays,
    isHalfDay: resolvedIsHalfDay,
    halfDayPeriod: resolvedHalfDayPeriod,
    status: validStatus,
    status_upper: validStatus.toUpperCase(),
    stage1Bypassed: Boolean(data.stage1Bypassed || data.stage1_bypassed),
    stage1_bypassed: Boolean(data.stage1Bypassed || data.stage1_bypassed),
    reason: data.reason || '',
    workCoverUserId: data.workCoverUserId || data.work_cover_user_id || undefined,
    work_cover_user_id: data.work_cover_user_id || data.workCoverUserId || undefined,
    workCoverUserName: data.workCoverUserName || data.work_cover_user_name || undefined,
    work_cover_user_name: data.work_cover_user_name || data.workCoverUserName || undefined,
    appliedOn: data.appliedOn || data.createdAt || data.created_at || new Date().toISOString(),
    createdAt: data.createdAt || data.created_at || data.appliedOn || new Date().toISOString(),
    updatedAt: data.updatedAt || data.updated_at || new Date().toISOString(),
  };
}

export const leaveService = {
  /**
   * Conflict Detection Helper:
   * Checks if any other approved/pending request in the same department overlaps.
   */
  checkTeamConflict: (
    newReq: { department: string; startDate: string; endDate: string; userId: string; id?: string },
    allRequests: LeaveRequest[]
  ): { hasConflict: boolean; conflictingUsers: string[] } => {
    const conflictingUsers: string[] = [];
    allRequests.forEach((req) => {
      if (
        req.id !== newReq.id &&
        req.userId !== newReq.userId &&
        req.department.toLowerCase() === newReq.department.toLowerCase() &&
        (req.status === 'approved' || req.status === 'pending')
      ) {
        if (checkDateOverlap(newReq.startDate, newReq.endDate, req.startDate, req.endDate)) {
          if (!conflictingUsers.includes(req.userName)) {
            conflictingUsers.push(req.userName);
          }
        }
      }
    });

    return {
      hasConflict: conflictingUsers.length > 0,
      conflictingUsers,
    };
  },

  /**
   * Subscribe to employee's own leave requests
   */
  subscribeToUserRequests: (
    userId: string,
    onData: (requests: LeaveRequest[]) => void,
    orgId?: string,
    rawUserId?: string
  ): Unsubscribe => {
    if (isClientOutdatedForDatabase()) return () => {};
    const rawId = String(rawUserId || userId || '').replace(/^emp_/, '').trim();
    const cleanAuthUid = String(userId || '').trim();
    const targetOrg = normalizeOrgId(orgId);

    if (!isFirebaseConfigured || !db) {
      const emit = () => {
        const userReqs = localRequests
          .filter((r) => r.userId === cleanAuthUid || r.userId === rawId || r.rawUserId === rawId)
          .sort((a, b) => new Date(b.createdAt || b.startDate || '').getTime() - new Date(a.createdAt || a.startDate || '').getTime());
        onData(userReqs);
      };
      emit();
      listeners.add(emit);
      return () => listeners.delete(emit);
    }

    const matchesUser = (data: Record<string, any>) => {
      const docUserId = String(data.userId || '').replace(/^emp_/, '').trim();
      const docRawId = String(data.rawUserId || data.fingerprintId || data.fingerprint_id || data.user_id || '').trim();
      const docAuthUid = String(data.authUid || data.userId || '').trim();
      return Boolean(
        (rawId && (docRawId === rawId || docUserId === rawId)) ||
        (cleanAuthUid && (docAuthUid === cleanAuthUid || docUserId === cleanAuthUid))
      );
    };

    return subscribePartitionLeaveRequests(
      db,
      targetOrg,
      (data) => matchesUser(data),
      (merged) => {
        const sorted = [...merged].sort(
          (a, b) =>
            new Date(b.createdAt || b.startDate || '').getTime() -
            new Date(a.createdAt || a.startDate || '').getTime()
        );
        onData(sorted);
      },
      'subscribeToUserRequests'
    );
  },

  /**
   * Subscribe to employee's real-time leave balance and leave types from Cloud Firestore
   */
  subscribeToUserBalances: (
    userId: string,
    onData: (balances: UserLeaveBalances) => void,
    orgId?: string,
    fingerprintId?: string
  ): Unsubscribe => {
    if (isClientOutdatedForDatabase()) return () => {};
    const primaryId = String(fingerprintId || '').trim();
    const fallbackId = String(userId || '').trim().replace(/^emp_/, '');
    const targetId = primaryId || fallbackId;
    const targetOrg = (orgId || DEFAULT_ORG_ID).trim().toUpperCase();

    const candidateIds = Array.from(
      new Set(
        [
          primaryId,
          fallbackId,
          String(userId || '').trim(),
          String(userId || '').replace(/^usr_/, '').replace(/^emp_/, '').trim(),
        ].filter(Boolean)
      )
    );

    const defaultBalance: UserLeaveBalances = {
      userId: targetId,
      rawUserId: targetId,
      year: new Date().getFullYear(),
      annual: { total: 0, used: 0, pending: 0 },
      sick: { total: 24, used: 0, pending: 0 },
      casual: { total: 21, used: 0, pending: 0 },
      unpaid: { used: 0 },
      updatedAt: new Date().toISOString(),
      balances: [
        {
          leaveTypeId: 1,
          leaveTypeName: 'Casual Leave',
          code: 'CAS',
          allocatedDays: 21,
          carriedForwardDays: 0,
          usedDays: 0,
          remainingDays: 21,
          pendingDays: 0,
          notes: 'Standard Quota',
          color: '#10b981',
          isPaid: true,
        },
        {
          leaveTypeId: 3,
          leaveTypeName: 'Medical / Sick Leave',
          code: 'MED',
          allocatedDays: 24,
          carriedForwardDays: 0,
          usedDays: 0,
          remainingDays: 24,
          pendingDays: 0,
          notes: 'Standard Quota',
          color: '#ef4444',
          isPaid: true,
        },
        {
          leaveTypeId: 18,
          leaveTypeName: 'Duty Leave',
          code: 'DL',
          allocatedDays: 0,
          carriedForwardDays: 0,
          usedDays: 0,
          remainingDays: 0,
          pendingDays: 0,
          notes: 'Official Duty • Quota-Free',
          color: '#6366f1',
          isPaid: true,
        },
        {
          leaveTypeId: 20,
          leaveTypeName: 'Comp-Off',
          code: 'CO',
          allocatedDays: 0,
          carriedForwardDays: 0,
          usedDays: 0,
          remainingDays: 0,
          pendingDays: 0,
          notes: 'Compensatory • Quota-Free',
          color: '#0284c7',
          isPaid: true,
        },
      ],
    };

    const firestore = db;
    if (!isFirebaseConfigured || !firestore) {
      const emit = () => {
        const bal = localBalances[targetId] || localBalances[userId] || defaultBalance;
        onData(bal);
      };
      emit();
      listeners.add(emit);
      return () => listeners.delete(emit);
    }

    try {
      if (candidateIds.length === 0) {
        onData(defaultBalance);
        return () => {};
      }

      let hasEmittedData = false;
      let hasOrgData = false;
      let lastEmittedUpdatedAt = 0;

      const parseUpdatedMs = (val: any): number => {
        if (!val) return 0;
        if (typeof val === 'number' && Number.isFinite(val)) return val;
        if (typeof val?.toMillis === 'function') return val.toMillis();
        if (typeof val?.seconds === 'number') return val.seconds * 1000;
        const parsed = new Date(val).getTime();
        return Number.isFinite(parsed) ? parsed : 0;
      };

      const handleBalanceSnap = (snapshot: any, fromOrgPartition: boolean) => {
        if (!snapshot.exists()) return;
        const data = snapshot.data();
        if (!fromOrgPartition && !matchesOrgPartition(data, targetOrg)) {
          return;
        }
        if (!fromOrgPartition && hasOrgData) {
          return;
        }
        const updatedTime = parseUpdatedMs(data.updatedAt);
        // Always accept live updates from the authoritative org partition (avoids clock-skew or NaN drops)
        if (
          fromOrgPartition ||
          !hasEmittedData ||
          updatedTime === 0 ||
          updatedTime >= lastEmittedUpdatedAt
        ) {
          if (updatedTime > 0) lastEmittedUpdatedAt = updatedTime;
          hasEmittedData = true;
          if (fromOrgPartition) hasOrgData = true;
          const normalized = normalizeCloudLeaveBalances(data, targetId);
          onData(normalized);
        }
      };

      const unsubList: Unsubscribe[] = [];
      const listenedDocIds = new Set<string>();

      candidateIds.forEach((id) => {
        if (!id || listenedDocIds.has(id)) return;
        listenedDocIds.add(id);

        const orgDocRef = doc(firestore, 'organizations', targetOrg, 'leave_balances', id);
        const uOrg = onSnapshot(
          orgDocRef,
          (snap) => handleBalanceSnap(snap, true),
          (err) => console.warn(`[Firestore] org leave_balance listener notice (${id}):`, err.message)
        );
        unsubList.push(uOrg);

        const rootDocRef = doc(firestore, 'leave_balances', id);
        const uRoot = onSnapshot(
          rootDocRef,
          (snap) => handleBalanceSnap(snap, false),
          (err) => console.warn(`[Firestore] root leave_balance listener notice (${id}):`, err.message)
        );
        unsubList.push(uRoot);
      });

      // Targeted query fallback if direct doc listeners don't find document within 500ms
      const fallbackTimer = setTimeout(async () => {
        if (hasEmittedData) return;
        try {
          const colRef = collection(firestore, 'organizations', targetOrg, 'leave_balances');
          let foundDoc: any = null;

          for (const cand of candidateIds) {
            const q = query(colRef, where('rawUserId', '==', cand), limit(1));
            const snap = await getDocs(q);
            if (!snap.empty) {
              foundDoc = snap.docs[0];
              break;
            }
          }

          if (!foundDoc) {
            for (const cand of candidateIds) {
              const q = query(colRef, where('userId', '==', cand), limit(1));
              const snap = await getDocs(q);
              if (!snap.empty) {
                foundDoc = snap.docs[0];
                break;
              }
            }
          }

          if (foundDoc && !hasEmittedData) {
            hasEmittedData = true;
            onData(normalizeCloudLeaveBalances(foundDoc.data(), targetId));
          } else if (!hasEmittedData) {
            hasEmittedData = true;
            onData(defaultBalance);
          }
        } catch {
          if (!hasEmittedData) {
            hasEmittedData = true;
            onData(defaultBalance);
          }
        }
      }, 500);

      return () => {
        clearTimeout(fallbackTimer);
        unsubList.forEach((u) => u());
      };
    } catch (err) {
      console.warn('[Firestore] subscribeToUserBalances failed:', err);
      onData(localBalances[targetId] || defaultBalance);
      return () => {};
    }
  },

  /**
   * Subscribe to organization leave categories and configured leave types from Cloud Firestore
   */
  subscribeToLeaveCategories: (
    orgId: string,
    onData: (categories: CloudLeaveCategory[]) => void
  ): Unsubscribe => {
    const targetOrg = (orgId || DEFAULT_ORG_ID).trim().toUpperCase();
    const firestore = db;
    if (!isFirebaseConfigured || !firestore) {
      onData([]);
      return () => {};
    }

    try {
      const colRef = collection(firestore, 'organizations', targetOrg, 'leave_categories');
      return onSnapshot(
        colRef,
        (snapshot) => {
          const list: CloudLeaveCategory[] = [];
          snapshot.forEach((docSnap) => {
            const data = docSnap.data();
            list.push({
              id: data.id ?? docSnap.id,
              name: data.name || '',
              description: data.description || '',
              color: data.color || '#2563eb',
              isDefault: Boolean(data.isDefault),
              organizationId: targetOrg,
              leaveTypes: Array.isArray(data.leaveTypes)
                ? data.leaveTypes.map((t: any) => ({
                    id: t.id ?? '',
                    name: t.name || '',
                    code: (t.code || '').toUpperCase(),
                    daysAllowed: Number(t.daysAllowed ?? t.days_allowed ?? 0),
                    carryForwardDays: Number(t.carryForwardDays ?? t.carry_forward_days ?? 0),
                    isPaid: Boolean(t.isPaid ?? t.is_paid ?? true),
                    color: t.color || '#2563eb',
                    description: t.description || '',
                  }))
                : [],
              syncedAt: data.syncedAt,
            });
          });
          onData(list);
        },
        (err) => {
          console.warn('[Firestore] subscribeToLeaveCategories notice:', err.message);
          onData([]);
        }
      );
    } catch {
      onData([]);
      return () => {};
    }
  },

  /**
   * Subscribe to Manager Approval Queue (pending requests for team or all)
   */
  subscribeToManagerQueue: (
    managerId: string,
    onData: (requests: LeaveRequest[]) => void,
    orgId?: string
  ): Unsubscribe => {
    const targetOrg = normalizeOrgId(orgId);

    if (!isFirebaseConfigured || !db) {
      const emit = () => {
        const queue = localRequests
          .filter((r) => {
            const st = String(r.status || r.status_upper || '').toLowerCase();
            return st === 'pending' || st === 'awaiting_confirmation';
          })
          .map((r) => {
            const conflict = leaveService.checkTeamConflict(r, localRequests);
            return {
              ...r,
              hasConflict: conflict.hasConflict,
              conflictingUsers: conflict.conflictingUsers,
            };
          })
          .sort((a, b) => new Date(a.startDate || '').getTime() - new Date(b.startDate || '').getTime());
        onData(queue);
      };
      emit();
      listeners.add(emit);
      return () => listeners.delete(emit);
    }

    return subscribePartitionLeaveRequests(
      db,
      targetOrg,
      () => true,
      (merged) => {
        const queue = merged
          .filter((r) => {
            const st = String(r.status || '').toLowerCase();
            return st === 'pending' || st === 'awaiting_confirmation';
          })
          .map((r) => {
            const conflict = leaveService.checkTeamConflict(r, merged);
            return {
              ...r,
              hasConflict: conflict.hasConflict,
              conflictingUsers: conflict.conflictingUsers,
            };
          })
          .sort((a, b) => new Date(a.startDate || '').getTime() - new Date(b.startDate || '').getTime());
        onData(queue);
      },
      'subscribeToManagerQueue'
    );
  },

  /**
   * Subscribe to Company Holidays directly from organizations/{orgId}/holidays in Firestore
   */
  subscribeToCompanyHolidays: (
    onData: (holidays: CompanyHoliday[]) => void,
    orgId?: string
  ): Unsubscribe => {
    const cleanOrg = normalizeOrgId(orgId);
    if (!isFirebaseConfigured || !db) {
      onData(localHolidays);
      return () => {};
    }

    try {
      const orgHolidaysCol = collection(db, 'organizations', cleanOrg, 'holidays');
      return onSnapshot(
        orgHolidaysCol,
        (snapshot) => {
          const list: CompanyHoliday[] = [];
          snapshot.forEach((docSnap) => {
            const data = docSnap.data();
            list.push({
              id: docSnap.id,
              title: data.name || data.title || 'Holiday',
              date: data.holidayDate || data.date || '',
              description: data.holidayType || data.description || 'Public Holiday',
              isOptional: Boolean(data.mercantileHoliday && !data.publicHoliday),
            });
          });

          // Sort chronologically ascending
          list.sort((a, b) => (a.date || '').localeCompare(b.date || ''));

          if (list.length > 0) {
            onData(list);
          } else {
            // Fallback to localHolidays if organization has no holidays
            onData(localHolidays);
          }
        },
        (err) => {
          console.warn('[Firestore] subscribeToCompanyHolidays error, fallback to local:', err.message);
          onData(localHolidays);
        }
      );
    } catch {
      onData(localHolidays);
      return () => {};
    }
  },

  /**
   * Get Company Holidays as Promise from organizations/{orgId}/holidays
   */
  getCompanyHolidays: async (orgId?: string): Promise<CompanyHoliday[]> => {
    const cleanOrg = normalizeOrgId(orgId);
    if (!isFirebaseConfigured || !db) return localHolidays;

    try {
      const snap = await getDocs(collection(db, 'organizations', cleanOrg, 'holidays'));
      const list: CompanyHoliday[] = [];
      snap.forEach((d) => {
        const data = d.data();
        list.push({
          id: d.id,
          title: data.name || data.title || 'Holiday',
          date: data.holidayDate || data.date || '',
          description: data.holidayType || data.description || 'Public Holiday',
          isOptional: Boolean(data.mercantileHoliday && !data.publicHoliday),
        });
      });
      list.sort((a, b) => (a.date || '').localeCompare(b.date || ''));
      return list.length > 0 ? list : localHolidays;
    } catch (err) {
      console.warn('[Firestore] getCompanyHolidays error:', err);
      return localHolidays;
    }
  },

  /**
   * Subscribe to ALL Organization Leave Requests (Active Pipeline + Previous History)
   */
  subscribeToAllOrgLeaveRequests: (
    orgId: string | undefined,
    onData: (requests: LeaveRequest[]) => void
  ): Unsubscribe => {
    if (isClientOutdatedForDatabase()) return () => {};
    const targetOrg = normalizeOrgId(orgId);
    if (!isFirebaseConfigured || !db) {
      const emit = () => onData([...localRequests]);
      emit();
      listeners.add(emit);
      return () => listeners.delete(emit);
    }

    return subscribePartitionLeaveRequests(
      db,
      targetOrg,
      () => true,
      (merged) => {
        const enriched = merged
          .map((r) => {
            const conflict = leaveService.checkTeamConflict(r, merged);
            return {
              ...r,
              hasConflict: conflict.hasConflict,
              conflictingUsers: conflict.conflictingUsers,
            };
          })
          .sort((a, b) => String(b.createdAt || b.startDate || '').localeCompare(String(a.createdAt || a.startDate || '')));
        onData(enriched);
      },
      'subscribeToAllOrgLeaveRequests'
    );
  },

  /**
   * Subscribe to Organization RBAC Policy Matrix (with guaranteed mobile_app_users/_rbac_policy fallback)
   */
  subscribeToRbacPolicy: (
    orgId: string | undefined,
    onData: (rawPolicy: any) => void
  ): Unsubscribe => {
    const targetOrg = normalizeOrgId(orgId);
    const firestore = db;
    if (!isFirebaseConfigured || !firestore) {
      onData(null);
      return () => {};
    }
    const mobRef = doc(firestore, 'organizations', targetOrg, 'mobile_app_users', '_rbac_policy');
    return onSnapshot(
      mobRef,
      async (snap) => {
        if (snap.exists()) {
          onData(snap.data());
          return;
        }
        try {
          const orgSnap = await getDoc(doc(firestore, 'organizations', targetOrg));
          if (orgSnap.exists() && orgSnap.data()?.rbacPolicy) {
            onData(orgSnap.data().rbacPolicy);
            return;
          }
        } catch {}
        onData(null);
      },
      () => {
        onData(null);
      }
    );
  },

  /**
   * Subscribe to Organization Departments & 2-Stage Approvers Directory
   * Merges mobile_app_users/_departments_directory + organizations/{orgId}.departmentsDirectory + distinct employee departments
   */
  subscribeToDepartments: (
    orgId: string | undefined,
    onData: (departments: DepartmentInfo[]) => void
  ): Unsubscribe => {
    if (isClientOutdatedForDatabase()) return () => {};
    const targetOrg = normalizeOrgId(orgId);
    const firestore = db;
    if (!isFirebaseConfigured || !firestore) {
      onData([
        {
          id: 'dept_general',
          name: 'General',
          code: 'GEN',
          color: '#2563eb',
          orgId: targetOrg,
        },
      ]);
      return () => {};
    }

    const normalizeRawDept = (d: any, idx: number): DepartmentInfo => {
      const a1Ids = parseApproverIds(d.approver1Ids || d.approver_1_ids || d.approver1Id || d.approver_1_id);
      const a1Names = parseApproverNames(d.approver1Names || d.approver_1_names || d.approver1Name || d.approver_1_name);
      const a2Ids = parseApproverIds(d.approver2Ids || d.approver_2_ids || d.approver2Id || d.approver_2_id);
      const a2Names = parseApproverNames(d.approver2Names || d.approver_2_names || d.approver2Name || d.approver_2_name);
      const cleanName = String(d.name || 'General').trim() || 'General';
      return {
        id: d.id || `dept_${cleanName.toLowerCase().replace(/[^a-z0-9]+/g, '_') || idx}`,
        name: cleanName,
        code: d.code || cleanName.slice(0, 6).toUpperCase(),
        description: d.description || '',
        color: d.color || '#2563eb',
        approver1Id: a1Ids.join(','),
        approver1Name: a1Names.join(', '),
        approver1Ids: a1Ids,
        approver1Names: a1Names,
        approver2Id: a2Ids.join(','),
        approver2Name: a2Names.join(', '),
        approver2Ids: a2Ids,
        approver2Names: a2Names,
        employeeCount: Number(d.employeeCount ?? d.employee_count ?? 0),
        orgId: targetOrg,
        updatedAt: d.updatedAt,
      };
    };

    let mobDirList: DepartmentInfo[] = [];
    let orgDocDirList: DepartmentInfo[] = [];
    let empDerivedNames = new Map<string, number>();

    const emitMerged = () => {
      const merged = new Map<string, DepartmentInfo>();
      // Seed from root org doc first, then overwrite with latest _departments_directory
      for (const item of orgDocDirList) {
        merged.set(item.name.toLowerCase(), item);
      }
      for (const item of mobDirList) {
        merged.set(item.name.toLowerCase(), item);
      }
      // Also include any distinct department assigned on employees so no department is ever missing
      empDerivedNames.forEach((cnt, deptName) => {
        const key = deptName.toLowerCase();
        if (!merged.has(key)) {
          merged.set(key, {
            id: `dept_${key.replace(/[^a-z0-9]+/g, '_')}`,
            name: deptName,
            code: deptName.slice(0, 6).toUpperCase(),
            color: '#2563eb',
            employeeCount: cnt,
            orgId: targetOrg,
          });
        }
      });
      if (merged.size === 0) {
        merged.set('general', {
          id: 'dept_general',
          name: 'General',
          code: 'GEN',
          color: '#2563eb',
          orgId: targetOrg,
        });
      }
      const finalDepts = Array.from(merged.values()).sort((a, b) => a.name.localeCompare(b.name));
      onData(finalDepts);
    };

    const mobDirRef = doc(firestore, 'organizations', targetOrg, 'mobile_app_users', '_departments_directory');
    const orgDocRef = doc(firestore, 'organizations', targetOrg);

    const unsubMobDir = onSnapshot(
      mobDirRef,
      (snap) => {
        if (snap.exists() && Array.isArray(snap.data()?.departments)) {
          mobDirList = (snap.data().departments as any[]).map(normalizeRawDept);
        } else {
          mobDirList = [];
        }
        emitMerged();
      },
      () => {
        emitMerged();
      }
    );

    const unsubOrgDoc = onSnapshot(
      orgDocRef,
      (snap) => {
        if (snap.exists() && Array.isArray(snap.data()?.departmentsDirectory)) {
          orgDocDirList = (snap.data().departmentsDirectory as any[]).map(normalizeRawDept);
        }
        emitMerged();
      },
      () => {
        emitMerged();
      }
    );

    // One-time scan of employees to ensure any employee-assigned department is also represented
    getDocs(query(collection(firestore, 'organizations', targetOrg, 'employees'), limit(1000)))
      .then((empSnap) => {
        const counts = new Map<string, number>();
        empSnap.forEach((eDoc) => {
          const dn = String(eDoc.data()?.department || 'General').trim() || 'General';
          counts.set(dn, (counts.get(dn) || 0) + 1);
        });
        empDerivedNames = counts;
        emitMerged();
      })
      .catch(() => {});

    return () => {
      unsubMobDir();
      unsubOrgDoc();
    };
  },

  /**
   * Create or Update a Department & its 2-Stage Leave Approvers in Cloud Firestore
   */
  saveDepartment: async (
    dept: Partial<DepartmentInfo> & { name: string },
    orgId?: string
  ): Promise<DepartmentInfo> => {
    const targetOrg = normalizeOrgId(orgId || dept.orgId);
    const cleanName = String(dept.name || '').trim();
    if (!cleanName) throw new Error('Department name is required.');
    const firestore = db;
    if (!isFirebaseConfigured || !firestore) {
      throw new Error('Cloud Firestore is not connected.');
    }

    const mobDirRef = doc(firestore, 'organizations', targetOrg, 'mobile_app_users', '_departments_directory');
    let existingList: DepartmentInfo[] = [];
    try {
      const mobSnap = await getDoc(mobDirRef);
      if (mobSnap.exists() && Array.isArray(mobSnap.data()?.departments)) {
        existingList = [...mobSnap.data().departments];
      } else {
        const orgSnap = await getDoc(doc(firestore, 'organizations', targetOrg));
        if (orgSnap.exists() && Array.isArray(orgSnap.data()?.departmentsDirectory)) {
          existingList = [...orgSnap.data().departmentsDirectory];
        }
      }
    } catch {}

    const existingIdx = existingList.findIndex(
      (d) =>
        (dept.id && String(d.id) === String(dept.id)) ||
        String(d.name || '').trim().toLowerCase() === cleanName.toLowerCase()
    );

    const a1Ids = parseApproverIds(dept.approver1Ids ?? dept.approver1Id);
    const a1Names = parseApproverNames(dept.approver1Names ?? dept.approver1Name);
    const a2Ids = parseApproverIds(dept.approver2Ids ?? dept.approver2Id);
    const a2Names = parseApproverNames(dept.approver2Names ?? dept.approver2Name);

    const savedItem: DepartmentInfo = {
      id:
        dept.id ||
        (existingIdx >= 0 ? existingList[existingIdx].id : `dept_${cleanName.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`),
      name: cleanName,
      code: String(dept.code || cleanName.slice(0, 6)).trim().toUpperCase(),
      description: dept.description || '',
      color: dept.color || '#2563eb',
      approver1Id: a1Ids.join(','),
      approver1Name: a1Names.join(', '),
      approver1Ids: a1Ids,
      approver1Names: a1Names,
      approver2Id: a2Ids.join(','),
      approver2Name: a2Names.join(', '),
      approver2Ids: a2Ids,
      approver2Names: a2Names,
      employeeCount: existingIdx >= 0 ? existingList[existingIdx].employeeCount || 0 : 0,
      orgId: targetOrg,
      updatedAt: new Date().toISOString(),
    };

    if (existingIdx >= 0) {
      existingList[existingIdx] = savedItem;
    } else {
      existingList.push(savedItem);
    }

    const dirPayload = cleanFirestorePayload({
      orgId: targetOrg,
      departments: existingList,
      updatedAt: new Date().toISOString(),
    });

    await setDoc(mobDirRef, dirPayload, { merge: true });

    // Best-effort mirror to settings/departments_directory & departments/{docId}
    setDoc(doc(firestore, 'organizations', targetOrg, 'settings', 'departments_directory'), dirPayload, {
      merge: true,
    }).catch(() => {});
    const docId = String(savedItem.id).startsWith('dept_') ? String(savedItem.id) : `dept_${savedItem.id}`;
    setDoc(doc(firestore, 'organizations', targetOrg, 'departments', docId), cleanFirestorePayload(savedItem), {
      merge: true,
    }).catch(() => {});

    return savedItem;
  },

  /**
   * Delete a Department from Cloud Directory
   */
  deleteDepartment: async (deptId: string | number, orgId?: string): Promise<void> => {
    const targetOrg = normalizeOrgId(orgId);
    const firestore = db;
    if (!isFirebaseConfigured || !firestore) return;

    const mobDirRef = doc(firestore, 'organizations', targetOrg, 'mobile_app_users', '_departments_directory');
    const dirSnap = await getDoc(mobDirRef).catch(() => null);
    if (dirSnap && dirSnap.exists() && Array.isArray(dirSnap.data()?.departments)) {
      const updated = (dirSnap.data().departments as DepartmentInfo[]).filter(
        (d) => String(d.id) !== String(deptId)
      );
      const payload = cleanFirestorePayload({
        orgId: targetOrg,
        departments: updated,
        updatedAt: new Date().toISOString(),
      });
      await setDoc(mobDirRef, payload, { merge: true });
      setDoc(doc(firestore, 'organizations', targetOrg, 'settings', 'departments_directory'), payload, {
        merge: true,
      }).catch(() => {});
    }
    const docId = String(deptId).startsWith('dept_') ? String(deptId) : `dept_${deptId}`;
    deleteDoc(doc(firestore, 'organizations', targetOrg, 'departments', docId)).catch(() => {});
  },

  /**
   * Assign Employees to a Department in Cloud Firestore (mobile_app_users + departments_directory)
   */
  assignEmployeesToDepartment: async (
    departmentName: string,
    userIds: string[],
    orgId?: string
  ): Promise<void> => {
    const targetOrg = normalizeOrgId(orgId);
    const cleanDept = String(departmentName || '').trim();
    if (!cleanDept || !Array.isArray(userIds) || userIds.length === 0) return;
    const firestore = db;
    if (!isFirebaseConfigured || !firestore) return;

    await Promise.all(
      userIds.map(async (rawId) => {
        const uid = String(rawId).replace(/^emp_/, '').trim();
        if (!uid) return;
        await setDoc(
          doc(firestore, 'organizations', targetOrg, 'mobile_app_users', uid),
          { department: cleanDept, updatedAt: new Date().toISOString() },
          { merge: true }
        ).catch(() => {});
        await setDoc(
          doc(firestore, 'organizations', targetOrg, 'employees', uid),
          { department: cleanDept, syncedAt: new Date().toISOString() },
          { merge: true }
        ).catch(() => {});
      })
    );
  },

  /**
   * Subscribe to Organization Employees directly from Cloud Firestore (merging mobile_app_users department overrides)
   */
  subscribeToOrganizationEmployees: (
    orgId: string,
    onData: (employees: any[]) => void
  ): Unsubscribe => {
    if (isClientOutdatedForDatabase()) return () => {};
    if (!isFirebaseConfigured || !db) {
      onData(MOCK_USERS);
      return () => {};
    }

    try {
      const targetOrg = normalizeOrgId(orgId);
      const empQ = query(collection(db, 'organizations', targetOrg, 'employees'), limit(1000));
      const mobQ = query(collection(db, 'organizations', targetOrg, 'mobile_app_users'), limit(1000));

      let empList: any[] = [];
      const mobDeptMap = new Map<string, string>();

      const emitMerged = () => {
        const merged = empList.map((e) => {
          const uid = String(e.rawUserId || e.userId || e.id || '').trim();
          const overrideDept = mobDeptMap.get(uid) || mobDeptMap.get(String(e.id || ''));
          return overrideDept ? { ...e, department: overrideDept } : e;
        });
        onData(merged);
      };

      const unsubEmp = onSnapshot(
        empQ,
        (snapshot) => {
          const list: any[] = [];
          snapshot.forEach((docSnap) => {
            if (docSnap.id.startsWith('_')) return;
            list.push({ id: docSnap.id, ...docSnap.data() });
          });
          empList = list;
          emitMerged();
        },
        (error) => {
          console.warn('[Firestore] subscribeToOrganizationEmployees error:', error);
          onData([]);
        }
      );

      const unsubMob = onSnapshot(
        mobQ,
        (snapshot) => {
          mobDeptMap.clear();
          snapshot.forEach((docSnap) => {
            if (docSnap.id.startsWith('_')) return;
            const d = docSnap.data();
            if (d?.department) {
              mobDeptMap.set(docSnap.id, String(d.department).trim());
              if (d.rawUserId) mobDeptMap.set(String(d.rawUserId).trim(), String(d.department).trim());
            }
          });
          if (empList.length > 0) emitMerged();
        },
        () => {}
      );

      return () => {
        unsubEmp();
        unsubMob();
      };
    } catch {
      onData([]);
      return () => {};
    }
  },

  /**
   * Subscribe to Team Leaves for Calendar overview (partition-scoped, supporting org-wide manager/general visibility)
   */
  subscribeToTeamLeaves: (
    department: string,
    onData: (requests: LeaveRequest[]) => void,
    orgId?: string
  ): Unsubscribe => {
    const cleanDept = String(department || 'ALL').trim().toLowerCase();
    const includeAllDepts = !cleanDept || cleanDept === 'all' || cleanDept === 'administration';
    const targetOrg = normalizeOrgId(orgId);

    if (!isFirebaseConfigured || !db) {
      const emit = () => {
        const approvedAndPending = localRequests.filter(
          (r) =>
            (includeAllDepts || r.department.toLowerCase() === cleanDept) &&
            (r.status === 'approved' || r.status === 'pending')
        );
        onData(approvedAndPending);
      };
      emit();
      listeners.add(emit);
      return () => listeners.delete(emit);
    }

    return subscribePartitionLeaveRequests(
      db,
      targetOrg,
      () => true,
      (merged) => {
        const filtered = merged.filter((req) => {
          const isActiveStatus = req.status === 'approved' || req.status === 'pending';
          if (!isActiveStatus) return false;
          if (includeAllDepts) return true;
          const reqDept = String(req.department || 'General').trim().toLowerCase();
          return reqDept === cleanDept;
        });
        onData(filtered);
      },
      'subscribeToTeamLeaves'
    );
  },

  /**
   * Apply for Leave with Real-Time Balance Validation & Transaction
   */
  applyForLeave: async (
    reqData: Omit<LeaveRequest, 'id' | 'createdAt' | 'status'>
  ): Promise<string> => {
    await assertClientIsLatestVersion(reqData.organizationId);
    const now = new Date();
    const todayLocal = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    const startStr = String(reqData.startDate || '').slice(0, 10);
    if (startStr && startStr < todayLocal) {
      throw new Error(
        'Previous/past leave applications are not allowed in the mobile app. Please submit past leaves through the Attendance System web app.'
      );
    }

    const numericId = Math.floor(Date.now() / 1000);
    const rawId = String(reqData.fingerprintId || reqData.rawUserId || reqData.userId || '').replace(/^emp_/, '').trim();
    const targetOrg = (reqData.organizationId || DEFAULT_ORG_ID).trim().toUpperCase();
    const newId = `req_${numericId}`;

    const firestore = db;

    // Determine if the applicant is an assigned Stage 1 Approver for their department -> bypass Stage 1 straight to Stage 2
    let isApplicantStage1Approver = Boolean(reqData.stage1Bypassed || reqData.stage1_bypassed);
    const passedA1Ids = parseApproverIds(
      (reqData as any).deptApprover1Ids?.length
        ? (reqData as any).deptApprover1Ids
        : reqData.deptApprover1Id
    );
    if (rawId && passedA1Ids.includes(rawId)) {
      isApplicantStage1Approver = true;
    }

    if (!isApplicantStage1Approver && isFirebaseConfigured && firestore && rawId) {
      try {
        let cloudDepts: DepartmentInfo[] = [];
        const mobDirSnap = await getDoc(
          doc(firestore, 'organizations', targetOrg, 'mobile_app_users', '_departments_directory')
        );
        if (mobDirSnap.exists() && Array.isArray(mobDirSnap.data()?.departments)) {
          cloudDepts = mobDirSnap.data().departments;
        } else {
          const orgDocSnap = await getDoc(doc(firestore, 'organizations', targetOrg));
          if (orgDocSnap.exists() && Array.isArray(orgDocSnap.data()?.departmentsDirectory)) {
            cloudDepts = orgDocSnap.data().departmentsDirectory;
          }
        }
        const reqDeptLower = String(reqData.department || 'General').trim().toLowerCase();
        const matchedDept = cloudDepts.find(
          (d) => String(d.name || '').trim().toLowerCase() === reqDeptLower
        );
        const cloudA1Ids = parseApproverIds(
          matchedDept?.approver1Ids?.length
            ? matchedDept.approver1Ids
            : matchedDept?.approver1Id ||
                (matchedDept as any)?.approver_1_ids ||
                (matchedDept as any)?.approver_1_id
        );
        if (cloudA1Ids.includes(rawId)) {
          isApplicantStage1Approver = true;
        }
      } catch {
        // Offline fallback relies on passed deptApprover1Id
      }
    }

    const initialStatus: LeaveRequestStatus = isApplicantStage1Approver
      ? 'awaiting_confirmation'
      : 'pending';

    const newRequest: LeaveRequest = {
      ...reqData,
      id: newId,
      requestId: numericId,
      numericId: numericId,
      userId: rawId,
      user_id: rawId,
      authUid: reqData.userId,
      rawUserId: rawId,
      fingerprintId: rawId,
      userName: reqData.userName || 'Employee',
      employeeName: reqData.userName || 'Employee',
      department: reqData.department || 'General',
      leaveType: reqData.leaveType || 'casual',
      leaveTypeId: Number(reqData.leaveTypeId) || 1,
      leave_type_id: Number(reqData.leaveTypeId) || 1,
      leaveTypeCode: reqData.leaveTypeCode || 'CAS',
      leave_type_code: reqData.leaveTypeCode || 'CAS',
      leaveTypeName: reqData.leaveTypeName || 'Casual Leave',
      leave_type_name: reqData.leaveTypeName || 'Casual Leave',
      leaveColor: reqData.leaveColor || '#2563eb',
      leaveTypeColor: reqData.leaveColor || '#2563eb',
      startDate: reqData.startDate,
      start_date: reqData.startDate,
      endDate: reqData.endDate || reqData.startDate,
      end_date: reqData.endDate || reqData.startDate,
      totalDays: reqData.totalDays,
      daysRequested: reqData.totalDays,
      days_requested: reqData.totalDays,
      reason: reqData.reason || '',
      workCoverUserId: reqData.workCoverUserId || reqData.work_cover_user_id || undefined,
      work_cover_user_id: reqData.work_cover_user_id || reqData.workCoverUserId || undefined,
      workCoverUserName: reqData.workCoverUserName || reqData.work_cover_user_name || undefined,
      work_cover_user_name: reqData.work_cover_user_name || reqData.workCoverUserName || undefined,
      isHalfDay: Boolean(reqData.isHalfDay),
      dayType: reqData.isHalfDay
        ? reqData.halfDayPeriod === 'second_half'
          ? 'SECOND_HALF'
          : 'FIRST_HALF'
        : 'FULL_DAY',
      day_type: reqData.isHalfDay
        ? reqData.halfDayPeriod === 'second_half'
          ? 'SECOND_HALF'
          : 'FIRST_HALF'
        : 'FULL_DAY',
      status: initialStatus,
      status_upper: initialStatus.toUpperCase(),
      stage1Bypassed: isApplicantStage1Approver,
      stage1_bypassed: isApplicantStage1Approver ? 1 : 0,
      ...(isApplicantStage1Approver
        ? { approvalRemarks: 'Stage 1 bypassed — applicant is a Stage 1 Approver' }
        : {}),
      organizationId: targetOrg,
      org_id: targetOrg,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    // Calculate Conflict
    const conflict = leaveService.checkTeamConflict(newRequest, localRequests);
    newRequest.hasConflict = conflict.hasConflict;
    newRequest.conflictingUsers = conflict.conflictingUsers;

    if (!isFirebaseConfigured || !firestore) {
      await new Promise((res) => setTimeout(res, 400));
      // Local balance check
      const userBal = localBalances[rawId] || localBalances[reqData.userId] || {
        userId: rawId,
        year: 2026,
        annual: { total: 20, used: 0, pending: 0 },
        sick: { total: 10, used: 0, pending: 0 },
        casual: { total: 5, used: 0, pending: 0 },
        unpaid: { used: 0 },
        updatedAt: new Date().toISOString(),
      };

      if (reqData.leaveType !== 'unpaid') {
        const cat = userBal[reqData.leaveType];
        if (cat) {
          const available = cat.total - cat.used - cat.pending;
          if (reqData.totalDays > available) {
            throw new Error(
              `Insufficient ${reqData.leaveType} leave balance. Available: ${available} days, Requested: ${reqData.totalDays} days.`
            );
          }
          cat.pending += reqData.totalDays;
        }
      }

      localRequests.unshift(newRequest);
      notifyListeners();
      return newId;
    }

    try {
      await runTransaction(firestore, async (transaction) => {
        const orgBalRef = doc(firestore, 'organizations', targetOrg, 'leave_balances', rawId);
        const rootBalRef = doc(firestore, 'leave_balances', rawId);

        let balanceSnap = await transaction.get(orgBalRef);
        let activeBalRef = orgBalRef;
        if (!balanceSnap.exists() && targetOrg === normalizeOrgId(DEFAULT_ORG_ID)) {
          balanceSnap = await transaction.get(rootBalRef);
          activeBalRef = rootBalRef;
        }

        if (balanceSnap.exists()) {
          const balanceData = balanceSnap.data() as any;

          // If structured balances array exists, check quota & add to pendingDays
          if (Array.isArray(balanceData.balances)) {
            const item = balanceData.balances.find(
              (b: any) =>
                (reqData.leaveTypeId && String(b.leaveTypeId) === String(reqData.leaveTypeId)) ||
                (reqData.leaveTypeCode && b.code === reqData.leaveTypeCode) ||
                (reqData.leaveType && (b.code === reqData.leaveType.toUpperCase() || b.leaveTypeName?.toLowerCase() === reqData.leaveType.toLowerCase()))
            );
            if (item) {
              const itemCode = String(item.code || reqData.leaveTypeCode || reqData.leaveType || '').toUpperCase();
              const isItemQuotaExempt = ['DL', 'DUTY', 'DUTY_LEAVE', 'CO', 'COMP', 'COMPENSATORY', 'UL', 'UNPAID', 'NOPAY', 'NO_PAY'].includes(itemCode);
              const totalDays = (item.allocatedDays || 0) + (item.carriedForwardDays || 0);
              const available = !isItemQuotaExempt && totalDays > 0 ? Math.max(0, (item.remainingDays || 0) - (item.pendingDays || 0)) : 999;
              if (!isItemQuotaExempt && totalDays > 0 && reqData.totalDays > available) {
                throw new Error(
                  `Insufficient ${item.leaveTypeName} balance. Available: ${available} days, Requested: ${reqData.totalDays} days.`
                );
              }
              item.pendingDays = (item.pendingDays || 0) + reqData.totalDays;
            }
          }

          if (reqData.leaveType !== 'unpaid' && balanceData[reqData.leaveType]) {
            const category = balanceData[reqData.leaveType];
            const available = category.total - category.used - category.pending;
            if (reqData.totalDays > available && category.total > 0) {
              throw new Error(
                `Insufficient ${reqData.leaveType} balance. Available: ${available} days, Requested: ${reqData.totalDays} days.`
              );
            }
            category.pending = (category.pending || 0) + reqData.totalDays;
          }

          balanceData.updatedAt = new Date().toISOString();
          transaction.set(orgBalRef, cleanFirestorePayload(balanceData), { merge: true });
          if (activeBalRef === rootBalRef || targetOrg === normalizeOrgId(DEFAULT_ORG_ID)) {
            transaction.set(rootBalRef, cleanFirestorePayload(balanceData), { merge: true });
          }
        }

        // Set in organizations/{orgId}/leave_requests (and mirror to root only for legacy default partition)
        const unifiedDocId = `req_${numericId}`;
        const requestDocRef = doc(firestore, 'leave_requests', unifiedDocId);
        const orgDocRef = doc(firestore, 'organizations', targetOrg, 'leave_requests', unifiedDocId);

        const unifiedPayload = {
          ...newRequest,
          id: unifiedDocId,
          cloudDocId: unifiedDocId,
          requestId: numericId,
          numericId: numericId,
        };

        transaction.set(orgDocRef, cleanFirestorePayload({ ...unifiedPayload, id: numericId }));
        if (targetOrg === normalizeOrgId(DEFAULT_ORG_ID)) {
          transaction.set(requestDocRef, cleanFirestorePayload(unifiedPayload));
        }
      });

      return newId;
    } catch (err: any) {
      console.error('[Firestore] applyForLeave error:', err);
      throw new Error(err.message || 'Failed to submit leave request');
    }
  },

  /**
   * Cancel pending leave request
   */
  cancelLeaveRequest: async (requestId: string, userId: string, orgId?: string): Promise<void> => {
    const firestore = db;
    if (!isFirebaseConfigured || !firestore) {
      await new Promise((res) => setTimeout(res, 300));
      const target = localRequests.find((r) => r.id === requestId);
      if (target && target.status === 'pending') {
        target.status = 'cancelled';
        if (target.leaveType !== 'unpaid' && localBalances[userId]) {
          const cat = localBalances[userId][target.leaveType];
          if (cat) cat.pending = Math.max(0, cat.pending - target.totalDays);
        }
      }
      notifyListeners();
      return;
    }

    try {
      await runTransaction(firestore, async (transaction) => {
        const requestedOrg = normalizeOrgId(orgId);
        const rawReqId = String(requestId || '').trim();
        const canonicalDocId = /^\d+$/.test(rawReqId) ? `req_${rawReqId}` : rawReqId;

        let orgRef = doc(firestore, 'organizations', requestedOrg, 'leave_requests', canonicalDocId);
        let rootDocRef = doc(firestore, 'leave_requests', canonicalDocId);

        let orgSnap = await transaction.get(orgRef);
        let rootSnap = await transaction.get(rootDocRef);

        if (!orgSnap.exists() && !rootSnap.exists() && canonicalDocId !== rawReqId && rawReqId) {
          orgRef = doc(firestore, 'organizations', requestedOrg, 'leave_requests', rawReqId);
          rootDocRef = doc(firestore, 'leave_requests', rawReqId);
          orgSnap = await transaction.get(orgRef);
          rootSnap = await transaction.get(rootDocRef);
        }

        const reqData: any = orgSnap.exists()
          ? orgSnap.data()
          : rootSnap.exists()
          ? rootSnap.data()
          : null;

        if (!reqData) throw new Error('Request not found');

        const curStatus = String(reqData.status || reqData.status_upper || '').toLowerCase();
        const isStage1BypassedCancelable =
          curStatus === 'awaiting_confirmation' &&
          (Boolean(reqData.stage1Bypassed || reqData.stage1_bypassed) || !reqData.approvedBy);
        if (curStatus !== 'pending' && !isStage1BypassedCancelable) {
          throw new Error('Only pending requests can be cancelled.');
        }

        // Restore pending balance
        const targetBalId = String(reqData.fingerprintId || reqData.rawUserId || reqData.userId || '').replace(/^emp_/, '').trim();
        const targetOrg = normalizeOrgId(reqData.organizationId || requestedOrg);

        const orgBalRef = doc(firestore, 'organizations', targetOrg, 'leave_balances', targetBalId);
        const rootBalRef = doc(firestore, 'leave_balances', targetBalId);

        let balanceSnap = await transaction.get(orgBalRef);
        let activeBalRef = orgBalRef;
        if (!balanceSnap.exists() && targetOrg === normalizeOrgId(DEFAULT_ORG_ID)) {
          balanceSnap = await transaction.get(rootBalRef);
          activeBalRef = rootBalRef;
        }

        if (balanceSnap.exists()) {
          const bal = balanceSnap.data() as any;
          const reqDays = Number(reqData.totalDays ?? reqData.daysRequested ?? reqData.days_requested ?? reqData.days) || 0;
          if (Array.isArray(bal.balances)) {
            const item = bal.balances.find(
              (b: any) =>
                (reqData.leaveTypeId && String(b.leaveTypeId) === String(reqData.leaveTypeId)) ||
                (reqData.leaveTypeCode && b.code === reqData.leaveTypeCode) ||
                (reqData.leaveType && (b.code === reqData.leaveType.toUpperCase() || b.leaveTypeName?.toLowerCase() === reqData.leaveType.toLowerCase()))
            );
            if (item) {
              item.pendingDays = Math.max(0, (item.pendingDays || 0) - reqDays);
            }
          }
          if (reqData.leaveType !== 'unpaid' && bal[reqData.leaveType]) {
            bal[reqData.leaveType].pending = Math.max(0, (bal[reqData.leaveType].pending || 0) - reqDays);
          }
          bal.updatedAt = new Date().toISOString();
          transaction.set(orgBalRef, cleanFirestorePayload(bal), { merge: true });
          if (activeBalRef === rootBalRef || targetOrg === normalizeOrgId(DEFAULT_ORG_ID)) {
            transaction.set(rootBalRef, cleanFirestorePayload(bal), { merge: true });
          }
        }

        const cancelUpdates = {
          status: 'cancelled',
          status_upper: 'CANCELLED',
          reviewedAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        };

        const numId = reqData.requestId || reqData.numericId;
        const cleanDocId = numId ? `req_${numId}` : requestId;
        const rootReqRef = doc(firestore, 'leave_requests', cleanDocId);
        const orgReqRef = doc(firestore, 'organizations', targetOrg, 'leave_requests', cleanDocId);
        transaction.set(orgReqRef, cleanFirestorePayload(cancelUpdates), { merge: true });
        if (rootSnap.exists() || targetOrg === normalizeOrgId(DEFAULT_ORG_ID)) {
          transaction.set(rootReqRef, cleanFirestorePayload(cancelUpdates), { merge: true });
        }
      });
    } catch (err: any) {
      throw new Error(err.message || 'Failed to cancel leave request');
    }
  },

  /**
   * 2-Stage Atomic Leave Review (Stage 1 Approval -> Stage 2 Final Confirmation / Rejection)
   */
  reviewLeaveRequest: async (
    requestId: string,
    managerId: string,
    managerName: string,
    decision: 'approved' | 'confirmed' | 'rejected',
    comment: string = '',
    orgId?: string
  ): Promise<LeaveRequestStatus> => {
    await assertClientIsLatestVersion(orgId);
    const firestore = db;
    if (!isFirebaseConfigured || !firestore) {
      await new Promise((res) => setTimeout(res, 400));
      const target = localRequests.find((r) => r.id === requestId);
      if (!target) throw new Error('Request not found');

      const finalLocalStatus: LeaveRequestStatus =
        decision === 'confirmed' ? 'approved' : decision;
      target.status = finalLocalStatus;
      target.managerId = managerId;
      target.managerName = managerName;
      target.managerComment = comment;
      target.reviewedAt = new Date().toISOString();

      const userBal = localBalances[target.userId];
      if (userBal) {
        if (target.leaveType === 'unpaid') {
          if (finalLocalStatus === 'approved') {
            userBal.unpaid.used += target.totalDays;
          }
        } else {
          const cat = userBal[target.leaveType];
          if (cat) {
            cat.pending = Math.max(0, cat.pending - target.totalDays);
            if (finalLocalStatus === 'approved') {
              cat.used += target.totalDays;
            }
          }
        }
        userBal.updatedAt = new Date().toISOString();
      }

      notifyListeners();
      return finalLocalStatus;
    }

    try {
      let resolvedNextStatus: LeaveRequestStatus = 'approved';

      // Pre-fetch department config to check if Stage 2 Confirmer exists
      const requestedOrg = normalizeOrgId(orgId);
        let cloudDepts: DepartmentInfo[] = [];
        try {
          const mobDirSnap = await getDoc(
            doc(firestore, 'organizations', requestedOrg, 'mobile_app_users', '_departments_directory')
          );
          if (mobDirSnap.exists() && Array.isArray(mobDirSnap.data()?.departments)) {
            cloudDepts = mobDirSnap.data().departments;
          } else {
            const orgDocSnap = await getDoc(doc(firestore, 'organizations', requestedOrg));
            if (orgDocSnap.exists() && Array.isArray(orgDocSnap.data()?.departmentsDirectory)) {
              cloudDepts = orgDocSnap.data().departmentsDirectory;
            }
          }
        } catch {
          // Fallback if offline
        }

      await runTransaction(firestore, async (transaction) => {
        const rawReqId = String(requestId || '').trim();
        const canonicalDocId = /^\d+$/.test(rawReqId) ? `req_${rawReqId}` : rawReqId;

        let activeDocId = canonicalDocId;
        let orgDocRef = doc(firestore, 'organizations', requestedOrg, 'leave_requests', canonicalDocId);
        let rootDocRef = doc(firestore, 'leave_requests', canonicalDocId);

        let orgSnap = await transaction.get(orgDocRef);
        let rootSnap = await transaction.get(rootDocRef);

        if (!orgSnap.exists() && !rootSnap.exists() && canonicalDocId !== rawReqId && rawReqId) {
          activeDocId = rawReqId;
          orgDocRef = doc(firestore, 'organizations', requestedOrg, 'leave_requests', rawReqId);
          rootDocRef = doc(firestore, 'leave_requests', rawReqId);
          orgSnap = await transaction.get(orgDocRef);
          rootSnap = await transaction.get(rootDocRef);
        }

        const reqData: any = orgSnap.exists()
          ? orgSnap.data()
          : rootSnap.exists()
          ? rootSnap.data()
          : null;

        if (!reqData) throw new Error('Leave request not found.');

        const curStatus = String(reqData.status || reqData.status_upper || '').toLowerCase();
        if (curStatus !== 'pending' && curStatus !== 'awaiting_confirmation') {
          throw new Error('This request has already been reviewed.');
        }

        const reqDept = String(reqData.department || reqData.employee_department || 'General').trim();
        const matchedDept = cloudDepts.find(
          (d) => String(d.name || '').trim().toLowerCase() === reqDept.toLowerCase()
        );

        const cleanReviewerId = String(managerId || '').replace(/^emp_/, '').trim();
        const reqApplicantId = String(
          reqData.fingerprintId || reqData.rawUserId || reqData.userId || ''
        )
          .replace(/^emp_/, '')
          .trim();

        if (cleanReviewerId && reqApplicantId && cleanReviewerId === reqApplicantId) {
          throw new Error(
            'Self-approval restricted: You cannot approve or confirm your own leave request.'
          );
        }

        const assignedA1Ids = parseApproverIds(
          matchedDept?.approver1Ids?.length
            ? matchedDept.approver1Ids
            : matchedDept?.approver1Id ||
                (matchedDept as any)?.approver_1_ids ||
                (matchedDept as any)?.approver_1_id ||
                reqData.deptApprover1Id
        );
        const assignedA1Name =
          String(
            matchedDept?.approver1Name ||
              (matchedDept as any)?.approver_1_name ||
              reqData.deptApprover1Name ||
              ''
          ).trim() || assignedA1Ids.map((id) => `#${id}`).join(', ');

        const assignedA2Ids = parseApproverIds(
          matchedDept?.approver2Ids?.length
            ? matchedDept.approver2Ids
            : matchedDept?.approver2Id ||
                (matchedDept as any)?.approver_2_ids ||
                (matchedDept as any)?.approver_2_id ||
                reqData.deptApprover2Id
        );
        const assignedA2Name =
          String(
            matchedDept?.approver2Name ||
              (matchedDept as any)?.approver_2_name ||
              reqData.deptApprover2Name ||
              ''
          ).trim() || assignedA2Ids.map((id) => `#${id}`).join(', ');

        // Enforce strict assigned-person approval/confirmation (supports 1 or multiple assigned persons)
        if (curStatus === 'pending' && decision !== 'confirmed' && assignedA1Ids.length > 0) {
          if (!cleanReviewerId || !assignedA1Ids.includes(cleanReviewerId)) {
            throw new Error(
              `Only an assigned Stage 1 Approver (${assignedA1Name}) can approve or reject leave requests for "${reqDept}".`
            );
          }
        }
        if ((curStatus === 'awaiting_confirmation' || decision === 'confirmed') && assignedA2Ids.length > 0) {
          if (!cleanReviewerId || !assignedA2Ids.includes(cleanReviewerId)) {
            throw new Error(
              `Only an assigned Stage 2 Confirmer (${assignedA2Name}) can confirm or reject leave requests for "${reqDept}".`
            );
          }
        }

        const hasStage2Confirmer = assignedA2Ids.length > 0;

        let nextStatus: LeaveRequestStatus = 'approved';
        if (decision === 'rejected') {
          nextStatus = 'rejected';
        } else if (decision === 'confirmed' || curStatus === 'awaiting_confirmation') {
          nextStatus = 'approved';
        } else if (curStatus === 'pending' && hasStage2Confirmer) {
          nextStatus = 'awaiting_confirmation';
        } else {
          nextStatus = 'approved';
        }
        resolvedNextStatus = nextStatus;

        const targetBalId = String(reqData.fingerprintId || reqData.rawUserId || reqData.userId || '').replace(/^emp_/, '').trim();
        const targetOrg = normalizeOrgId(reqData.organizationId || requestedOrg);

        const orgBalRef = doc(firestore, 'organizations', targetOrg, 'leave_balances', targetBalId);
        const rootBalRef = doc(firestore, 'leave_balances', targetBalId);

        let balanceSnap = await transaction.get(orgBalRef);
        let activeBalRef = orgBalRef;
        if (!balanceSnap.exists() && targetOrg === normalizeOrgId(DEFAULT_ORG_ID)) {
          balanceSnap = await transaction.get(rootBalRef);
          activeBalRef = rootBalRef;
        }

        // Only mutate balance when finalizing APPROVED or REJECTED (keep pendingDays reserved during awaiting_confirmation!)
        if (nextStatus !== 'awaiting_confirmation' && balanceSnap.exists()) {
          const bal = balanceSnap.data() as any;
          const reqDays = Number(reqData.totalDays ?? reqData.daysRequested ?? reqData.days_requested ?? reqData.days) || 0;
          const reqCode = String(reqData.leaveTypeCode || reqData.leave_type_code || reqData.leaveType || '').toUpperCase();
          const isReqQuotaExempt = ['DL', 'DUTY', 'DUTY_LEAVE', 'CO', 'COMP', 'COMPENSATORY', 'UL', 'UNPAID', 'NOPAY', 'NO_PAY'].includes(reqCode);

          if (Array.isArray(bal.balances)) {
            const item = bal.balances.find(
              (b: any) =>
                (reqData.leaveTypeId && String(b.leaveTypeId) === String(reqData.leaveTypeId)) ||
                (reqData.leaveTypeCode && b.code === reqData.leaveTypeCode) ||
                (reqData.leaveType && (b.code === reqData.leaveType.toUpperCase() || b.leaveTypeName?.toLowerCase() === reqData.leaveType.toLowerCase()))
            );
            if (item) {
              const itemCode = String(item.code || reqCode || '').toUpperCase();
              const isItemQuotaExempt = isReqQuotaExempt || ['DL', 'DUTY', 'DUTY_LEAVE', 'CO', 'COMP', 'COMPENSATORY', 'UL', 'UNPAID', 'NOPAY', 'NO_PAY'].includes(itemCode);
              item.pendingDays = Math.max(0, (item.pendingDays || 0) - reqDays);
              if (nextStatus === 'approved' && !isItemQuotaExempt) {
                item.usedDays = (item.usedDays || 0) + reqDays;
                item.remainingDays = Math.max(0, (item.remainingDays || 0) - reqDays);
              }
            }
          }

          if (reqData.leaveType === 'unpaid') {
            if (nextStatus === 'approved' && bal.unpaid) {
              bal.unpaid.used = (bal.unpaid.used || 0) + reqDays;
            }
          } else if (bal[reqData.leaveType]) {
            const cat = bal[reqData.leaveType];
            cat.pending = Math.max(0, (cat.pending || 0) - reqDays);
            if (nextStatus === 'approved' && !isReqQuotaExempt) {
              cat.used = (cat.used || 0) + reqDays;
            }
          }

          bal.updatedAt = new Date().toISOString();
          transaction.set(orgBalRef, cleanFirestorePayload(bal), { merge: true });
          if (activeBalRef === rootBalRef || targetOrg === normalizeOrgId(DEFAULT_ORG_ID)) {
            transaction.set(rootBalRef, cleanFirestorePayload(bal), { merge: true });
          }
        }

        const nowIso = new Date().toISOString();
        const cleanMgrId = String(managerId || '').replace(/^emp_/, '').trim();
        const stageFields: Record<string, any> = {};

        if (nextStatus === 'awaiting_confirmation') {
          stageFields.approvedBy = managerName || '';
          stageFields.approved_by = managerName || '';
          stageFields.approvedById = cleanMgrId;
          stageFields.approved_by_id = cleanMgrId;
          stageFields.approvedAt = nowIso;
          stageFields.approved_at = nowIso;
          stageFields.approvalRemarks = comment || '';
          stageFields.approval_remarks = comment || '';
        } else if (nextStatus === 'approved') {
          if (curStatus === 'awaiting_confirmation' || decision === 'confirmed') {
            stageFields.confirmedBy = managerName || '';
            stageFields.confirmed_by = managerName || '';
            stageFields.confirmedById = cleanMgrId;
            stageFields.confirmed_by_id = cleanMgrId;
            stageFields.confirmedAt = nowIso;
            stageFields.confirmed_at = nowIso;
            stageFields.confirmationRemarks = comment || '';
            stageFields.confirmation_remarks = comment || '';
          } else {
            stageFields.approvedBy = managerName || '';
            stageFields.approved_by = managerName || '';
            stageFields.approvedById = cleanMgrId;
            stageFields.approved_by_id = cleanMgrId;
            stageFields.approvedAt = nowIso;
            stageFields.approved_at = nowIso;
            stageFields.approvalRemarks = comment || '';
            stageFields.approval_remarks = comment || '';
          }
        }

        const reviewUpdates = {
          ...stageFields,
          status: nextStatus,
          status_upper: nextStatus.toUpperCase(),
          managerId: managerId || '',
          managerName: managerName || '',
          actionBy: managerName || '',
          action_by: managerName || '',
          managerComment: comment || '',
          actionRemarks: comment || '',
          action_remarks: comment || '',
          actionAt: nowIso,
          action_at: nowIso,
          reviewedAt: nowIso,
          updatedAt: nowIso,
        };

        const numId = reqData.requestId || reqData.numericId;
        const cleanDocId = numId ? `req_${numId}` : activeDocId;
        const rootReqRef = doc(firestore, 'leave_requests', cleanDocId);
        const orgReqRef = doc(firestore, 'organizations', targetOrg, 'leave_requests', cleanDocId);
        transaction.set(orgReqRef, cleanFirestorePayload(reviewUpdates), { merge: true });
        if (cleanDocId !== activeDocId && orgSnap.exists()) {
          transaction.set(orgDocRef, cleanFirestorePayload(reviewUpdates), { merge: true });
        }
        if (rootSnap.exists() || targetOrg === normalizeOrgId(DEFAULT_ORG_ID)) {
          transaction.set(rootReqRef, cleanFirestorePayload(reviewUpdates), { merge: true });
          if (cleanDocId !== activeDocId && rootSnap.exists()) {
            transaction.set(rootDocRef, cleanFirestorePayload(reviewUpdates), { merge: true });
          }
        }
      });

      return resolvedNextStatus;
    } catch (err: any) {
      console.error('[Firestore] reviewLeaveRequest error:', err);
      throw new Error(err.message || 'Failed to review request');
    }
  },

  /**
   * Seed Mock / Initial Data into Firestore (or reset local demo store)
   */
  seedDatabase: async (): Promise<string> => {
    // Reset local memory store
    localRequests = JSON.parse(JSON.stringify(MOCK_LEAVE_REQUESTS));
    localBalances = JSON.parse(JSON.stringify(MOCK_LEAVE_BALANCES));
    localHolidays = JSON.parse(JSON.stringify(MOCK_COMPANY_HOLIDAYS));
    notifyListeners();

    const firestore = db;
    if (!isFirebaseConfigured || !firestore) {
      return 'Demo store reset successfully to initial factory state!';
    }

    try {
      // Seed users
      for (const user of MOCK_USERS) {
        await setDoc(doc(firestore, 'users', user.uid), user, { merge: true });
      }

      // Seed leave balances
      for (const [uid, bal] of Object.entries(MOCK_LEAVE_BALANCES)) {
        await setDoc(doc(firestore, 'leave_balances', uid), bal, { merge: true });
      }

      // Seed holidays
      for (const hol of MOCK_COMPANY_HOLIDAYS) {
        await setDoc(doc(firestore, 'company_holidays', hol.id), hol, { merge: true });
      }

      // Seed requests
      for (const req of MOCK_LEAVE_REQUESTS) {
        await setDoc(doc(firestore, 'leave_requests', req.id), req, { merge: true });
      }

      return 'Cloud Firestore seeded with Demo Users, Balances, Holidays, and Requests!';
    } catch (err: any) {
      console.error('[Firestore] Seeding error:', err);
      return `Seeding failed: ${err.message}`;
    }
  },
};
