import { create } from 'zustand';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  UserProfile,
  UserRole,
  OrganizationInfo,
  AttendanceRecord,
  DailyAttendanceSummary,
  EmployeeMobileAccess,
  DepartmentInfo,
  ApproverRoleInfo,
  AppUpdateInfo,
} from '../types';
import {
  authService,
  DEFAULT_ORG_ID,
  DEFAULT_ORG_NAME,
  normalizeOrgId,
} from '../services/firebase/authService';
import { leaveService } from '../services/firebase/leaveService';
import {
  checkForAppUpdate,
  subscribeToVersionGate,
} from '../services/updateService';
import {
  stopAllLocationTracking,
  subscribeToUserLocationDirective,
} from '../services/locationTrackingService';
import {
  getUserBiometricId,
  isManagerOrAdminUser,
  parseApproverIds,
  parseApproverNames,
  resolveEffectiveRole,
} from '../utils/userUtils';
import {
  DEFAULT_SHIFT_CONFIG,
  WorkingShiftConfig,
} from '../utils/shiftRules';
import {
  DEFAULT_RBAC_POLICY,
  RbacModuleKey,
  RbacPolicyState,
  evaluateMobileModuleAccess,
  normalizeMobileRbacPolicy,
} from '../utils/rbacPolicy';

const AUTH_USER_KEY = '@auth_user_profile';
const ORG_KEY = '@auth_selected_org';
let unsubscribeMobileUsers: (() => void) | null = null;
let subscribedMobileUsersOrgId: string | null = null;
let unsubscribeDepartments: (() => void) | null = null;
let subscribedDepartmentsOrgId: string | null = null;
let unsubscribeRbacPolicy: (() => void) | null = null;
let unsubscribeVersionGate: (() => void) | null = null;
let subscribedVersionOrgId: string | null = null;
let unsubscribeLocationDirective: (() => void) | null = null;
let subscribedLocationKey: string | null = null;

function disconnectAllStoreListeners() {
  if (unsubscribeMobileUsers) {
    unsubscribeMobileUsers();
    unsubscribeMobileUsers = null;
    subscribedMobileUsersOrgId = null;
  }
  if (unsubscribeDepartments) {
    unsubscribeDepartments();
    unsubscribeDepartments = null;
    subscribedDepartmentsOrgId = null;
  }
  if (unsubscribeRbacPolicy) {
    unsubscribeRbacPolicy();
    unsubscribeRbacPolicy = null;
  }
  if (unsubscribeLocationDirective) {
    unsubscribeLocationDirective();
    unsubscribeLocationDirective = null;
    subscribedLocationKey = null;
  }
}

function computeApproverRoleInfo(
  user: UserProfile | null,
  departments: DepartmentInfo[]
): ApproverRoleInfo {
  if (!user || !departments || departments.length === 0) {
    return { isApprover: false, stage1Departments: [], stage2Departments: [] };
  }
  const bioId = String(getUserBiometricId(user) || '').replace(/^emp_/, '').trim();
  const cleanUid = String(user.uid || '').replace(/^emp_/, '').trim();
  const cleanName = String(user.fullName || '').trim().toLowerCase();

  const stage1Departments: string[] = [];
  const stage2Departments: string[] = [];

  for (const d of departments) {
    const a1Ids = parseApproverIds(d.approver1Ids?.length ? d.approver1Ids : d.approver1Id);
    const a2Ids = parseApproverIds(d.approver2Ids?.length ? d.approver2Ids : d.approver2Id);
    const a1Names = parseApproverNames(d.approver1Names?.length ? d.approver1Names : d.approver1Name).map((n) =>
      n.toLowerCase()
    );
    const a2Names = parseApproverNames(d.approver2Names?.length ? d.approver2Names : d.approver2Name).map((n) =>
      n.toLowerCase()
    );

    const matchesA1 =
      (a1Ids.length > 0 && ((bioId && a1Ids.includes(bioId)) || (cleanUid && a1Ids.includes(cleanUid)))) ||
      (a1Ids.length === 0 && cleanName && a1Names.includes(cleanName));
    const matchesA2 =
      (a2Ids.length > 0 && ((bioId && a2Ids.includes(bioId)) || (cleanUid && a2Ids.includes(cleanUid)))) ||
      (a2Ids.length === 0 && cleanName && a2Names.includes(cleanName));

    if (matchesA1) stage1Departments.push(d.name);
    if (matchesA2) stage2Departments.push(d.name);
  }

  return {
    isApprover: stage1Departments.length > 0 || stage2Departments.length > 0,
    stage1Departments,
    stage2Departments,
  };
}

