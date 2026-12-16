import React from 'react';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { Platform, View, StyleSheet } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  LayoutDashboard,
  CalendarPlus,
  History,
  Users,
  ShieldCheck,
  User,
} from 'lucide-react-native';
import { DashboardScreen } from '../screens/main/DashboardScreen';
import { ApplyLeaveScreen } from '../screens/main/ApplyLeaveScreen';
import { LeaveHistoryScreen } from '../screens/main/LeaveHistoryScreen';
import { TeamCalendarScreen } from '../screens/main/TeamCalendarScreen';
import { ManagerApprovalsScreen } from '../screens/main/ManagerApprovalsScreen';
import { ProfileScreen } from '../screens/main/ProfileScreen';
import { useShallow } from 'zustand/react/shallow';
import { useTheme } from '../theme/ThemeContext';
import { useAuthStore } from '../store/useAuthStore';
import { triggerHaptic } from '../utils/haptics';
import { useResponsiveLayout } from '../utils/responsive';
import { isManagerOrAdminUser } from '../utils/userUtils';
import {
  ApprovalNotificationProvider,
  useApprovalNotifications,
} from '../components/ApprovalNotificationCenter';

export type MainTabParamList = {
  Dashboard: undefined;
  Apply: undefined;
  Leaves: undefined;
  TeamCalendar: undefined;
  Approvals: { initialTab?: 'approvals' | 'previous' | 'departments' | 'users' } | undefined;
  Profile: undefined;
};

const Tab = createBottomTabNavigator<MainTabParamList>();

const MainTabsInner: React.FC = () => {
  const insets = useSafeAreaInsets();
  const { colors, isDark } = useTheme();
  const { isCompact } = useResponsiveLayout();
  const { actionableCount } = useApprovalNotifications();
  const { activeRole, user, approverInfo, rbacPolicy, canAccessModule } = useAuthStore(
    useShallow((s) => ({
      activeRole: s.activeRole,
      user: s.user,
      approverInfo: s.approverInfo,
      rbacPolicy: s.rbacPolicy,
      canAccessModule: s.canAccessModule,
    }))
  );

  // Re-evaluate whenever rbacPolicy updates from Cloud Firestore
  void rbacPolicy;
  const isUserAdmin = isManagerOrAdminUser(user);
  const canSeeLeaveTabs = canAccessModule('leave_requests', 'view');
  const canSeeDepartmentsTab =
    canAccessModule('departments', 'view') || canAccessModule('employees', 'view');
  const canSeeApprovalsTab =
    canAccessModule('leave_requests', 'manage') ||
    canAccessModule('departments', 'manage') ||
    canAccessModule('mobile_users', 'view') ||
    activeRole === 'manager' ||
    isUserAdmin ||
    approverInfo.isApprover;

  const isIos = Platform.OS === 'ios';

  // Dynamic bottom padding ensuring Android system navigation bar (3-button / gesture) & iOS Home Indicator never overlap tab items
  const bottomInset = insets.bottom;
  const paddingBottom = isIos
    ? (bottomInset > 0 ? bottomInset : 8)
    : Math.max(bottomInset, 12);

  const tabBarHeight = isIos
    ? bottomInset > 0
      ? 58 + bottomInset
      : 66
    : 60 + paddingBottom;

  const renderPillIcon = (IconComp: any, color: string, focused: boolean) => (
    <View
      style={[
        styles.iconPill,
        focused && {
          backgroundColor: isDark ? 'rgba(96, 165, 250, 0.18)' : 'rgba(29, 78, 216, 0.11)',
        },
      ]}
    >
      <IconComp size={isCompact ? 18 : 20} color={color} strokeWidth={focused ? 2.4 : 2} />
    </View>
  );

  return (
    <Tab.Navigator
      safeAreaInsets={{ bottom: insets.bottom }}
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: colors.primary,
        tabBarInactiveTintColor: colors.tabBarInactive,
        tabBarStyle: {
          backgroundColor: isDark ? '#111827' : '#FFFFFF',
          borderTopColor: colors.tabBarBorder,
          height: tabBarHeight,
          paddingBottom: paddingBottom,
          paddingTop: 5,
          paddingHorizontal: isCompact ? 2 : 6,
          position: 'absolute',
          bottom: 0,
          left: 0,
          right: 0,
          borderTopWidth: 1,
          elevation: 12,
          shadowColor: colors.shadowColor,
          shadowOffset: { width: 0, height: -4 },
          shadowOpacity: 0.1,
          shadowRadius: 10,
        },
        tabBarItemStyle: {
          paddingHorizontal: 1,
        },
        tabBarLabelStyle: {
          fontSize: isCompact ? 9.5 : 10.5,
          fontWeight: '700',
          marginTop: 1,
        },
      }}
      screenListeners={{
        tabPress: () => {
          triggerHaptic.selection();
        },
      }}
    >
      <Tab.Screen
        name="Dashboard"
        component={DashboardScreen}
        options={{
          tabBarLabel: 'Home',
          tabBarIcon: ({ color, focused }) => renderPillIcon(LayoutDashboard, color, focused),
        }}
      />

      {canSeeLeaveTabs && (
        <Tab.Screen
          name="Apply"
          component={ApplyLeaveScreen}
          options={{
            tabBarLabel: 'Apply',
            tabBarIcon: ({ color, focused }) => renderPillIcon(CalendarPlus, color, focused),
          }}
        />
      )}

      {canSeeLeaveTabs && (
        <Tab.Screen
          name="Leaves"
          component={LeaveHistoryScreen}
          options={{
            tabBarLabel: isCompact || canSeeApprovalsTab ? 'Leaves' : 'My Leaves',
            tabBarIcon: ({ color, focused }) => renderPillIcon(History, color, focused),
          }}
        />
      )}

      {canSeeDepartmentsTab && (
        <Tab.Screen
          name="TeamCalendar"
          component={TeamCalendarScreen}
          options={{
            tabBarLabel: isCompact || canSeeApprovalsTab ? 'Depts' : 'Departments',
            tabBarIcon: ({ color, focused }) => renderPillIcon(Users, color, focused),
          }}
        />
      )}

      {/* Show Approvals / Pipeline Tab for System Admins, Managers, AND Stage 1/2 Department Approvers */}
      {canSeeApprovalsTab && (
        <Tab.Screen
          name="Approvals"
          component={ManagerApprovalsScreen}
          options={{
            tabBarLabel: isUserAdmin ? 'Pipeline' : 'Approvals',
            tabBarIcon: ({ color, focused }) => renderPillIcon(ShieldCheck, color, focused),
            tabBarBadge: actionableCount > 0 ? actionableCount : undefined,
            tabBarBadgeStyle: {
              backgroundColor: '#EF4444',
              color: '#FFFFFF',
              fontSize: 10,
              fontWeight: '800',
              minWidth: 18,
              height: 18,
              lineHeight: 13,
            },
          }}
        />
      )}

      <Tab.Screen
        name="Profile"
        component={ProfileScreen}
        options={{
          tabBarLabel: 'Profile',
          tabBarIcon: ({ color, focused }) => renderPillIcon(User, color, focused),
        }}
      />
    </Tab.Navigator>
  );
};

export const MainTabNavigator: React.FC = () => (
  <ApprovalNotificationProvider>
    <MainTabsInner />
  </ApprovalNotificationProvider>
);

const styles = StyleSheet.create({
  iconPill: {
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
