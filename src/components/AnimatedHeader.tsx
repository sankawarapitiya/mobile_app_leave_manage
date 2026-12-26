import React, { useState } from 'react';
import { View, Text, StyleSheet, Image, Pressable, Modal } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';
import { Moon, Sun, Shield, User, LogOut, Bell } from 'lucide-react-native';
import { useTheme } from '../theme/ThemeContext';
import { useAuthStore } from '../store/useAuthStore';
import { triggerHaptic } from '../utils/haptics';
import { useResponsiveLayout } from '../utils/responsive';
import { isManagerOrAdminUser } from '../utils/userUtils';
import { useApprovalNotifications } from './ApprovalNotificationCenter';

export const AnimatedHeader: React.FC = React.memo(() => {
  const insets = useSafeAreaInsets();
  const { colors, typography, isDark, toggleTheme, borderRadius, elevation } = useTheme();
  const { isCompact, horizontalPadding } = useResponsiveLayout();
  const { totalNotificationCount, canReceiveNotifications, openNotificationModal } =
    useApprovalNotifications();
  const user = useAuthStore((s) => s.user);
  const activeRole = useAuthStore((s) => s.activeRole);
  const logout = useAuthStore((s) => s.logout);
  const currentOrgName = useAuthStore((s) => s.currentOrgName);
  const [showLogoutModal, setShowLogoutModal] = useState(false);

  const getGreeting = () => {
    const hour = new Date().getHours();
    if (hour < 12) return 'Good morning';
    if (hour < 17) return 'Good afternoon';
    return 'Good evening';
  };

  const isUserAdmin = isManagerOrAdminUser(user);
  const showManagerBadge = isUserAdmin || activeRole === 'manager';

  const handleThemeToggle = () => {
    triggerHaptic.selection();
    toggleTheme();
  };

  const handleLogoutPress = () => {
    triggerHaptic.medium();
    setShowLogoutModal(true);
  };

  const handleConfirmLogout = async () => {
    triggerHaptic.selection();
    setShowLogoutModal(false);
    await logout();
  };

  return (
    <View
      style={[
        styles.container,
        {
          paddingTop: Math.max(insets.top, 8) + 6,
          paddingHorizontal: horizontalPadding,
          backgroundColor: colors.background,
          borderBottomColor: colors.border,
        },
      ]}
    >
      <View style={styles.topRow}>
        {/* User Info Left */}
        <View style={styles.userProfile}>
          <View style={styles.avatarWrap}>
            {user?.avatarUrl ? (
              <Image source={{ uri: user.avatarUrl }} style={styles.avatar} />
            ) : (
              <LinearGradient
                colors={isDark ? ['#2563EB', '#4F46E5'] : ['#1D4ED8', '#3B82F6']}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 1 }}
                style={styles.avatarFallback}
              >
                <Text style={styles.avatarInitials}>
                  {user?.fullName?.charAt(0) || 'U'}
                </Text>
              </LinearGradient>
            )}
            <View style={[styles.onlineDot, { borderColor: colors.background }]} />
          </View>

          <View style={styles.nameBlock}>
            <Text style={[typography.caption, { color: colors.textSecondary, fontSize: 11 }]}>
              {getGreeting()},
            </Text>
            <Text
              numberOfLines={1}
              style={[
                typography.h3,
                { color: colors.textPrimary, fontSize: isCompact ? 15 : 17 },
              ]}
            >
              {user?.fullName || 'Colleague'}
            </Text>
            <View
              style={[
                styles.deptBadge,
                {
                  backgroundColor: colors.surfaceSubtle,
                  borderRadius: borderRadius.sm,
                },
              ]}
            >
              <Text
                numberOfLines={1}
                style={[typography.caption, { color: colors.textTertiary, fontSize: 10 }]}
              >
                {user?.department || 'General'} • {user?.designation || 'Staff'}
              </Text>
            </View>
          </View>
        </View>

        {/* Right Controls: Role Badge & Theme Switch */}
        <View style={[styles.controlsRow, { gap: isCompact ? 5 : 7 }]}>
          {/* Role Badge (Locked per user role) */}
          <View
            accessibilityLabel={isUserAdmin ? 'Admin View' : 'Staff View'}
            style={[
              styles.rolePill,
              {
                backgroundColor: showManagerBadge
                  ? isDark
                    ? '#2563EB'
                    : colors.primary
                  : colors.surfaceSubtle,
                borderColor: showManagerBadge ? 'transparent' : colors.border,
                borderRadius: borderRadius.full,
                paddingHorizontal: isCompact ? 8 : 10,
              },
            ]}
          >
            {showManagerBadge ? (
              <Shield size={11} color="#FFFFFF" strokeWidth={2.5} />
            ) : (
              <User size={11} color={colors.textSecondary} strokeWidth={2.5} />
            )}
            <Text
              style={[
                typography.caption,
                {
                  color: showManagerBadge ? '#FFFFFF' : colors.textSecondary,
                  fontWeight: '700',
                  fontSize: 10.5,
                },
              ]}
            >
              {isUserAdmin ? (isCompact ? 'Admin' : 'Admin View') : 'Staff'}
            </Text>
          </View>

          {/* Notification Bell Button (Approvals + Work Cover Requests) */}
          {canReceiveNotifications && (
            <Pressable
              onPress={openNotificationModal}
              accessibilityLabel={`Notifications: ${totalNotificationCount} pending`}
              style={[
                styles.iconBtn,
                {
                  backgroundColor:
                    totalNotificationCount > 0 ? colors.primary + '1C' : colors.surfaceSubtle,
                  borderRadius: borderRadius.full,
                  position: 'relative',
                },
              ]}
            >
              <Bell
                size={16}
                color={totalNotificationCount > 0 ? colors.primary : colors.textSecondary}
              />
              {totalNotificationCount > 0 && (
                <View style={styles.bellBadge}>
                  <Text style={styles.bellBadgeText}>
                    {totalNotificationCount > 9 ? '9+' : totalNotificationCount}
                  </Text>
                </View>
              )}
            </Pressable>
          )}

          {/* Theme Toggle Button */}
          <Pressable
            onPress={handleThemeToggle}
            style={[
              styles.iconBtn,
              {
                backgroundColor: colors.surfaceSubtle,
                borderRadius: borderRadius.full,
              },
            ]}
          >
            {isDark ? (
              <Sun size={17} color={colors.warning} />
            ) : (
              <Moon size={17} color={colors.textSecondary} />
            )}
          </Pressable>

          {/* Quick Logout Button */}
          <Pressable
            onPress={handleLogoutPress}
            style={[
              styles.iconBtn,
              {
                backgroundColor: colors.surfaceSubtle,
                borderRadius: borderRadius.full,
              },
            ]}
          >
            <LogOut size={16} color={colors.danger} />
          </Pressable>
        </View>
      </View>

      {/* Logout Confirmation Modal */}
      <Modal
        visible={showLogoutModal}
        transparent
        animationType="fade"
        onRequestClose={() => setShowLogoutModal(false)}
      >
        <View style={styles.modalOverlay}>
          <View
            style={[
              styles.modalCard,
              {
                backgroundColor: colors.card,
                borderColor: colors.border,
                borderRadius: borderRadius.xl,
                ...elevation.lg,
                shadowColor: colors.shadowColor,
              },
            ]}
          >
            <View
              style={[
                styles.modalIconWrap,
                { backgroundColor: colors.dangerBg, borderRadius: borderRadius.full },
              ]}
            >
              <LogOut size={24} color={colors.danger} />
            </View>

            <Text
              style={[
                typography.h3,
                { color: colors.textPrimary, marginTop: 12, textAlign: 'center' },
              ]}
            >
              Sign Out
            </Text>
            <Text
              style={[
                typography.body2,
                { color: colors.textSecondary, marginTop: 6, textAlign: 'center' },
              ]}
            >
              Are you sure you want to sign out of {user?.orgName || currentOrgName || 'the attendance system'}?
            </Text>

            <View style={styles.modalActionsRow}>
              <Pressable
                onPress={() => setShowLogoutModal(false)}
                style={[
                  styles.modalCancelBtn,
                  {
                    backgroundColor: colors.surfaceSubtle,
                    borderColor: colors.border,
                    borderRadius: borderRadius.md,
                  },
                ]}
              >
                <Text style={[typography.subtitle2, { color: colors.textPrimary }]}>
                  Cancel
                </Text>
              </Pressable>

              <Pressable
                onPress={handleConfirmLogout}
                style={[
                  styles.modalConfirmBtn,
                  {
                    backgroundColor: colors.danger,
                    borderRadius: borderRadius.md,
                  },
                ]}
              >
                <Text style={[typography.subtitle2, { color: '#FFFFFF', fontWeight: '700' }]}>
                  Yes, Sign Out
                </Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
});

