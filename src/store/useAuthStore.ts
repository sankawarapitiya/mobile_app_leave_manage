import { create } from 'zustand';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  UserProfile,
  UserRole,
  OrganizationInfo,
  AttendanceRecord,
  DailyAttendanceSummary,
  EmployeeMobileAccess,
} from '../types';
import {
  authService,
  DEFAULT_ORG_ID,
  DEFAULT_ORG_NAME,
  normalizeOrgId,
} from '../services/firebase/authService';
import {
  getUserBiometricId,
  isManagerOrAdminUser,
  resolveEffectiveRole,
} from '../utils/userUtils';

const AUTH_USER_KEY = '@auth_user_profile';
const ORG_KEY = '@auth_selected_org';
let unsubscribeMobileUsers: (() => void) | null = null;
let subscribedMobileUsersOrgId: string | null = null;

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
  mobileAppUsers: EmployeeMobileAccess[];

  initialize: () => Promise<void>;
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
  mobileAppUsers: [],

  initialize: async () => {
    set({ isLoading: true });
    try {
      // 1. Fetch available organizations from Cloud Firestore
      const orgs = await authService.fetchAvailableOrganizations();
      const savedOrgId = (await AsyncStorage.getItem(ORG_KEY)) || DEFAULT_ORG_ID;
      const matchedOrg = orgs.find((o) => o.orgId === savedOrgId);

      const currentOrgId = matchedOrg ? matchedOrg.orgId : DEFAULT_ORG_ID;
      const currentOrgName = matchedOrg ? matchedOrg.organizationName : DEFAULT_ORG_NAME;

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

        // Load recent attendance punches in background
        get().loadRecentPunches();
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

      const [punches, shiftConfig] = await Promise.all([
        authService.fetchRecentPunches(orgId, userId, { throwOnError: true }),
        authService.fetchOrgShiftConfig(orgId),
      ]);
      const dailySummaries = authService.buildDailyAttendanceSummary(punches, userId, shiftConfig);
      set({ recentPunches: punches, dailyAttendance: dailySummaries, syncError: null });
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
      syncError: null,
    });
    get().loadRecentPunches();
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

      // Load attendance punches
      get().loadRecentPunches();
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

      // Load attendance punches for the linked fingerprintId
      get().loadRecentPunches();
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

    set({
      user: null,
      isAuthenticated: false,
      activeRole: 'employee',
      recentPunches: [],
      dailyAttendance: [],
      mobileAppUsers: [],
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