interface AuthState {
  user: UserProfile | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  error: string | null;
  syncError: string | null;
  activeRole: UserRole;
  currentOrgId: string;
  currentOrgName: string;
  availableOrganizations: OrganizationInfo[];
  recentPunches: AttendanceRecord[];
  dailyAttendance: DailyAttendanceSummary[];
  workingShift: WorkingShiftConfig;
  mobileAppUsers: EmployeeMobileAccess[];
  departments: DepartmentInfo[];
  approverInfo: ApproverRoleInfo;
  rbacPolicy: RbacPolicyState;
  isVersionLocked: boolean;
  versionLockInfo: AppUpdateInfo | null;
  introReplayNonce: number;
  requestReplayIntro: () => void;

  initialize: () => Promise<void>;
  recheckVersionGate: () => Promise<void>;
  loadDepartments: (force?: boolean) => void;
  startLocationDirectiveListener: (force?: boolean) => void;
  canAccessModule: (moduleKey: RbacModuleKey, minLevel?: 'view' | 'manage') => boolean;
  login: (identifier: string, password: string, orgId?: string) => Promise<void>;
  signup: (
    email: string,
    password: string,
    fullName: string,
    fingerprintId: string,
    role: UserRole,
    department: string,
    designation: string,
    orgId?: string
  ) => Promise<void>;
  lookupTerminalEmployee: (
    orgId: string,
    fingerprintId: string
  ) => Promise<{
    name: string;
    department: string;
    employeeServiceId: string;
    role: string;
    userId: string;
  } | null>;
  logout: () => Promise<void>;
  switchRole: (role: UserRole) => void;
  switchOrganization: (orgId: string, orgName?: string) => Promise<void>;
  verifyOrg: (orgId: string) => Promise<OrganizationInfo | null>;
  loadAvailableOrganizations: () => Promise<void>;
  loadRecentPunches: () => Promise<void>;
  loadMobileAppUsers: (force?: boolean) => Promise<void>;
  setEmployeeMobileAccess: (
    employeeId: string,
    enabled: boolean,
    pin?: string,
    role?: UserRole,
    details?: Partial<EmployeeMobileAccess>
  ) => Promise<void>;
  setEmployeePin: (employeeId: string, pin: string) => Promise<void>;
  updateEmployeeMobileDetails: (
    employeeId: string,
    updates: Partial<EmployeeMobileAccess>
  ) => Promise<void>;
  updateMobileAppUser: (uid: string, updates: Partial<UserProfile>) => Promise<void>;
  deleteMobileAppUser: (uid: string) => Promise<void>;
  clearError: () => void;
}

