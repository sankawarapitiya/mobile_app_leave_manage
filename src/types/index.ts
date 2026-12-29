export type UserRole = 'employee' | 'manager';

export type LocationPermissionStatus =
  | 'granted_background'
  | 'granted_foreground'
  | 'denied'
  | 'services_disabled'
  | 'unknown';

export interface UserLocationSnapshot {
  lat: number;
  lng: number;
  accuracy: number | null;
  speed: number | null;
  heading: number | null;
  altitude: number | null;
  source: 'foreground' | 'background' | 'web';
  updatedAt: string;
}

export interface UserProfile {
  uid: string;
  fullName: string;
  email: string;
  role: UserRole;
  department: string;
  designation: string;
  avatarUrl?: string;
  managerId?: string;
  orgId?: string;
  orgName?: string;
  fingerprintId?: string;
  fingerprint_id?: string;
  employeeServiceId?: string;
  rawUserId?: string;
  phone?: string;
  attendanceLinked?: boolean;
  isMobileEnabled?: boolean;
  locationTrackingEnabled?: boolean;
  locationPermissionStatus?: LocationPermissionStatus;
  lastLocation?: UserLocationSnapshot | null;
  locationUpdatedAt?: string;
  pin?: string;
  pinSetAt?: string;
  createdAt: string;
}

export interface EmployeeMobileAccess {
  userId: string;
  rawUserId: string;
  name: string;
  department: string;
  role: string;
  designation: string;
  employeeServiceId: string;
  email: string;
  phone: string;
  nic?: string;
  isMobileEnabled: boolean;
  locationTrackingEnabled?: boolean;
  locationPermissionStatus?: LocationPermissionStatus;
  lastLocation?: UserLocationSnapshot | null;
  locationUpdatedAt?: string;
  pin?: string;
  pinSetAt?: string;
  mobileRole: UserRole;
  mobileUserId?: string;
  lastLoginAt?: string;
  attendanceLinked?: boolean;
  photoUrl?: string | null;
  updatedAt?: string;
}

export interface OrganizationInfo {
  orgId: string;
  organizationName: string;
  lastSyncAt?: string;
  totalEmployees?: number;
}

export interface AttendanceRecord {
  id: string;
  userId: string;
  employeeName: string;
  department: string;
  punchTime: string;
  punchDate: string;
  punchState?: number;
  punchStateName: string;
  verifyName: string;
  isFirstPunch?: boolean;
  isLastPunch?: boolean;
}

export interface DailyAttendanceSummary {
  id: string;
  date: string;
  dayName: string;
  userId: string;
  employeeName: string;
  department: string;
  checkInTime: string;
  checkInLabel: string;
  checkOutTime: string;
  checkOutLabel: string;
  workedFormatted: string;
  workedMinutes: number;
  dailyStatus: string;
  punchCount: number;
  punches: AttendanceRecord[];
}

export interface LeaveBalanceCategory {
  total: number;
  used: number;
  pending: number;
}

export type WorkCoverMode = 'none' | 'optional' | 'mandatory';

export interface EmployeeLeaveBalanceItem {
  leaveTypeId: number | string;
  leaveTypeName: string;
  code: string;
  allocatedDays: number;
  carriedForwardDays?: number;
  usedDays: number;
  remainingDays: number;
  notes?: string;
  color?: string;
  isPaid?: boolean;
  pendingDays?: number;
  workCoverMode?: WorkCoverMode;
}

export interface CloudLeaveType {
  id: number | string;
  name: string;
  code: string;
  daysAllowed: number;
  carryForwardDays?: number;
  isPaid: boolean;
  color: string;
  description?: string;
  workCoverMode?: WorkCoverMode;
  work_cover_mode?: WorkCoverMode;
}

export interface CloudLeaveCategory {
  id: number | string;
  name: string;
  description?: string;
  color?: string;
  isDefault?: boolean;
  organizationId?: string;
  leaveTypes: CloudLeaveType[];
  syncedAt?: any;
}

export interface UserLeaveBalances {
  userId: string;
  rawUserId?: string;
  name?: string;
  department?: string;
  organizationId?: string;
  year: number;
  leaveCategoryId?: number | string;
  leaveCategoryName?: string;
  leaveCategoryColor?: string;
  balances?: EmployeeLeaveBalanceItem[];
  annual: LeaveBalanceCategory;
  sick: LeaveBalanceCategory;
  casual: LeaveBalanceCategory;
  unpaid: {
    used: number;
  };
  updatedAt: string;
  [key: string]: any;
}