AnimatedHeader.displayName = 'AnimatedHeader';

const styles = StyleSheet.create({
  container: {
    paddingHorizontal: 20,
    paddingBottom: 14,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  userProfile: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flex: 1,
    minWidth: 0,
    marginRight: 8,
  },
  avatarWrap: {
    position: 'relative',
  },
  onlineDot: {
    position: 'absolute',
    right: 0,
    bottom: 0,
    width: 11,
    height: 11,
    borderRadius: 6,
    backgroundColor: '#10B981',
    borderWidth: 2,
  },
  avatar: {
    width: 44,
    height: 44,
    borderRadius: 22,
  },
  avatarFallback: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarInitials: {
    color: '#FFFFFF',
    fontWeight: '700',
    fontSize: 16,
  },
  nameBlock: {
    flex: 1,
  },
  deptBadge: {
    alignSelf: 'flex-start',
    paddingHorizontal: 6,
    paddingVertical: 1,
    marginTop: 2,
  },
  controlsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  rolePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderWidth: 1,
  },
  iconBtn: {
    width: 34,
    height: 34,
    alignItems: 'center',
    justifyContent: 'center',
  },
  bellBadge: {
    position: 'absolute',
    top: -2,
    right: -2,
    minWidth: 16,
    height: 16,
    borderRadius: 8,
    backgroundColor: '#EF4444',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 3,
  },
  bellBadgeText: {
    color: '#FFFFFF',
    fontSize: 9.5,
    fontWeight: '800',
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.55)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  modalCard: {
    width: '100%',
    maxWidth: 340,
    padding: 24,
    borderWidth: 1,
    alignItems: 'center',
  },
  modalIconWrap: {
    width: 48,
    height: 48,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalActionsRow: {
    flexDirection: 'row',
    gap: 12,
    marginTop: 20,
    width: '100%',
  },
  modalCancelBtn: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 12,
    borderWidth: 1,
  },
  modalConfirmBtn: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 12,
  },
});