export const useAuthStore = create<AuthState>((set, get) => ({
  user: null,
  isAuthenticated: false,
  isLoading: true,
  error: null,
  syncError: null,
  activeRole: 'employee',
  currentOrgId: DEFAULT_ORG_ID,
  currentOrgName: DEFAULT_ORG_NAME,
  availableOrganizations: [],
  recentPunches: [],
  dailyAttendance: [],
  workingShift: DEFAULT_SHIFT_CONFIG,
  mobileAppUsers: [],
  departments: [],
  approverInfo: { isApprover: false, stage1Departments: [], stage2Departments: [] },
  rbacPolicy: DEFAULT_RBAC_POLICY,
  isVersionLocked: false,
  versionLockInfo: null,
  introReplayNonce: 0,
  requestReplayIntro: () => set((s) => ({ introReplayNonce: s.introReplayNonce + 1 })),

  recheckVersionGate: async () => {
    const orgId = normalizeOrgId(get().user?.orgId || get().currentOrgId || DEFAULT_ORG_ID);
    const check = await checkForAppUpdate(orgId);
    if (check.isUpdateAvailable && check.updateInfo) {
      disconnectAllStoreListeners();
      set({
        isVersionLocked: true,
        versionLockInfo: { ...check.updateInfo, forceUpdate: true },
        recentPunches: [],
        dailyAttendance: [],
        mobileAppUsers: [],
        departments: [],
      });
    } else {
      const wasLocked = get().isVersionLocked;
      set({ isVersionLocked: false, versionLockInfo: null });
      if (wasLocked && get().isAuthenticated) {
        get().loadRecentPunches();
        get().loadDepartments(true);
        get().startLocationDirectiveListener(true);
      }
    }
  },

  canAccessModule: (moduleKey, minLevel = 'view') => {
    const state = get();
    return evaluateMobileModuleAccess(
      state.rbacPolicy,
      state.user,
      state.approverInfo,
      moduleKey,
      minLevel
    );
  },

  loadDepartments: (force = false) => {
    if (get().isVersionLocked) return;
    const orgId = normalizeOrgId(get().currentOrgId || get().user?.orgId || DEFAULT_ORG_ID);
    if (!force && unsubscribeDepartments && subscribedDepartmentsOrgId === orgId) {
      return;
    }
    if (unsubscribeDepartments) {
      unsubscribeDepartments();
      unsubscribeDepartments = null;
    }
    if (unsubscribeRbacPolicy) {
      unsubscribeRbacPolicy();
      unsubscribeRbacPolicy = null;
    }
    subscribedDepartmentsOrgId = orgId;
    unsubscribeDepartments = leaveService.subscribeToDepartments(orgId, (depts) => {
      const approverInfo = computeApproverRoleInfo(get().user, depts);
      set({ departments: depts, approverInfo });
    });
    unsubscribeRbacPolicy = leaveService.subscribeToRbacPolicy(orgId, (rawPolicy) => {
      set({ rbacPolicy: normalizeMobileRbacPolicy(rawPolicy) });
    });
  },

  startLocationDirectiveListener: (force = false) => {
    if (get().isVersionLocked) return;
    const user = get().user;
    if (!user) return;
    const orgId = normalizeOrgId(get().currentOrgId || user.orgId || DEFAULT_ORG_ID);
    const key = `${orgId}:${user.uid}:${user.rawUserId || ''}`;
    if (!force && unsubscribeLocationDirective && subscribedLocationKey === key) {
      return;
    }
    if (unsubscribeLocationDirective) {
      unsubscribeLocationDirective();
      unsubscribeLocationDirective = null;
    }
    subscribedLocationKey = key;
    unsubscribeLocationDirective = subscribeToUserLocationDirective(orgId, user, (directive) => {
      const cur = get().user;
      if (!cur) return;
      set({
        user: {
          ...cur,
          locationTrackingEnabled: directive.locationTrackingEnabled,
          locationPermissionStatus: directive.locationPermissionStatus,
          lastLocation: directive.lastLocation ?? cur.lastLocation ?? null,
        },
      });
    });
  },

  initialize: async () => {
    set({ isLoading: true });
    try {
      // 1. Fetch available organizations from Cloud Firestore
      const orgs = await authService.fetchAvailableOrganizations();
      const savedOrgId = (await AsyncStorage.getItem(ORG_KEY)) || DEFAULT_ORG_ID;
      const matchedOrg = orgs.find((o) => o.orgId === savedOrgId);

      const currentOrgId = matchedOrg ? matchedOrg.orgId : DEFAULT_ORG_ID;
      const currentOrgName = matchedOrg ? matchedOrg.organizationName : DEFAULT_ORG_NAME;

      // Start live strict version gate subscription for this organization
      if (unsubscribeVersionGate && subscribedVersionOrgId !== currentOrgId) {
        unsubscribeVersionGate();
        unsubscribeVersionGate = null;
      }
      if (!unsubscribeVersionGate) {
        subscribedVersionOrgId = currentOrgId;
        unsubscribeVersionGate = subscribeToVersionGate(currentOrgId, (res) => {
          if (res.isUpdateAvailable && res.updateInfo) {
            disconnectAllStoreListeners();
            set({
              isVersionLocked: true,
              versionLockInfo: { ...res.updateInfo, forceUpdate: true },
              recentPunches: [],
              dailyAttendance: [],
              mobileAppUsers: [],
              departments: [],
              isLoading: false,
            });
          } else if (get().isVersionLocked) {
            set({ isVersionLocked: false, versionLockInfo: null });
            if (get().isAuthenticated) {
              get().loadRecentPunches();
              get().loadDepartments(true);
              get().startLocationDirectiveListener(true);
            }
          }
        });
      }

      // Enforce mandatory latest version gate BEFORE restoring session or connecting to database
      const versionCheck = await checkForAppUpdate(currentOrgId);
      if (versionCheck.isUpdateAvailable && versionCheck.updateInfo) {
        disconnectAllStoreListeners();
        set({
          currentOrgId,
          currentOrgName,
          availableOrganizations: orgs,
          isVersionLocked: true,
          versionLockInfo: { ...versionCheck.updateInfo, forceUpdate: true },
          isLoading: false,
        });
        return;
      }

      // 2. Fetch saved user
      const savedUserStr = await AsyncStorage.getItem(AUTH_USER_KEY);
      if (savedUserStr) {
        const savedUser: UserProfile = JSON.parse(savedUserStr);
        const resolvedRole = resolveEffectiveRole(savedUser);

        set({
          user: savedUser,
          isAuthenticated: true,
          activeRole: resolvedRole,
          currentOrgId: savedUser.orgId || currentOrgId,
          currentOrgName: savedUser.orgName || currentOrgName,
          availableOrganizations: orgs,
          isLoading: false,
        });

        // Load recent attendance punches, department approver assignments & location tracking directive
        get().loadRecentPunches();
        get().loadDepartments(true);
        get().startLocationDirectiveListener(true);
        return;
      }

      set({
        user: null,
        isAuthenticated: false,
        activeRole: 'employee',
        currentOrgId,
        currentOrgName,
        availableOrganizations: orgs,
        isLoading: false,
      });
    } catch {
      set({ isLoading: false });
    }
  },

  loadAvailableOrganizations: async () => {
    try {
      const orgs = await authService.fetchAvailableOrganizations();
      set({ availableOrganizations: orgs });
    } catch {
      // Ignore
    }
  },

  lookupTerminalEmployee: async (orgId: string, fingerprintId: string) => {
    return await authService.lookupEmployeeByFingerprintId(orgId, fingerprintId);
  },

  loadRecentPunches: async () => {
    const user = get().user;
    if (!user) return;
    const orgId = normalizeOrgId(get().currentOrgId || user.orgId || DEFAULT_ORG_ID);
    set({ syncError: null });

    try {
      const userId =
        getUserBiometricId(user) ||
        (isManagerOrAdminUser(user) ? 'admin' : user.uid.replace('emp_', ''));

      const [punches, shiftConfig, holidays, employeeShiftMap] = await Promise.all([
        authService.fetchRecentPunches(orgId, userId, { throwOnError: true }),
        authService.fetchOrgShiftConfig(orgId, userId),
        authService.fetchOrgHolidays(orgId),
        userId === 'admin' ? authService.fetchEmployeeShiftMap(orgId) : Promise.resolve(undefined),
      ]);
      const dailySummaries = authService.buildDailyAttendanceSummary(
        punches,
        userId,
        shiftConfig,
        holidays,
        employeeShiftMap
      );
      set({ recentPunches: punches, dailyAttendance: dailySummaries, workingShift: shiftConfig, syncError: null });
    } catch (err: any) {
      console.warn('[useAuthStore] loadRecentPunches error:', err);
      set({
        syncError: err?.message || 'Unable to sync attendance records from Firestore.',
      });
    }
  },

  switchOrganization: async (orgId: string, orgName?: string) => {
    const cleanOrgId = normalizeOrgId(orgId);
    const name =
      orgName ||
      get().availableOrganizations.find((o) => o.orgId === cleanOrgId)?.organizationName ||
      cleanOrgId;
    if (unsubscribeMobileUsers) {
      unsubscribeMobileUsers();
      unsubscribeMobileUsers = null;
      subscribedMobileUsersOrgId = null;
    }
    await AsyncStorage.setItem(ORG_KEY, cleanOrgId);
    set({
      currentOrgId: cleanOrgId,
      currentOrgName: name,
      recentPunches: [],
      dailyAttendance: [],
      mobileAppUsers: [],
      departments: [],
      approverInfo: { isApprover: false, stage1Departments: [], stage2Departments: [] },
      syncError: null,
    });
    get().loadRecentPunches();
    get().loadDepartments(true);
    get().startLocationDirectiveListener(true);
  },

  verifyOrg: async (orgId: string) => {
    return await authService.verifyOrganization(orgId);
  },

  login: async (identifier, password, orgId) => {
    set({ isLoading: true, error: null, syncError: null });
    const targetOrg = normalizeOrgId(orgId || get().currentOrgId || DEFAULT_ORG_ID);

    try {
      const user = await authService.signIn(identifier, password, targetOrg);
      await AsyncStorage.setItem(AUTH_USER_KEY, JSON.stringify(user));
      await AsyncStorage.setItem(ORG_KEY, targetOrg);

      const resolvedRole = resolveEffectiveRole(user);

      set({
        user,
        isAuthenticated: true,
        activeRole: resolvedRole,
        currentOrgId: targetOrg,
        currentOrgName: user.orgName || DEFAULT_ORG_NAME,
        isLoading: false,
      });

      // Load attendance punches, department approver assignments & location tracking directive
      get().loadRecentPunches();
      get().loadDepartments(true);
      get().startLocationDirectiveListener(true);
    } catch (err: any) {
      set({ isLoading: false, error: err.message || 'Login failed' });
      throw err;
    }
  },

  signup: async (
    email,
    password,
    fullName,
    fingerprintId,
    role,
    department,
    designation,
    orgId
  ) => {
    set({ isLoading: true, error: null, syncError: null });
    const targetOrg = normalizeOrgId(orgId || get().currentOrgId || DEFAULT_ORG_ID);

    try {
      const user = await authService.signUp(
        email,
        password,
        fullName,
        fingerprintId,
        role,
        department,
        designation,
        targetOrg
      );
      await AsyncStorage.setItem(AUTH_USER_KEY, JSON.stringify(user));
      await AsyncStorage.setItem(ORG_KEY, targetOrg);

      const resolvedRole = resolveEffectiveRole(user);

      set({
        user,
        isAuthenticated: true,
        activeRole: resolvedRole,
        currentOrgId: targetOrg,
        currentOrgName: user.orgName || DEFAULT_ORG_NAME,
        isLoading: false,
      });

      // Load attendance punches & location tracking directive for the linked fingerprintId
      get().loadRecentPunches();
      get().startLocationDirectiveListener(true);
    } catch (err: any) {
      set({ isLoading: false, error: err.message || 'Signup failed' });
      throw err;
    }
  },

  logout: async () => {
    try {
      await Promise.race([
        authService.signOutUser().catch((err) => {
          console.warn('[Auth] signOutUser error:', err);
        }),
        new Promise((resolve) => setTimeout(resolve, 800)),
      ]);
    } catch {
      // Ignore
    }

    try {
      await AsyncStorage.removeItem(AUTH_USER_KEY);
    } catch (err) {
      console.warn('[Auth] removeItem error:', err);
    }

    if (unsubscribeMobileUsers) {
      unsubscribeMobileUsers();
      unsubscribeMobileUsers = null;
      subscribedMobileUsersOrgId = null;
    }
    if (unsubscribeDepartments) {
      unsubscribeDepartments();
      unsubscribeDepartments = null;
      subscribedDepartmentsOrgId = null;
    }
    if (unsubscribeRbacPolicy) {
      unsubscribeRbacPolicy();
      unsubscribeRbacPolicy = null;
    }
    if (unsubscribeLocationDirective) {
      unsubscribeLocationDirective();
      unsubscribeLocationDirective = null;
      subscribedLocationKey = null;
    }
    await stopAllLocationTracking().catch(() => {});

    set({
      user: null,
      isAuthenticated: false,
      activeRole: 'employee',
      recentPunches: [],
      dailyAttendance: [],
      mobileAppUsers: [],
      departments: [],
      approverInfo: { isApprover: false, stage1Departments: [], stage2Departments: [] },
      rbacPolicy: DEFAULT_RBAC_POLICY,
      isLoading: false,
      error: null,
      syncError: null,
    });
  },

  switchRole: (role) => {
    const current = get().user;
    if (current) {
      if (isManagerOrAdminUser(current)) {
        // Admin user is strictly locked to Manager view
        set({ activeRole: 'manager' });
        return;
      }
      // Regular staff members cannot elevate themselves to manager
      if (role === 'manager' && current.role !== 'manager') {
        return;
      }
      const updated: UserProfile = { ...current, role };
      AsyncStorage.setItem(AUTH_USER_KEY, JSON.stringify(updated));
      set({ user: updated, activeRole: role });
    } else {
      set({ activeRole: role });
    }
  },

  loadMobileAppUsers: async (force = false) => {
    const orgId = normalizeOrgId(get().currentOrgId || DEFAULT_ORG_ID);
    if (!force && unsubscribeMobileUsers && subscribedMobileUsersOrgId === orgId) {
      return;
    }
    if (unsubscribeMobileUsers) {
      unsubscribeMobileUsers();
      unsubscribeMobileUsers = null;
      subscribedMobileUsersOrgId = null;
    }
    try {
      subscribedMobileUsersOrgId = orgId;
      unsubscribeMobileUsers = authService.subscribeToMobileAppUsers(orgId, (users) => {
        if (normalizeOrgId(get().currentOrgId || DEFAULT_ORG_ID) === orgId) {
          set({ mobileAppUsers: users });
        }
      });
    } catch {
      subscribedMobileUsersOrgId = null;
    }
  },

  setEmployeeMobileAccess: async (employeeId, enabled, pin, role, details) => {
    const orgId = get().currentOrgId || DEFAULT_ORG_ID;
    await authService.setEmployeeMobileAccess(orgId, employeeId, enabled, pin, role, details);
  },

  setEmployeePin: async (employeeId, pin) => {
    const orgId = get().currentOrgId || DEFAULT_ORG_ID;
    await authService.setEmployeePin(orgId, employeeId, pin);
  },

  updateEmployeeMobileDetails: async (employeeId, updates) => {
    const orgId = get().currentOrgId || DEFAULT_ORG_ID;
    await authService.updateEmployeeMobileDetails(orgId, employeeId, updates);
  },

  updateMobileAppUser: async (uid, updates) => {
    const orgId = get().currentOrgId || DEFAULT_ORG_ID;
    await authService.updateMobileAppUser(orgId, uid, updates);
  },

  deleteMobileAppUser: async (uid) => {
    const orgId = get().currentOrgId || DEFAULT_ORG_ID;
    await authService.deleteMobileAppUser(orgId, uid);
    set((state) => ({
      mobileAppUsers: state.mobileAppUsers.filter((u) => u.userId !== uid && u.rawUserId !== uid),
    }));
  },

  clearError: () => set({ error: null }),
}));
