import { ApproverRoleInfo, UserProfile } from '../types';
import { isAdminDesignationOrRole, isManagerOrAdminUser } from './userUtils';

export type RbacModuleKey =
  | 'dashboard'
  | 'attendance_logs'
  | 'reports'
  | 'employees'
  | 'departments'
  | 'leave_requests'
  | 'leave_policies'
  | 'shifts_holidays'
  | 'devices'
  | 'mobile_users'
  | 'api_settings';

export type RbacAccessLevel = 'none' | 'view' | 'manage';
export type RbacRoleKey = 'admin' | 'manager' | 'approver' | 'staff';

export type RbacRoleModuleMap = Record<RbacModuleKey, RbacAccessLevel>;
export type RbacMatrix = Record<RbacRoleKey, RbacRoleModuleMap>;

export interface RbacPolicyState {
  version: number;
  matrix: RbacMatrix;
  updatedAt?: string;
  updatedBy?: string;
}

export const RBAC_MODULE_LABELS: { key: RbacModuleKey; label: string }[] = [
  { key: 'dashboard', label: 'Dashboard' },
  { key: 'attendance_logs', label: 'Attendance Logs' },
  { key: 'reports', label: 'Reports & Timesheets' },
  { key: 'employees', label: 'Employee Directory' },
  { key: 'departments', label: 'Departments' },
  { key: 'leave_requests', label: 'Leave & Approvals' },
  { key: 'leave_policies', label: 'Leave Balances & Policies' },
  { key: 'shifts_holidays', label: 'Shifts & Holidays' },
  { key: 'devices', label: 'Terminals' },
  { key: 'mobile_users', label: 'Mobile Users & PINs' },
  { key: 'api_settings', label: 'System Settings & Releases' },
];

const LEVEL_RANK: Record<RbacAccessLevel, number> = {
  none: 0,
  view: 1,
  manage: 2,
};

export const DEFAULT_RBAC_MATRIX: RbacMatrix = {
  admin: {
    dashboard: 'manage',
    attendance_logs: 'manage',
    reports: 'manage',
    employees: 'manage',
    departments: 'manage',
    leave_requests: 'manage',
    leave_policies: 'manage',
    shifts_holidays: 'manage',
    devices: 'manage',
    mobile_users: 'manage',
    api_settings: 'manage',
  },
  manager: {
    dashboard: 'view',
    attendance_logs: 'view',
    reports: 'manage',
    employees: 'view',
    departments: 'view',
    leave_requests: 'manage',
    leave_policies: 'view',
    shifts_holidays: 'view',
    devices: 'none',
    mobile_users: 'view',
    api_settings: 'none',
  },
  approver: {
    dashboard: 'view',
    attendance_logs: 'view',
    reports: 'view',
    employees: 'view',
    departments: 'view',
    leave_requests: 'manage',
    leave_policies: 'none',
    shifts_holidays: 'view',
    devices: 'none',
    mobile_users: 'none',
    api_settings: 'none',
  },
  staff: {
    dashboard: 'view',
    attendance_logs: 'view',
    reports: 'view',
    employees: 'none',
    departments: 'view',
    leave_requests: 'view',
    leave_policies: 'none',
    shifts_holidays: 'none',
    devices: 'none',
    mobile_users: 'none',
    api_settings: 'none',
  },
};

export const DEFAULT_RBAC_POLICY: RbacPolicyState = {
  version: 1,
  matrix: DEFAULT_RBAC_MATRIX,
};

export function normalizeMobileRbacPolicy(raw?: any): RbacPolicyState {
  const srcMatrix = raw?.matrix || raw || {};
  const matrix = {} as RbacMatrix;
  const roles: RbacRoleKey[] = ['admin', 'manager', 'approver', 'staff'];
  const validLevels: RbacAccessLevel[] = ['none', 'view', 'manage'];

  for (const r of roles) {
    matrix[r] = {} as RbacRoleModuleMap;
    const def = DEFAULT_RBAC_MATRIX[r];
    const custom = srcMatrix[r] || {};
    for (const mod of RBAC_MODULE_LABELS) {
      if (r === 'admin') {
        matrix[r][mod.key] = 'manage';
      } else {
        const v = String(custom[mod.key] || def[mod.key] || 'none').toLowerCase() as RbacAccessLevel;
        matrix[r][mod.key] = validLevels.includes(v) ? v : def[mod.key];
      }
    }
  }

  return {
    version: Number(raw?.version || 1),
    matrix,
    updatedAt: raw?.updatedAt,
    updatedBy: raw?.updatedBy,
  };
}

export function resolveUserRbacRoleKey(user?: UserProfile | null): 'admin' | 'manager' | 'staff' {
  if (!user) return 'staff';
  const roleStr = String(user.role || '').trim().toLowerCase();
  const desigStr = String(user.designation || '').trim().toLowerCase();
  if (isAdminDesignationOrRole(roleStr) || isAdminDesignationOrRole(desigStr)) {
    return 'admin';
  }
  if (isManagerOrAdminUser(user) || roleStr === 'manager') {
    return 'manager';
  }
  return 'staff';
}

export function getMobileModuleLevel(
  policy: RbacPolicyState | null | undefined,
  user: UserProfile | null | undefined,
  approverInfo: ApproverRoleInfo | null | undefined,
  moduleKey: RbacModuleKey
): RbacAccessLevel {
  const roleKey = resolveUserRbacRoleKey(user);
  if (roleKey === 'admin') return 'manage';
  const matrix = policy?.matrix || DEFAULT_RBAC_MATRIX;
  const baseLevel = matrix[roleKey]?.[moduleKey] || DEFAULT_RBAC_MATRIX[roleKey][moduleKey] || 'none';

  if (approverInfo?.isApprover && roleKey === 'staff') {
    const appLevel = matrix.approver?.[moduleKey] || DEFAULT_RBAC_MATRIX.approver[moduleKey] || 'none';
    return LEVEL_RANK[appLevel] > LEVEL_RANK[baseLevel] ? appLevel : baseLevel;
  }
  return baseLevel;
}

export function evaluateMobileModuleAccess(
  policy: RbacPolicyState | null | undefined,
  user: UserProfile | null | undefined,
  approverInfo: ApproverRoleInfo | null | undefined,
  moduleKey: RbacModuleKey,
  minLevel: 'view' | 'manage' = 'view'
): boolean {
  const lvl = getMobileModuleLevel(policy, user, approverInfo, moduleKey);
  return LEVEL_RANK[lvl] >= LEVEL_RANK[minLevel];
}
