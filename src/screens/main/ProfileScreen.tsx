import React, { useEffect, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  Image,
  Pressable,
  Modal,
  ActivityIndicator,
  Platform,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  User,
  Shield,
  LogOut,
  Mail,
  Building,
  Building2,
  CheckCircle2,
  Users,
  PlayCircle,
  ChevronRight,
  RefreshCw,
  HardDrive,
  DownloadCloud,
  FolderDown,
  ExternalLink,
  MapPin,
} from 'lucide-react-native';
import { useShallow } from 'zustand/react/shallow';
import { useTheme } from '../../theme/ThemeContext';
import { useAuthStore } from '../../store/useAuthStore';
import { CustomButton } from '../../components/CustomButton';
import { triggerHaptic } from '../../utils/haptics';
import { isManagerOrAdminUser } from '../../utils/userUtils';
import { AppUpdateInfo } from '../../types';
import {
  checkForAppUpdate,
  oneClickUpdate,
  openReleasesFolder,
  CURRENT_APP_VERSION,
  CURRENT_VERSION_CODE,
} from '../../services/updateService';
import { AppUpdateModal } from '../../components/AppUpdateModal';
import {
  getLocationTrackingRuntimeState,
  LiveTrackingRuntimeState,
  requestBackgroundAccessManually,
  subscribeLocationTrackingState,
} from '../../services/locationTrackingService';

