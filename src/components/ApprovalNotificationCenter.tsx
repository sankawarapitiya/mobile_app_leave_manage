import React, {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useCallback,
} from 'react';
import {
  View,
  Text,
  StyleSheet,
  Pressable,
  Modal,
  ScrollView,
  Platform,
} from 'react-native';
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { useNavigation } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useShallow } from 'zustand/react/shallow';
import { Bell, BellRing, ArrowRight, X, CheckCircle2, Clock } from 'lucide-react-native';
import { useTheme } from '../theme/ThemeContext';
import { useAuthStore } from '../store/useAuthStore';
import { leaveService } from '../services/firebase/leaveService';
import { LeaveRequest } from '../types';
import { canUserActOnLeaveRequest } from '../utils/approvalPermissions';
import { isManagerOrAdminUser } from '../utils/userUtils';
import { triggerHaptic } from '../utils/haptics';

interface ApprovalNotificationContextValue {
  actionableRequests: LeaveRequest[];
  actionableCount: number;
  canReceiveApprovals: boolean;
  openNotificationModal: () => void;
}

const ApprovalNotificationContext = createContext<ApprovalNotificationContextValue>({
  actionableRequests: [],
  actionableCount: 0,
  canReceiveApprovals: false,
  openNotificationModal: () => {},
});

export const useApprovalNotifications = () => useContext(ApprovalNotificationContext);

interface ToastBannerData {
  id: string;
  title: string;
  subtitle: string;
  stageLabel: string;
  isStage2: boolean;
}

function playWebNotificationCue(title: string, body: string) {
  if (Platform.OS !== 'web' || typeof window === 'undefined') return;

  // 1. Soft Web Audio chime (best-effort if user has interacted with page)
  try {
    const AudioCtx = (window as any).AudioContext || (window as any).webkitAudioContext;
    if (AudioCtx) {
      const ctx = new AudioCtx();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(587.33, ctx.currentTime); // D5
      osc.frequency.setValueAtTime(880, ctx.currentTime + 0.11); // A5
      gain.gain.setValueAtTime(0.08, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.35);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.36);
    }
  } catch {
    // Ignore autoplay policy restrictions
  }

  // 2. Browser / OS Desktop Notification API
  try {
    const WebNotif = (window as any).Notification;
    if (WebNotif) {
      if (WebNotif.permission === 'granted') {
        new WebNotif(title, { body });
      } else if (WebNotif.permission === 'default') {
        WebNotif.requestPermission().then((perm: string) => {
          if (perm === 'granted') {
            new WebNotif(title, { body });
          }
        }).catch(() => {});
      }
    }
  } catch {
    // Ignore unsupported environments
  }
}

