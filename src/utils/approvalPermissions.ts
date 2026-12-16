import { ApproverRoleInfo, DepartmentInfo, LeaveRequest, UserProfile } from '../types';
import { getUserBiometricId, isManagerOrAdminUser, parseApproverIds } from './userUtils';

/**
 * Shared single-source-of-truth check determining whether the logged-in user
 * is the authorized person to act on a leave request's current active stage right now.
 * Returns false immediately once all stages are completed (approved, rejected, cancelled)
 * or once Stage 1 completes and the user is not an assigned Stage 2 Confirmer.
 */
export function canUserActOnLeaveRequest(params: {
  req: LeaveRequest;
  user: UserProfile | null | undefined;
  departments: DepartmentInfo[];
  approverInfo: ApproverRoleInfo;
  canManageLeaves: boolean;
}): boolean {
  const { req, user, departments, approverInfo, canManageLeaves } = params;
  if (!user || !canManageLeaves) return false;

  const st = String(req.status || '').toLowerCase();
  if (st !== 'pending' && st !== 'awaiting_confirmation') {
    return false;
  }

  const myBioId = (getUserBiometricId(user) || String(user.uid || '').replace(/^emp_/, '')).trim();
  const reqUser = String(req.rawUserId || req.fingerprintId || req.userId || '')
    .replace(/^emp_/, '')
    .trim();
  if (myBioId && reqUser === myBioId) {
    return false; // Self-approval blocked
  }

  const isSystemAdminOrMgr = isManagerOrAdminUser(user);
  const reqDeptLower = String(req.department || 'General').trim().toLowerCase();
  const stage1Lower = (approverInfo?.stage1Departments || []).map((d) => d.toLowerCase());
  const stage2Lower = (approverInfo?.stage2Departments || []).map((d) => d.toLowerCase());

  const matchedDept = (departments || []).find(
    (d) => String(d.name || '').trim().toLowerCase() === reqDeptLower
  );

  const assignedA1Ids = parseApproverIds(
    matchedDept?.approver1Ids?.length
      ? matchedDept.approver1Ids
      : matchedDept?.approver1Id || req.deptApprover1Id
  );
  const assignedA2Ids = parseApproverIds(
    matchedDept?.approver2Ids?.length
      ? matchedDept.approver2Ids
      : matchedDept?.approver2Id || req.deptApprover2Id
  );

  if (st === 'pending') {
    if (assignedA1Ids.length > 0) {
      return Boolean((myBioId && assignedA1Ids.includes(myBioId)) || stage1Lower.includes(reqDeptLower));
    }
    return isSystemAdminOrMgr;
  }

  if (st === 'awaiting_confirmation') {
    if (assignedA2Ids.length > 0) {
      return Boolean((myBioId && assignedA2Ids.includes(myBioId)) || stage2Lower.includes(reqDeptLower));
    }
    return isSystemAdminOrMgr;
  }

  return false;
}

/** True only while a request still has unfinished approval/confirmation stages */
export function isLeaveRequestInActiveQueue(req: LeaveRequest): boolean {
  const st = String(req.status || '').toLowerCase();
  return st === 'pending' || st === 'awaiting_confirmation';
}