export const ProfileScreen: React.FC<{ navigation?: any }> = ({ navigation }) => {
  const insets = useSafeAreaInsets();
  const { colors, typography, borderRadius, colorSchemeMode, setColorSchemeMode, elevation } =
    useTheme();
  const {
    user,
    logout,
    currentOrgId,
    currentOrgName,
    rbacPolicy,
    requestReplayIntro,
  } = useAuthStore(
    useShallow((s) => ({
      user: s.user,
      logout: s.logout,
      currentOrgId: s.currentOrgId,
      currentOrgName: s.currentOrgName,
      rbacPolicy: s.rbacPolicy,
      requestReplayIntro: s.requestReplayIntro,
    }))
  );
  void rbacPolicy;
  const [showSignOutConfirm, setShowSignOutConfirm] = useState(false);
  const [trackingState, setTrackingState] = useState<LiveTrackingRuntimeState>(() =>
    getLocationTrackingRuntimeState()
  );

  useEffect(() => {
    return subscribeLocationTrackingState(setTrackingState);
  }, []);

  // App Update states
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [oneClickUpdating, setOneClickUpdating] = useState(false);
  const [updateInfo, setUpdateInfo] = useState<AppUpdateInfo | null>(null);
  const [showUpdateModal, setShowUpdateModal] = useState(false);
  const [updateStatusMsg, setUpdateStatusMsg] = useState<{
    type: 'latest' | 'available' | 'error';
    text: string;
  } | null>(null);

  const isManager = isManagerOrAdminUser(user);
  const targetOrg = currentOrgId || user?.orgId;

  const handleOneClickUpdate = async () => {
    triggerHaptic.medium();
    setOneClickUpdating(true);
    setUpdateStatusMsg(null);
    try {
      const res = await oneClickUpdate(targetOrg, (progress, written, total) => {
      const mb = (written / (1024 * 1024)).toFixed(1);
      const totalMb = total > 0 ? (total / (1024 * 1024)).toFixed(1) : '?';
      setUpdateStatusMsg({
        type: 'latest',
        text: `Downloading APK: ${mb}MB / ${totalMb}MB (${Math.round(progress * 100)}%)...`,
      });
    });
      triggerHaptic.success();
      setUpdateStatusMsg({
        type: 'latest',
        text: res.message,
      });
    } catch (err: any) {
      triggerHaptic.error();
      setUpdateStatusMsg({
        type: 'error',
        text: err?.message || 'Unable to update from AttendanceApp_Releases.',
      });
    } finally {
      setOneClickUpdating(false);
    }
  };

  const handleCheckUpdate = async () => {
    triggerHaptic.selection();
    setCheckingUpdate(true);
    setUpdateStatusMsg(null);
    try {
      const res = await checkForAppUpdate(currentOrgId || user?.orgId);
      setCheckingUpdate(false);
      if (res.isUpdateAvailable && res.updateInfo) {
        setUpdateInfo(res.updateInfo);
        setShowUpdateModal(true);
        triggerHaptic.success();
      } else if (res.error) {
        setUpdateStatusMsg({ type: 'error', text: res.error });
        triggerHaptic.error();
      } else {
        setUpdateStatusMsg({
          type: 'latest',
          text: `You are running the latest version (v${CURRENT_APP_VERSION} Build ${CURRENT_VERSION_CODE}).`,
        });
        triggerHaptic.success();
      }
    } catch (err: any) {
      setCheckingUpdate(false);
      setUpdateStatusMsg({
        type: 'error',
        text: err?.message || 'Failed to check for updates.',
      });
      triggerHaptic.error();
    }
  };

  const handleSignOut = () => {
    triggerHaptic.medium();
    setShowSignOutConfirm(true);
  };

  const confirmSignOut = async () => {
    triggerHaptic.selection();
    setShowSignOutConfirm(false);
    await logout();
  };

  return (
    <View
      style={[
        styles.container,
        {
          backgroundColor: colors.background,
          paddingTop: Math.max(insets.top, 16) + 12,
        },
      ]}
    >
      <ScrollView contentContainerStyle={{ paddingBottom: insets.bottom + 100 }}>
        {/* Profile Card Header */}
        <View
          style={[
            styles.profileCard,
            {
              backgroundColor: colors.card,
              borderColor: colors.border,
              borderRadius: borderRadius.xl,
            },
          ]}
        >
          {user?.avatarUrl ? (
            <Image source={{ uri: user.avatarUrl }} style={styles.largeAvatar} />
          ) : (
            <View style={[styles.largeAvatarFallback, { backgroundColor: colors.primary }]}>
              <Text style={styles.largeAvatarText}>{user?.fullName?.charAt(0) || 'U'}</Text>
            </View>
          )}

          <Text style={[typography.h2, { color: colors.textPrimary, marginTop: 12 }]}>
            {user?.fullName}
          </Text>

          <View style={styles.metaRow}>
            <Mail size={13} color={colors.textSecondary} />
            <Text style={[typography.body2, { color: colors.textSecondary }]}>
              {user?.email}
            </Text>
          </View>

          <View style={styles.metaRow}>
            <Building size={13} color={colors.textSecondary} />
            <Text style={[typography.caption, { color: colors.textSecondary }]}>
              {user?.department} • {user?.designation}
            </Text>
          </View>

          {/* Current Role Indicator Badge */}
          <View
            style={[
              styles.currentRoleBadge,
              {
                backgroundColor:
                  isManager ? colors.primaryLight : colors.secondary,
                borderRadius: borderRadius.full,
              },
            ]}
          >
            {isManager ? (
              <Shield size={13} color="#FFFFFF" />
            ) : (
              <User size={13} color="#FFFFFF" />
            )}
            <Text style={[typography.caption, { color: '#FFFFFF', fontWeight: '700' }]}>
              {isManager ? 'ROLE: SUPERVISOR / MANAGER' : 'ROLE: STAFF MEMBER'}
            </Text>
          </View>
        </View>

        {/* Organization & Cloud Sync Section */}
        <View
          style={[
            styles.orgDetailCard,
            {
              backgroundColor: colors.card,
              borderColor: colors.border,
              borderRadius: borderRadius.lg,
            },
          ]}
        >
          <View style={styles.orgHeaderRow}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Building2 size={18} color={colors.primary} />
              <Text style={[typography.subtitle1, { color: colors.textPrimary }]}>
                Organization Partition
              </Text>
            </View>
            <View
              style={[
                styles.cloudActivePill,
                { backgroundColor: colors.successBg, borderRadius: borderRadius.full },
              ]}
            >
              <CheckCircle2 size={11} color={colors.success} />
              <Text style={[typography.caption, { color: colors.success, fontWeight: '700', fontSize: 10 }]}>
                Cloud Synced
              </Text>
            </View>
          </View>

          <View style={styles.orgInfoGrid}>
            <View style={styles.orgInfoItem}>
              <Text style={[typography.caption, { color: colors.textSecondary }]}>Organization</Text>
              <Text style={[typography.subtitle2, { color: colors.textPrimary }]}>
                {user?.orgName || currentOrgName || 'DS Office Lunugamwehera'}
              </Text>
            </View>

            <View style={styles.orgInfoItem}>
              <Text style={[typography.caption, { color: colors.textSecondary }]}>Partition ID</Text>
              <Text style={[typography.caption, { color: colors.primary, fontWeight: '700' }]}>
                {user?.orgId || currentOrgId}
              </Text>
            </View>

            {(user?.fingerprintId || user?.fingerprint_id || user?.rawUserId || user?.employeeServiceId) && (
              <View style={styles.orgInfoItem}>
                <Text style={[typography.caption, { color: colors.textSecondary }]}>Biometric Fingerprint ID</Text>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  <Text style={[typography.subtitle2, { color: colors.primary, fontWeight: '700' }]}>
                    #{user.fingerprintId || user.fingerprint_id || user.rawUserId}
                  </Text>
                  {user.attendanceLinked && (
                    <Text style={[typography.caption, { color: colors.success, fontWeight: '600', fontSize: 10 }]}>
                      • Attendance Linked ✓
                    </Text>
                  )}
                </View>
                {user.employeeServiceId && (
                  <Text style={[typography.caption, { color: colors.textTertiary, fontSize: 11 }]}>
                    Service ID: {user.employeeServiceId}
                  </Text>
                )}
              </View>
            )}

            <View style={styles.orgInfoItem}>
              <Text style={[typography.caption, { color: colors.textSecondary }]}>Cloud Project</Text>
              <Text style={[typography.caption, { color: colors.textTertiary }]}>
                officeattendancesystem-ddae3
              </Text>
            </View>
          </View>
        </View>

        {/* Management Access (Only visible to Managers & Administrators) */}
        {isManager && (
          <View style={styles.section}>
            <Text style={[typography.subtitle1, { color: colors.textPrimary, marginBottom: 8 }]}>
              Management Access
            </Text>
            <View style={{ gap: 10 }}>
              <View
                style={[
                  styles.roleToggleBtn,
                  {
                    backgroundColor: colors.primary,
                    borderColor: colors.primary,
                    borderRadius: borderRadius.md,
                    width: '100%',
                  },
                ]}
              >
                <Shield size={16} color="#FFFFFF" />
                <Text
                  style={[
                    typography.subtitle2,
                    { color: '#FFFFFF', fontWeight: '700' },
                  ]}
                >
                  Supervisor Account • Approvals & Management Access
                </Text>
              </View>

              {/* Quick shortcut to Mobile App User Management */}
              <Pressable
                onPress={() => {
                  triggerHaptic.selection();
                  if (navigation) {
                    navigation.navigate('Approvals', { initialTab: 'users' });
                  }
                }}
                style={[
                  styles.adminShortcutBtn,
                  {
                    backgroundColor: colors.surfaceSubtle,
                    borderColor: colors.border,
                    borderRadius: borderRadius.md,
                  },
                ]}
              >
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                  <View
                    style={[
                      styles.adminShortcutIcon,
                      {
                        backgroundColor: colors.primaryLight + '20',
                        borderRadius: borderRadius.sm,
                      },
                    ]}
                  >
                    <Users size={18} color={colors.primaryLight} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text
                      style={[
                        typography.subtitle2,
                        { color: colors.textPrimary, fontWeight: '700' },
                      ]}
                    >
                      Manage Employees & Mobile Access
                    </Text>
                    <Text
                      style={[
                        typography.caption,
                        { color: colors.textSecondary },
                      ]}
                    >
                      View all staff, enable mobile login, set PINs, or edit roles
                    </Text>
                  </View>
                  <ChevronRight size={18} color={colors.textTertiary} />
                </View>
              </Pressable>
            </View>
          </View>
        )}

        {/* Theme Appearance */}
        <View style={styles.section}>
          <Text style={[typography.subtitle1, { color: colors.textPrimary, marginBottom: 8 }]}>
            Theme & Appearance
          </Text>
          <View style={styles.themeToggleRow}>
            {(['system', 'light', 'dark'] as const).map((mode) => {
              const isSelected = colorSchemeMode === mode;
              return (
                <Pressable
                  key={mode}
                  onPress={() => {
                    triggerHaptic.selection();
                    setColorSchemeMode(mode);
                  }}
                  style={[
                    styles.themeModeBtn,
                    {
                      backgroundColor: isSelected ? colors.primary : colors.card,
                      borderColor: colors.border,
                      borderRadius: borderRadius.md,
                    },
                  ]}
                >
                  <Text
                    style={[
                      typography.caption,
                      {
                        color: isSelected ? '#FFFFFF' : colors.textPrimary,
                        fontWeight: '700',
                        textTransform: 'capitalize',
                      },
                    ]}
                  >
                    {mode}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>

        {/* App Updates & Version */}
        <View style={styles.section}>
          <Text style={[typography.subtitle1, { color: colors.textPrimary, marginBottom: 8 }]}>
            App Updates & System
          </Text>

          <View
            style={[
              styles.updateCard,
              {
                backgroundColor: colors.card,
                borderColor: colors.border,
                borderRadius: borderRadius.md,
              },
            ]}
          >
            <View style={styles.updateCardHeader}>
              <View
                style={[
                  styles.updateIconWrap,
                  {
                    backgroundColor: colors.primaryLight + '20',
                    borderRadius: borderRadius.sm,
                  },
                ]}
              >
                <HardDrive size={20} color={colors.primary} />
              </View>

              <View style={{ flex: 1, marginLeft: 10 }}>
                <Text
                  style={[
                    typography.subtitle2,
                    { color: colors.textPrimary, fontWeight: '700' },
                  ]}
                >
                  Attendance Mobile App
                </Text>
                <Text style={[typography.caption, { color: colors.textSecondary }]}>
                  v{CURRENT_APP_VERSION} (Build {CURRENT_VERSION_CODE}) • Google Drive APK
                </Text>
              </View>

              <Pressable
                onPress={handleCheckUpdate}
                disabled={checkingUpdate}
                style={[
                  styles.checkUpdateBtn,
                  {
                    backgroundColor: colors.primary,
                    borderRadius: borderRadius.sm,
                    opacity: checkingUpdate ? 0.7 : 1,
                  },
                ]}
              >
                {checkingUpdate ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <>
                    <RefreshCw size={13} color="#FFFFFF" />
                    <Text style={[typography.caption, { color: '#FFFFFF', fontWeight: '700' }]}>
                      Check
                    </Text>
                  </>
                )}
              </Pressable>
            </View>

            {/* One-Click Update Button from Google Drive AttendanceApp_Releases */}
            <Pressable
              onPress={handleOneClickUpdate}
              disabled={oneClickUpdating}
              style={[
                styles.oneClickUpdateBtn,
                {
                  backgroundColor: colors.primary,
                  borderRadius: borderRadius.sm,
                  opacity: oneClickUpdating ? 0.7 : 1,
                  ...elevation.sm,
                  shadowColor: colors.primary,
                },
              ]}
            >
              {oneClickUpdating ? (
                <ActivityIndicator size="small" color="#FFFFFF" />
              ) : (
                <>
                  <DownloadCloud size={16} color="#FFFFFF" strokeWidth={2.5} />
                  <Text style={[typography.subtitle2, { color: '#FFFFFF', fontWeight: '700' }]}>
                    One-Click Update (AttendanceApp_Releases)
                  </Text>
                </>
              )}
            </Pressable>

            {/* Quick Link to Browse AttendanceApp_Releases in Google Drive */}
            <Pressable
              onPress={() => openReleasesFolder()}
              style={[
                styles.driveFolderLinkBtn,
                {
                  backgroundColor: colors.surfaceSubtle,
                  borderColor: colors.border,
                  borderRadius: borderRadius.sm,
                },
              ]}
            >
              <FolderDown size={14} color={colors.textSecondary} />
              <Text
                style={[
                  typography.caption,
                  { color: colors.textSecondary, fontWeight: '600', flex: 1 },
                ]}
              >
                Browse AttendanceApp_Releases Folder
              </Text>
              <ExternalLink size={12} color={colors.textTertiary} />
            </Pressable>

            {updateStatusMsg && (
              <View
                style={[
                  styles.updateStatusBanner,
                  {
                    backgroundColor:
                      updateStatusMsg.type === 'latest'
                        ? colors.primaryLight + '15'
                        : colors.dangerBg,
                    borderColor:
                      updateStatusMsg.type === 'latest' ? colors.primary : colors.danger,
                    borderRadius: borderRadius.xs,
                  },
                ]}
              >
                <CheckCircle2
                  size={14}
                  color={updateStatusMsg.type === 'latest' ? colors.primary : colors.danger}
                />
                <Text
                  style={[
                    typography.caption,
                    {
                      color:
                        updateStatusMsg.type === 'latest' ? colors.primary : colors.danger,
                      fontWeight: '600',
                      flex: 1,
                    },
                  ]}
                >
                  {updateStatusMsg.text}
                </Text>
              </View>
            )}

            {/* SECURITY: publishing updates from the app was removed; use scripts/publish-app-update.js (Admin SDK). */}
          </View>
        </View>

        {/* Work Location Tracking Status (Managed by Web Admin) */}
        <View style={styles.section}>
          <View
            style={[
              styles.updateCard,
              {
                backgroundColor: colors.card,
                borderColor: trackingState.adminEnabled ? colors.primary + '55' : colors.border,
                borderRadius: borderRadius.md,
              },
            ]}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <View
                style={{
                  width: 36,
                  height: 36,
                  borderRadius: 18,
                  backgroundColor: trackingState.adminEnabled
                    ? colors.primary + '18'
                    : colors.surfaceSubtle,
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <MapPin
                  size={18}
                  color={trackingState.adminEnabled ? colors.primary : colors.textSecondary}
                />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={[typography.bodyBold, { color: colors.textPrimary }]}>
                  Work Location Tracking
                </Text>
                <Text style={[typography.caption, { color: colors.textSecondary, marginTop: 2 }]}>
                  {trackingState.adminEnabled
                    ? trackingState.permissionStatus === 'granted_background'
                      ? 'Active (Background + Foreground GPS)'
                      : trackingState.permissionStatus === 'granted_foreground'
                      ? 'Active while app is open (Foreground GPS)'
                      : trackingState.permissionStatus === 'services_disabled'
                      ? 'Enabled by Admin — Device GPS is turned off'
                      : 'Enabled by Admin — Location permission required'
                    : 'Disabled by Administrator for your account'}
                </Text>
              </View>
              <View
                style={{
                  paddingHorizontal: 10,
                  paddingVertical: 4,
                  borderRadius: 999,
                  backgroundColor: trackingState.adminEnabled
                    ? trackingState.isTrackingActive
                      ? '#DCFCE7'
                      : '#FEF3C7'
                    : colors.surfaceSubtle,
                }}
              >
                <Text
                  style={{
                    fontSize: 11,
                    fontWeight: '700',
                    color: trackingState.adminEnabled
                      ? trackingState.isTrackingActive
                        ? '#15803D'
                        : '#B45309'
                      : colors.textSecondary,
                  }}
                >
                  {trackingState.adminEnabled
                    ? trackingState.isTrackingActive
                      ? 'ON'
                      : 'NEEDS GPS'
                    : 'OFF'}
                </Text>
              </View>
            </View>

            {trackingState.adminEnabled && trackingState.lastLocation && (
              <Text
                style={[
                  typography.caption,
                  { color: colors.textSecondary, marginTop: 8 },
                ]}
              >
                Last synced:{' '}
                {new Date(trackingState.lastLocation.updatedAt).toLocaleTimeString()} •{' '}
                {trackingState.lastLocation.lat.toFixed(5)},{' '}
                {trackingState.lastLocation.lng.toFixed(5)}
                {trackingState.lastLocation.accuracy
                  ? ` (±${trackingState.lastLocation.accuracy}m)`
                  : ''}
              </Text>
            )}

            {trackingState.adminEnabled &&
              Platform.OS !== 'web' &&
              trackingState.permissionStatus !== 'granted_background' && (
                <View style={{ marginTop: 10 }}>
                  <CustomButton
                    title="Allow Background Location Access"
                    variant="outline"
                    onPress={() => {
                      triggerHaptic.selection();
                      requestBackgroundAccessManually().catch(() => {});
                    }}
                  />
                </View>
              )}
          </View>
        </View>

        {/* Replay App Intro Video */}
        <View style={styles.section}>
          <CustomButton
            title="Watch App Intro Video"
            variant="outline"
            icon={<PlayCircle size={16} color={colors.primary} />}
            onPress={() => {
              triggerHaptic.selection();
              requestReplayIntro();
            }}
          />
        </View>

        {/* Sign Out */}
        <View style={styles.section}>
          <CustomButton
            title="Sign Out"
            variant="danger"
            icon={<LogOut size={16} color="#FFFFFF" />}
            onPress={handleSignOut}
          />
        </View>
      </ScrollView>

      {/* Cross-Platform Sign Out Confirmation Modal */}
      <Modal
        visible={showSignOutConfirm}
        transparent
        animationType="fade"
        onRequestClose={() => setShowSignOutConfirm(false)}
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
                onPress={() => setShowSignOutConfirm(false)}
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
                onPress={confirmSignOut}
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

      {/* App Update Download Modal */}
      <AppUpdateModal
        visible={showUpdateModal}
        updateInfo={updateInfo}
        onClose={() => setShowUpdateModal(false)}
      />
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    paddingHorizontal: 18,
    width: '100%',
    maxWidth: 680,
    alignSelf: 'center',
  },
  profileCard: {
    alignItems: 'center',
    padding: 24,
    borderWidth: 1,
    marginBottom: 24,
  },
  largeAvatar: {
    width: 80,
    height: 80,
    borderRadius: 40,
  },
  largeAvatarFallback: {
    width: 80,
    height: 80,
    borderRadius: 40,
    alignItems: 'center',
    justifyContent: 'center',
  },
  largeAvatarText: {
    color: '#FFFFFF',
    fontWeight: '800',
    fontSize: 32,
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 4,
  },
  currentRoleBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 6,
    marginTop: 14,
  },
  section: {
    marginBottom: 24,
  },
  roleToggleBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 12,
    borderWidth: 1,
  },
  personaRow: {
    flexDirection: 'row',
    gap: 12,
  },
  personaBtn: {
    flex: 1,
    padding: 12,
    gap: 2,
  },
  themeToggleRow: {
    flexDirection: 'row',
    gap: 10,
  },
  themeModeBtn: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 10,
    borderWidth: 1,
  },
  orgDetailCard: {
    padding: 16,
    borderWidth: 1,
    marginBottom: 24,
  },
  orgHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  cloudActivePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  orgInfoGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 12,
  },
  orgInfoItem: {
    minWidth: '45%',
    flex: 1,
    gap: 2,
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
  adminShortcutBtn: {
    padding: 12,
    borderWidth: 1,
  },
  adminShortcutIcon: {
    width: 36,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
  },
  updateCard: {
    padding: 16,
    borderWidth: 1,
    gap: 12,
  },
  updateCardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  updateIconWrap: {
    width: 36,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkUpdateBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  oneClickUpdateBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 12,
    paddingHorizontal: 16,
    marginTop: 2,
  },
  driveFolderLinkBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 9,
    paddingHorizontal: 12,
    borderWidth: 1,
  },
  updateStatusBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    padding: 8,
    borderWidth: 1,
  },
  publishUpdateBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 10,
    borderWidth: 1,
    marginTop: 4,
  },
});