export type LeaveType = 'annual' | 'sick' | 'casual' | 'unpaid' | string;

export type HalfDayPeriod = 'first_half' | 'second_half';

export type LeaveRequestStatus =
  | 'pending'
  | 'awaiting_confirmation'
  | 'approved'
  | 'rejected'
  | 'cancelled';

export interface ApproverRoleInfo {
  isApprover: boolean;
  stage1Departments: string[];
  stage2Departments: string[];
}

export interface DepartmentInfo {
  id: string | number;
  name: string;
  code?: string;
  description?: string;
  color?: string;
  approver1Id?: string;
  approver1Name?: string;
  approver1Ids?: string[];
  approver1Names?: string[];
  approver2Id?: string;
  approver2Name?: string;
  approver2Ids?: string[];
  approver2Names?: string[];
  employeeCount?: number;
  orgId?: string;
  updatedAt?: string;
}

export interface LeaveRequest {
  id: string;
  requestId?: number;
  numericId?: number;
  cloudDocId?: string;
  userId: string;
  user_id?: string;
  authUid?: string;
  rawUserId?: string;
  fingerprintId?: string;
  organizationId?: string;
  org_id?: string;
  userName: string;
  employeeName?: string;
  userAvatar?: string;
  department: string;
  leaveType: LeaveType;
  leaveTypeId?: number | string;
  leave_type_id?: number | string;
  leaveTypeCode?: string;
  leave_type_code?: string;
  leaveTypeName?: string;
  leave_type_name?: string;
  leaveColor?: string;
  startDate: string; // YYYY-MM-DD
  start_date?: string;
  endDate: string;   // YYYY-MM-DD
  end_date?: string;
  isHalfDay: boolean;
  dayType?: string;
  day_type?: string;
  halfDayPeriod?: HalfDayPeriod;
  totalDays: number;
  daysRequested?: number;
  days_requested?: number;
  reason: string;
  emergencyContact?: string;
  emergency_contact?: string;
  workCoverUserId?: string;
  work_cover_user_id?: string;
  workCoverUserName?: string;
  work_cover_user_name?: string;
  attachmentUrl?: string;
  attachmentName?: string;
  status: LeaveRequestStatus;
  status_upper?: string;
  managerId?: string;
  managerName?: string;
  managerComment?: string;
  actionBy?: string;
  action_by?: string;
  actionRemarks?: string;
  action_remarks?: string;
  actionAt?: string;
  action_at?: string;
  approvedBy?: string;
  approvedById?: string;
  approvedAt?: string;
  approvalRemarks?: string;
  stage1Bypassed?: boolean;
  stage1_bypassed?: boolean | number;
  confirmedBy?: string;
  confirmedById?: string;
  confirmedAt?: string;
  confirmationRemarks?: string;
  deptApprover1Id?: string;
  deptApprover1Name?: string;
  deptApprover2Id?: string;
  deptApprover2Name?: string;
  createdAt: string;
  updatedAt?: string;
  reviewedAt?: string;
  hasConflict?: boolean;
  conflictingUsers?: string[];
  [key: string]: any;
}

export interface CompanyHoliday {
  id: string;
  title: string;
  date: string; // YYYY-MM-DD
  isOptional?: boolean;
  description?: string;
}

export interface TeamMemberLeaveSummary {
  userId: string;
  userName: string;
  avatarUrl?: string;
  department: string;
  leaveType: LeaveType;
  startDate: string;
  endDate: string;
  isHalfDay: boolean;
  status: LeaveRequestStatus;
}

export interface AppUpdateInfo {
  version: string;
  versionCode: number;
  minVersion?: string;
  releaseDate?: string;
  releaseNotes?: string;
  apkUrl: string; // Google Drive link or download URL
  directDownloadUrl?: string;
  webPreviewUrl?: string;
  forceUpdate?: boolean;
  folderUrl?: string; // Optional direct Google Drive folder URL for "AttendanceApp_Releases"
  fileSize?: string;
  updatedAt?: string;
  updatedBy?: string;
}

export interface UpdateCheckResult {
  isUpdateAvailable: boolean;
  currentVersion: string;
  currentVersionCode: number;
  updateInfo: AppUpdateInfo | null;
  error?: string | null;
}