export const ApprovalNotificationProvider: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => {
  const navigation = useNavigation<any>();
  const insets = useSafeAreaInsets();
  const { colors, typography, borderRadius, elevation, isDark } = useTheme();

  const {
    user,
    isAuthenticated,
    isVersionLocked,
    currentOrgId,
    departments,
    approverInfo,
    rbacPolicy,
    canAccessModule,
    loadDepartments,
  } = useAuthStore(
    useShallow((s) => ({
      user: s.user,
      isAuthenticated: s.isAuthenticated,
      isVersionLocked: s.isVersionLocked,
      currentOrgId: s.currentOrgId,
      departments: s.departments,
      approverInfo: s.approverInfo,
      rbacPolicy: s.rbacPolicy,
      canAccessModule: s.canAccessModule,
      loadDepartments: s.loadDepartments,
    }))
  );

  void rbacPolicy;
  const canManageLeaves = canAccessModule('leave_requests', 'manage');
  const canReceiveApprovals = Boolean(
    isAuthenticated &&
      !isVersionLocked &&
      user &&
      (canManageLeaves || approverInfo.isApprover || isManagerOrAdminUser(user))
  );

  const [orgRequests, setOrgRequests] = useState<LeaveRequest[]>([]);
  const [toast, setToast] = useState<ToastBannerData | null>(null);
  const [modalVisible, setModalVisible] = useState(false);

  const seenKeysRef = useRef<Set<string> | null>(null);
  const activeUserKeyRef = useRef<string>('');
  const hideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const translateY = useSharedValue(-140);

  const targetOrg = user?.orgId || currentOrgId;

  useEffect(() => {
    if (!canReceiveApprovals || !user?.uid) {
      setOrgRequests([]);
      seenKeysRef.current = null;
      activeUserKeyRef.current = '';
      return;
    }

    loadDepartments();
    const unsub = leaveService.subscribeToAllOrgLeaveRequests(targetOrg, (list) => {
      setOrgRequests(list || []);
    });
    return () => {
      unsub();
    };
  }, [canReceiveApprovals, user?.uid, targetOrg, loadDepartments]);

  const actionableRequests = useMemo(() => {
    if (!canReceiveApprovals || !user) return [];
    return orgRequests.filter((req) =>
      canUserActOnLeaveRequest({
        req,
        user,
        departments,
        approverInfo,
        canManageLeaves: canManageLeaves || approverInfo.isApprover,
      })
    );
  }, [canReceiveApprovals, user, orgRequests, departments, approverInfo, canManageLeaves]);

  const dismissToast = useCallback(() => {
    if (hideTimerRef.current) {
      clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
    translateY.value = withTiming(-150, { duration: 220 });
    setTimeout(() => setToast(null), 230);
  }, [translateY]);

  const showBannerToast = useCallback(
    (nextToast: ToastBannerData, durationMs = 7500) => {
      if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
      setToast(nextToast);
      translateY.value = withSpring(0, { damping: 16, stiffness: 210 });
      hideTimerRef.current = setTimeout(() => {
        translateY.value = withTiming(-150, { duration: 240 });
        setTimeout(() => setToast(null), 250);
      }, durationMs);
    },
    [translateY]
  );

  // Detect newly arriving Stage 1 Approval or Stage 2 Confirmation requests in real time
  useEffect(() => {
    if (!canReceiveApprovals || !user?.uid) return;

    const userSessionKey = `${user.uid}__${targetOrg}`;
    if (activeUserKeyRef.current !== userSessionKey) {
      activeUserKeyRef.current = userSessionKey;
      seenKeysRef.current = null;
    }

    const currentKeys = new Set(actionableRequests.map((r) => `${r.id}__${r.status}`));

    // Initial snapshot after login: seed seen keys and notify summary if pending requests await review
    if (seenKeysRef.current === null) {
      if (orgRequests.length === 0 && actionableRequests.length === 0) {
        return; // Wait for initial Firestore snapshot
      }
      seenKeysRef.current = currentKeys;
      if (actionableRequests.length > 0) {
        const latest = actionableRequests[0];
        const isS2 = latest.status === 'awaiting_confirmation';
        triggerHaptic.selection();
        showBannerToast(
          {
            id: `${latest.id}__init`,
            stageLabel:
              actionableRequests.length === 1
                ? isS2
                  ? 'STAGE 2 CONFIRMATION WAITING'
                  : 'STAGE 1 APPROVAL WAITING'
                : `${actionableRequests.length} REQUESTS AWAITING YOUR REVIEW`,
            title:
              actionableRequests.length === 1
                ? `${latest.userName} • ${latest.department}`
                : `Latest: ${latest.userName} (${latest.department})`,
            subtitle: `${latest.leaveTypeName || 'Leave'} • ${latest.totalDays} day(s) (${latest.startDate})`,
            isStage2: isS2,
          },
          6500
        );
      }
      return;
    }

    // Subsequent live snapshots: check for brand-new Stage 1 or newly-forwarded Stage 2 requests!
    const newlyArrived = actionableRequests.filter(
      (r) => !seenKeysRef.current!.has(`${r.id}__${r.status}`)
    );

    // Update seen set to current actionable keys (so if a request transitions pending -> awaiting_confirmation, Stage 2 triggers fresh!)
    seenKeysRef.current = currentKeys;

    if (newlyArrived.length > 0) {
      const newest = newlyArrived[0];
      const isS2 = newest.status === 'awaiting_confirmation';
      const stageHeading = isS2
        ? 'Stage 2 Confirmation Request'
        : 'New Stage 1 Leave Request';
      const bodySummary = `${newest.userName} (${newest.department}) — ${newest.leaveTypeName || 'Leave'} for ${newest.totalDays} day(s) on ${newest.startDate}`;

      triggerHaptic.warning();
      playWebNotificationCue(stageHeading, bodySummary);
      showBannerToast(
        {
          id: `${newest.id}__${newest.status}`,
          stageLabel: isS2 ? '2️⃣ STAGE 2 CONFIRMATION REQUEST' : '1️⃣ NEW LEAVE APPROVAL REQUEST',
          title: `${newest.userName} • ${newest.department}`,
          subtitle: `${newest.leaveTypeName || 'Leave'} • ${newest.totalDays} day(s) (${newest.startDate})`,
          isStage2: isS2,
        },
        8500
      );
    }
  }, [actionableRequests, orgRequests.length, canReceiveApprovals, user?.uid, targetOrg, showBannerToast]);

  // Auto-dismiss banner immediately if the user just approved/confirmed the last request in their queue!
  useEffect(() => {
    if (toast && actionableRequests.length === 0) {
      dismissToast();
    }
  }, [actionableRequests.length, toast, dismissToast]);

  const navigateToApprovalsQueue = useCallback(() => {
    triggerHaptic.selection();
    dismissToast();
    setModalVisible(false);
    try {
      navigation.navigate('Approvals', { initialTab: 'approvals' });
    } catch {
      // Ignore if tab hidden
    }
  }, [navigation, dismissToast]);

  const animatedToastStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: translateY.value }],
  }));

  const contextValue = useMemo<ApprovalNotificationContextValue>(
    () => ({
      actionableRequests,
      actionableCount: actionableRequests.length,
      canReceiveApprovals,
      openNotificationModal: () => {
        triggerHaptic.selection();
        setModalVisible(true);
      },
    }),
    [actionableRequests, canReceiveApprovals]
  );

  return (
    <ApprovalNotificationContext.Provider value={contextValue}>
      <View style={styles.root}>
        {children}

        {/* Slide-Down Real-Time In-App Notification Banner */}
        {toast ? (
          <Animated.View
            style={[
              styles.toastOverlay,
              {
                top: Math.max(insets.top, 8) + 6,
              },
              animatedToastStyle,
            ]}
          >
            <Pressable
              onPress={navigateToApprovalsQueue}
              style={[
                styles.toastCard,
                {
                  backgroundColor: isDark ? '#1E293B' : '#FFFFFF',
                  borderColor: toast.isStage2 ? colors.primary : colors.success,
                  borderRadius: borderRadius.lg,
                  ...elevation.lg,
                  shadowColor: colors.shadowColor,
                },
              ]}
            >
              <View
                style={[
                  styles.toastIconWrap,
                  {
                    backgroundColor: toast.isStage2
                      ? colors.primary + '20'
                      : colors.success + '20',
                    borderRadius: borderRadius.md,
                  },
                ]}
              >
                <BellRing
                  size={20}
                  color={toast.isStage2 ? colors.primary : colors.success}
                />
              </View>

              <View style={{ flex: 1, minWidth: 0 }}>
                <Text
                  numberOfLines={1}
                  style={[
                    typography.caption,
                    {
                      color: toast.isStage2 ? colors.primary : colors.success,
                      fontWeight: '800',
                      fontSize: 10,
                      letterSpacing: 0.3,
                    },
                  ]}
                >
                  {toast.stageLabel}
                </Text>
                <Text
                  numberOfLines={1}
                  style={[typography.subtitle2, { color: colors.textPrimary, fontWeight: '800' }]}
                >
                  {toast.title}
                </Text>
                <Text
                  numberOfLines={1}
                  style={[typography.caption, { color: colors.textSecondary, fontSize: 11 }]}
                >
                  {toast.subtitle}
                </Text>
              </View>

              <View style={styles.toastActions}>
                <View
                  style={[
                    styles.reviewPill,
                    {
                      backgroundColor: toast.isStage2 ? colors.primary : colors.success,
                      borderRadius: borderRadius.full,
                    },
                  ]}
                >
                  <Text style={styles.reviewPillText}>Review</Text>
                  <ArrowRight size={11} color="#FFFFFF" />
                </View>
                <Pressable
                  onPress={(e) => {
                    e.stopPropagation();
                    dismissToast();
                  }}
                  hitSlop={10}
                  style={styles.closeIconBtn}
                >
                  <X size={15} color={colors.textSecondary} />
                </Pressable>
              </View>
            </Pressable>
          </Animated.View>
        ) : null}

        {/* Notification Center Drawer Modal */}
        <Modal
          visible={modalVisible}
          transparent
          animationType="fade"
          onRequestClose={() => setModalVisible(false)}
        >
          <Pressable style={styles.modalBackdrop} onPress={() => setModalVisible(false)}>
            <Pressable
              onPress={(e) => e.stopPropagation()}
              style={[
                styles.modalSheet,
                {
                  backgroundColor: colors.card,
                  borderColor: colors.border,
                  borderRadius: borderRadius.xl,
                },
              ]}
            >
              <View style={[styles.modalHeader, { borderBottomColor: colors.border }]}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <Bell size={18} color={colors.primary} />
                  <Text style={[typography.h3, { color: colors.textPrimary }]}>
                    Approval Notifications ({actionableRequests.length})
                  </Text>
                </View>
                <Pressable onPress={() => setModalVisible(false)} hitSlop={8}>
                  <X size={20} color={colors.textSecondary} />
                </Pressable>
              </View>

              {actionableRequests.length === 0 ? (
                <View style={styles.emptyBox}>
                  <CheckCircle2 size={38} color={colors.success} />
                  <Text style={[typography.subtitle1, { color: colors.textPrimary, marginTop: 10 }]}>
                    All Caught Up!
                  </Text>
                  <Text
                    style={[
                      typography.body2,
                      { color: colors.textSecondary, textAlign: 'center', marginTop: 4 },
                    ]}
                  >
                    You have no pending leave approval or confirmation requests right now.
                  </Text>
                </View>
              ) : (
                <>
                  <ScrollView style={{ maxHeight: 340 }} contentContainerStyle={{ gap: 8, paddingVertical: 6 }}>
                    {actionableRequests.map((req) => {
                      const isS2 = req.status === 'awaiting_confirmation';
                      return (
                        <Pressable
                          key={req.id}
                          onPress={navigateToApprovalsQueue}
                          style={[
                            styles.notifItem,
                            {
                              backgroundColor: colors.surfaceSubtle,
                              borderColor: isS2 ? colors.primary + '55' : colors.success + '55',
                              borderRadius: borderRadius.md,
                            },
                          ]}
                        >
                          <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                              <View
                                style={[
                                  styles.stageTag,
                                  {
                                    backgroundColor: isS2 ? colors.primary : colors.success,
                                    borderRadius: borderRadius.xs,
                                  },
                                ]}
                              >
                                <Text style={styles.stageTagText}>
                                  {isS2 ? 'STAGE 2 CONFIRM' : 'STAGE 1 APPROVE'}
                                </Text>
                              </View>
                              <Text
                                numberOfLines={1}
                                style={[typography.caption, { color: colors.textSecondary, fontWeight: '600' }]}
                              >
                                {req.department}
                              </Text>
                            </View>

                            <Text
                              numberOfLines={1}
                              style={[typography.subtitle2, { color: colors.textPrimary, fontWeight: '800' }]}
                            >
                              {req.userName}
                            </Text>
                            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
                              <Clock size={11} color={colors.textTertiary} />
                              <Text
                                numberOfLines={1}
                                style={[typography.caption, { color: colors.textSecondary }]}
                              >
                                {req.leaveTypeName} • {req.totalDays}d ({req.startDate})
                              </Text>
                            </View>
                          </View>

                          <ArrowRight size={16} color={colors.primary} />
                        </Pressable>
                      );
                    })}
                  </ScrollView>

                  <Pressable
                    onPress={navigateToApprovalsQueue}
                    style={[
                      styles.openQueueBtn,
                      {
                        backgroundColor: colors.primary,
                        borderRadius: borderRadius.md,
                      },
                    ]}
                  >
                    <Text style={[typography.button, { color: '#FFFFFF' }]}>
                      Open Approval Queue ({actionableRequests.length})
                    </Text>
                  </Pressable>
                </>
              )}
            </Pressable>
          </Pressable>
        </Modal>
      </View>
    </ApprovalNotificationContext.Provider>
  );
};

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  toastOverlay: {
    position: 'absolute',
    left: 12,
    right: 12,
    zIndex: 999,
    alignItems: 'center',
  },
  toastCard: {
    width: '100%',
    maxWidth: 460,
    flexDirection: 'row',
    alignItems: 'center',
    padding: 12,
    borderWidth: 1.5,
    gap: 10,
  },
  toastIconWrap: {
    width: 38,
    height: 38,
    alignItems: 'center',
    justifyContent: 'center',
  },
  toastActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  reviewPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 9,
    paddingVertical: 5,
  },
  reviewPillText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '800',
  },
  closeIconBtn: {
    padding: 3,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.58)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 18,
  },
  modalSheet: {
    width: '100%',
    maxWidth: 430,
    borderWidth: 1,
    padding: 18,
    gap: 12,
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingBottom: 12,
    borderBottomWidth: 1,
  },
  emptyBox: {
    alignItems: 'center',
    paddingVertical: 24,
    paddingHorizontal: 12,
  },
  notifItem: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: 11,
    borderWidth: 1,
    gap: 10,
  },
  stageTag: {
    paddingHorizontal: 6,
    paddingVertical: 1.5,
  },
  stageTagText: {
    color: '#FFFFFF',
    fontSize: 9.5,
    fontWeight: '800',
  },
  openQueueBtn: {
    paddingVertical: 12,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 4,
  },
});
