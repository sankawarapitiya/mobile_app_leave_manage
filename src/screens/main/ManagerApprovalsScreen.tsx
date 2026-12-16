import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  ScrollView,
  RefreshControl,
  Alert,
  Pressable,
  TextInput,
  Modal,
  Platform,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  ShieldCheck,
  CheckCircle2,
  AlertTriangle,
  Users,
  Sparkles,
  History,
  Building2,
  Plus,
  Edit3,
  Trash2,
  X,
} from 'lucide-react-native';
import { useShallow } from 'zustand/react/shallow';
import { useTheme } from '../../theme/ThemeContext';
import { useAuthStore } from '../../store/useAuthStore';
import { leaveService } from '../../services/firebase/leaveService';
import {
  loadAiModelFromCloud,
  predictLeaveDecision,
  learnFromDecision,
  AiLeaveModelState,
} from '../../services/aiLeaveModelService';
import { DepartmentInfo, LeaveRequest } from '../../types';
import { LeaveRequestCard } from '../../components/LeaveRequestCard';
import { ManagerReviewModal } from '../../components/ManagerReviewModal';
import { MobileUsersManagement } from '../../components/MobileUsersManagement';
import { triggerHaptic } from '../../utils/haptics';
import { toast } from '../../utils/toast';
import {
  getUserBiometricId,
  isManagerOrAdminUser,
  parseApproverIds,
} from '../../utils/userUtils';
import {
  canUserActOnLeaveRequest,
  isLeaveRequestInActiveQueue,
} from '../../utils/approvalPermissions';

type TabKey = 'approvals' | 'previous' | 'departments' | 'users';
type StageFilter = 'ALL' | 'PENDING' | 'AWAITING_CONFIRMATION' | 'APPROVED' | 'REJECTED';

export const ManagerApprovalsScreen: React.FC<{ route?: any; navigation?: any }> = ({
  route,
  navigation,
}) => {
  const insets = useSafeAreaInsets();
  const { colors, typography, borderRadius, elevation } = useTheme();
  const {
    user,
    currentOrgId,
    currentOrgName,
    mobileAppUsers,
    loadMobileAppUsers,
    departments,
    approverInfo,
    loadDepartments,
    rbacPolicy,
    canAccessModule,
  } = useAuthStore(
    useShallow((s) => ({
      user: s.user,
      currentOrgId: s.currentOrgId,
      currentOrgName: s.currentOrgName,
      mobileAppUsers: s.mobileAppUsers,
      loadMobileAppUsers: s.loadMobileAppUsers,
      departments: s.departments,
      approverInfo: s.approverInfo,
      loadDepartments: s.loadDepartments,
      rbacPolicy: s.rbacPolicy,
      canAccessModule: s.canAccessModule,
    }))
  );

  void rbacPolicy;
  const userId = user?.uid;
  const myBioId = getUserBiometricId(user) || String(user?.uid || '').replace(/^emp_/, '');
  const userFullName = user?.fullName || 'Approver';
  const targetOrgId = user?.orgId || currentOrgId;
  const isSystemAdminOrMgr = isManagerOrAdminUser(user);
  const canManageLeaves = canAccessModule('leave_requests', 'manage');
  const canManageDepts = canAccessModule('departments', 'manage');
  const canViewMobileUsers = canAccessModule('mobile_users', 'view');
  const routeInitialTab = route?.params?.initialTab as TabKey | undefined;

  const [activeTab, setActiveTab] = useState<TabKey>(routeInitialTab || 'approvals');
  const [allRequests, setAllRequests] = useState<LeaveRequest[]>([]);
  const [orgEmployees, setOrgEmployees] = useState<any[]>([]);
  const [refreshing, setRefreshing] = useState(false);
  const [aiModel, setAiModel] = useState<AiLeaveModelState | null>(null);

  // Admin Pipeline Filters
  const [stageFilter, setStageFilter] = useState<StageFilter>('ALL');
  const [deptFilter, setDeptFilter] = useState<string>('ALL');

  // Review Modal state
  const [selectedRequest, setSelectedRequest] = useState<LeaveRequest | null>(null);
  const [reviewDecision, setReviewDecision] = useState<'approved' | 'confirmed' | 'rejected' | null>(
    null
  );
  const [modalVisible, setModalVisible] = useState(false);

  // Department Editor Modal state
  const [deptModalVisible, setDeptModalVisible] = useState(false);
  const [editingDeptId, setEditingDeptId] = useState<string | number | undefined>(undefined);
  const [deptName, setDeptName] = useState('');
  const [deptCode, setDeptCode] = useState('');
  const [approver1Ids, setApprover1Ids] = useState<string[]>([]);
  const [approver2Ids, setApprover2Ids] = useState<string[]>([]);
  const [assignModalDept, setAssignModalDept] = useState<string | null>(null);
  const [selectedEmpIds, setSelectedEmpIds] = useState<string[]>([]);

  useEffect(() => {
    if (!navigation?.addListener) return;
    const unsubscribe = navigation.addListener('focus', () => {
      if (routeInitialTab) {
        setActiveTab(routeInitialTab);
      }
    });
    return unsubscribe;
  }, [navigation, routeInitialTab]);

  useEffect(() => {
    if (isSystemAdminOrMgr) {
      loadMobileAppUsers();
    }
    loadDepartments();
    loadAiModelFromCloud(targetOrgId).then(setAiModel).catch(() => {});
  }, [isSystemAdminOrMgr, loadMobileAppUsers, loadDepartments, targetOrgId]);

  useEffect(() => {
    if (!userId) return;
    const unsubReqs = leaveService.subscribeToAllOrgLeaveRequests(targetOrgId, setAllRequests);
    const unsubEmps = leaveService.subscribeToOrganizationEmployees(targetOrgId, setOrgEmployees);
    return () => {
      unsubReqs();
      unsubEmps();
    };
  }, [userId, targetOrgId]);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    loadDepartments(true);
    if (isSystemAdminOrMgr) {
      await loadMobileAppUsers(true);
    } else {
      await new Promise((r) => setTimeout(r, 400));
    }
    setRefreshing(false);
  }, [isSystemAdminOrMgr, loadMobileAppUsers, loadDepartments]);

  const stage1Lower = useMemo(
    () => approverInfo.stage1Departments.map((d) => d.toLowerCase()),
    [approverInfo.stage1Departments]
  );
  const stage2Lower = useMemo(
    () => approverInfo.stage2Departments.map((d) => d.toLowerCase()),
    [approverInfo.stage2Departments]
  );

  // Determine whether the current viewer can act on a specific request right now (strict assigned-person rule)
  const canViewerActOnRequest = useCallback(
    (req: LeaveRequest) =>
      canUserActOnLeaveRequest({
        req,
        user,
        departments,
        approverInfo,
        canManageLeaves,
      }),
    [approverInfo, canManageLeaves, departments, user]
  );

  // Active Approval Queue: ONLY unfinished stages! Completed leaves (approved/rejected/cancelled) are immediately removed!
  const openPipelineRequests = useMemo(
    () => allRequests.filter(isLeaveRequestInActiveQueue),
    [allRequests]
  );

  const queueRequests = useMemo(() => {
    if (isSystemAdminOrMgr) {
      return openPipelineRequests.filter((r) => {
        const st = String(r.status || '').toUpperCase();
        if (stageFilter === 'PENDING' && st !== 'PENDING') return false;
        if (stageFilter === 'AWAITING_CONFIRMATION' && st !== 'AWAITING_CONFIRMATION') return false;
        if (
          deptFilter !== 'ALL' &&
          String(r.department || 'General').trim().toLowerCase() !== deptFilter.toLowerCase()
        ) {
          return false;
        }
        return true;
      });
    }
    return openPipelineRequests.filter(canViewerActOnRequest);
  }, [openPipelineRequests, isSystemAdminOrMgr, stageFilter, deptFilter, canViewerActOnRequest]);

  // Previous / Completed History list for Approvers & Admins
  const previousRequests = useMemo(() => {
    return allRequests.filter((r) => {
      const st = String(r.status || '').toLowerCase();
      const isCompletedAllStages = st === 'approved' || st === 'rejected' || st === 'cancelled';
      if (isSystemAdminOrMgr) {
        return isCompletedAllStages;
      }
      const reqDept = String(r.department || 'General').trim().toLowerCase();
      const inMyDepts = stage1Lower.includes(reqDept) || stage2Lower.includes(reqDept);
      const actedByMe =
        (myBioId &&
          (String(r.approvedById || '') === myBioId || String(r.confirmedById || '') === myBioId)) ||
        r.approvedBy === userFullName ||
        r.confirmedBy === userFullName ||
        r.actionBy === userFullName;
      // Show in Previous if all stages completed in my assigned depts OR if I already completed Stage 1 and am not waiting to confirm Stage 2
      if (canViewerActOnRequest(r)) return false;
      return actedByMe || (inMyDepts && st !== 'pending');
    });
  }, [allRequests, isSystemAdminOrMgr, stage1Lower, stage2Lower, myBioId, userFullName, canViewerActOnRequest]);

  const actionableCount = useMemo(
    () => allRequests.filter(canViewerActOnRequest).length,
    [allRequests, canViewerActOnRequest]
  );

  const handleTriggerReview = useCallback(
    (requestId: string, decision: 'approved' | 'confirmed' | 'rejected') => {
      triggerHaptic.medium();
      const req = allRequests.find((r) => r.id === requestId);
      if (!req) return;
      setSelectedRequest(req);
      setReviewDecision(decision);
      setModalVisible(true);
    },
    [allRequests]
  );

  const handleApproveStage1 = useCallback(
    (id: string) => handleTriggerReview(id, 'approved'),
    [handleTriggerReview]
  );
  const handleConfirmStage2 = useCallback(
    (id: string) => handleTriggerReview(id, 'confirmed'),
    [handleTriggerReview]
  );
  const handleRejectRequest = useCallback(
    (id: string) => handleTriggerReview(id, 'rejected'),
    [handleTriggerReview]
  );

  const handleSubmitReview = useCallback(
    async (comment: string) => {
      if (!userId || !selectedRequest || !reviewDecision) return;

      try {
        const nextStatus = await leaveService.reviewLeaveRequest(
          selectedRequest.id,
          myBioId || userId,
          userFullName,
          reviewDecision,
          comment,
          targetOrgId
        );
        // Immediately update local state so completed stage disappears from active queue without delay
        const nowIso = new Date().toISOString();
        setAllRequests((prev) =>
          prev.map((item) =>
            item.id === selectedRequest.id
              ? {
                  ...item,
                  status: nextStatus,
                  status_upper: nextStatus.toUpperCase(),
                  ...(nextStatus === 'awaiting_confirmation'
                    ? {
                        approvedBy: userFullName,
                        approvedById: myBioId || userId,
                        approvedAt: nowIso,
                        approvalRemarks: comment,
                      }
                    : {
                        confirmedBy:
                          selectedRequest.status === 'awaiting_confirmation'
                            ? userFullName
                            : item.confirmedBy,
                        confirmedById:
                          selectedRequest.status === 'awaiting_confirmation'
                            ? myBioId || userId
                            : item.confirmedById,
                        confirmedAt:
                          selectedRequest.status === 'awaiting_confirmation'
                            ? nowIso
                            : item.confirmedAt,
                        confirmationRemarks:
                          selectedRequest.status === 'awaiting_confirmation'
                            ? comment
                            : item.confirmationRemarks,
                        actionBy: userFullName,
                        actionAt: nowIso,
                        actionRemarks: comment,
                      }),
                  updatedAt: nowIso,
                }
              : item
          )
        );
        setModalVisible(false);
        setSelectedRequest(null);
        if (nextStatus === 'approved' || nextStatus === 'rejected') {
          learnFromDecision(targetOrgId, selectedRequest, nextStatus)
            .then((updatedModel) => setAiModel(updatedModel))
            .catch(() => {});
        }
        triggerHaptic.success();
        toast.success(
          nextStatus === 'awaiting_confirmation'
            ? 'Stage 1 Approved'
            : nextStatus === 'approved'
            ? 'Stage 2 Confirmed (Final)'
            : 'Request Rejected',
          nextStatus === 'awaiting_confirmation'
            ? `Forwarded ${selectedRequest.userName}'s request to Stage 2 Confirmer.`
            : `Leave request for ${selectedRequest.userName} is now ${nextStatus}.`
        );
      } catch (err: any) {
        triggerHaptic.error();
        setModalVisible(false);
        toast.error('Review Error', err.message || 'Failed to update request');
      }
    },
    [userId, myBioId, userFullName, selectedRequest, reviewDecision, targetOrgId]
  );

  // Department CRUD Handlers (Admin/Manager)
  const openCreateDeptModal = () => {
    setEditingDeptId(undefined);
    setDeptName('');
    setDeptCode('');
    setApprover1Ids([]);
    setApprover2Ids([]);
    setDeptModalVisible(true);
  };

  const openEditDeptModal = (d: DepartmentInfo) => {
    setEditingDeptId(d.id);
    setDeptName(d.name);
    setDeptCode(d.code || '');
    setApprover1Ids(parseApproverIds(d.approver1Ids?.length ? d.approver1Ids : d.approver1Id));
    setApprover2Ids(parseApproverIds(d.approver2Ids?.length ? d.approver2Ids : d.approver2Id));
    setDeptModalVisible(true);
  };

  const toggleStage1Approver = (eid: string) => {
    triggerHaptic.selection();
    setApprover1Ids((prev) =>
      prev.includes(eid) ? prev.filter((x) => x !== eid) : [...prev, eid]
    );
  };

  const toggleStage2Confirmer = (eid: string) => {
    triggerHaptic.selection();
    setApprover2Ids((prev) =>
      prev.includes(eid) ? prev.filter((x) => x !== eid) : [...prev, eid]
    );
  };

  const handleSaveDepartment = async () => {
    if (!deptName.trim()) {
      toast.error('Department name required', 'Please enter a Department Name.');
      return;
    }
    const nameMap = new Map<string, string>(
      orgEmployees.map((e) => [String(e.userId || e.id), String(e.name || `#${e.userId || e.id}`).trim()])
    );
    const a1Names = approver1Ids.map((uid) => nameMap.get(uid) || `Employee #${uid}`);
    const a2Names = approver2Ids.map((uid) => nameMap.get(uid) || `Employee #${uid}`);
    try {
      await leaveService.saveDepartment(
        {
          id: editingDeptId,
          name: deptName.trim(),
          code: deptCode.trim(),
          approver1Ids,
          approver1Names: a1Names,
          approver1Id: approver1Ids.join(','),
          approver1Name: a1Names.join(', '),
          approver2Ids,
          approver2Names: a2Names,
          approver2Id: approver2Ids.join(','),
          approver2Name: a2Names.join(', '),
        },
        targetOrgId
      );
      triggerHaptic.success();
      setDeptModalVisible(false);
      toast.success(
        editingDeptId ? 'Department updated' : 'Department created',
        `${deptName.trim()} saved with ${approver1Ids.length} Stage 1 and ${approver2Ids.length} Stage 2 approver(s).`
      );
    } catch (err: any) {
      triggerHaptic.error();
      toast.error('Could not save department', err.message || 'Failed to save department');
    }
  };

  const handleDeleteDepartment = (d: DepartmentInfo) => {
    Alert.alert('Delete Department', `Delete "${d.name}"?`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          try {
            await leaveService.deleteDepartment(d.id, targetOrgId);
            triggerHaptic.success();
            toast.success('Department deleted', `${d.name} was removed.`);
          } catch (err: any) {
            triggerHaptic.error();
            toast.error('Could not delete department', err?.message);
          }
        },
      },
    ]);
  };

  const handleAssignEmployeesSubmit = async () => {
    if (!assignModalDept || selectedEmpIds.length === 0) return;
    try {
      await leaveService.assignEmployeesToDepartment(assignModalDept, selectedEmpIds, targetOrgId);
      triggerHaptic.success();
      const assignedCount = selectedEmpIds.length;
      const assignedDept = assignModalDept;
      setAssignModalDept(null);
      setSelectedEmpIds([]);
      toast.success('Staff assigned', `Assigned ${assignedCount} staff member(s) to ${assignedDept}.`);
    } catch (err: any) {
      triggerHaptic.error();
      toast.error('Could not assign staff', err.message || 'Failed to assign employees');
    }
  };

  const renderCommonHeader = (tab: TabKey) => (
    <View style={styles.headerBlock}>
      <View style={styles.titleRow}>
        <Text style={[typography.h1, { color: colors.textPrimary }]}>
          {isSystemAdminOrMgr ? 'Leave Pipeline' : 'My Approvals'}
        </Text>
        <View
          style={[
            styles.queueCountBadge,
            {
              backgroundColor: actionableCount > 0 ? colors.primary : colors.surfaceSubtle,
              borderRadius: borderRadius.full,
            },
          ]}
        >
          <Text
            style={[
              typography.caption,
              {
                color: actionableCount > 0 ? '#FFFFFF' : colors.textSecondary,
                fontWeight: '700',
              },
            ]}
          >
            {`${actionableCount} Actionable`}
          </Text>
        </View>
      </View>

      <Text style={[typography.body2, { color: colors.textSecondary, marginTop: 2, marginBottom: 12 }]}>
        {isSystemAdminOrMgr
          ? `System Admin end-to-end 2-stage pipeline across ${currentOrgName || 'Organization'}`
          : [
              approverInfo.stage1Departments.length
                ? `Stage 1 Approver: ${approverInfo.stage1Departments.join(', ')}`
                : '',
              approverInfo.stage2Departments.length
                ? `Stage 2 Confirmer: ${approverInfo.stage2Departments.join(', ')}`
                : '',
            ]
              .filter(Boolean)
              .join(' • ')}
      </Text>

      {/* Segmented Navigation Tabs */}
      <View
        style={[
          styles.tabSwitchContainer,
          {
            backgroundColor: colors.surfaceSubtle,
            borderColor: colors.border,
            borderRadius: borderRadius.md,
          },
        ]}
      >
        <Pressable
          onPress={() => {
            triggerHaptic.selection();
            setActiveTab('approvals');
          }}
          style={[
            styles.tabSwitchBtn,
            tab === 'approvals' && [
              styles.tabSwitchBtnActive,
              { backgroundColor: colors.card, ...elevation.sm },
            ],
            { borderRadius: borderRadius.sm },
          ]}
        >
          <ShieldCheck size={14} color={tab === 'approvals' ? colors.primary : colors.textSecondary} />
          <Text
            style={[
              typography.caption,
              {
                color: tab === 'approvals' ? colors.textPrimary : colors.textSecondary,
                fontWeight: tab === 'approvals' ? '800' : '600',
              },
            ]}
          >
            {isSystemAdminOrMgr
              ? `Queue (${openPipelineRequests.length})`
              : `Queue (${actionableCount})`}
          </Text>
        </Pressable>

        <Pressable
          onPress={() => {
            triggerHaptic.selection();
            setActiveTab('previous');
          }}
          style={[
            styles.tabSwitchBtn,
            tab === 'previous' && [
              styles.tabSwitchBtnActive,
              { backgroundColor: colors.card, ...elevation.sm },
            ],
            { borderRadius: borderRadius.sm },
          ]}
        >
          <History size={14} color={tab === 'previous' ? colors.primary : colors.textSecondary} />
          <Text
            style={[
              typography.caption,
              {
                color: tab === 'previous' ? colors.textPrimary : colors.textSecondary,
                fontWeight: tab === 'previous' ? '800' : '600',
              },
            ]}
          >
            Previous ({previousRequests.length})
          </Text>
        </Pressable>

        {canManageDepts && (
          <Pressable
            onPress={() => {
              triggerHaptic.selection();
              setActiveTab('departments');
            }}
            style={[
              styles.tabSwitchBtn,
              tab === 'departments' && [
                styles.tabSwitchBtnActive,
                { backgroundColor: colors.card, ...elevation.sm },
              ],
              { borderRadius: borderRadius.sm },
            ]}
          >
            <Building2
              size={14}
              color={tab === 'departments' ? colors.primary : colors.textSecondary}
            />
            <Text
              style={[
                typography.caption,
                {
                  color: tab === 'departments' ? colors.textPrimary : colors.textSecondary,
                  fontWeight: tab === 'departments' ? '800' : '600',
                },
              ]}
            >
              Depts
            </Text>
          </Pressable>
        )}

        {canViewMobileUsers && (
          <Pressable
            onPress={() => {
              triggerHaptic.selection();
              setActiveTab('users');
            }}
            style={[
              styles.tabSwitchBtn,
              tab === 'users' && [
                styles.tabSwitchBtnActive,
                { backgroundColor: colors.card, ...elevation.sm },
              ],
              { borderRadius: borderRadius.sm },
            ]}
          >
            <Users size={14} color={tab === 'users' ? colors.primary : colors.textSecondary} />
            <Text
              style={[
                typography.caption,
                {
                  color: tab === 'users' ? colors.textPrimary : colors.textSecondary,
                  fontWeight: tab === 'users' ? '800' : '600',
                },
              ]}
            >
              Users ({mobileAppUsers.length})
            </Text>
          </Pressable>
        )}
      </View>

      {/* Admin Stage & Department Filter Chips on Pipeline Tab */}
      {isSystemAdminOrMgr && tab === 'approvals' && (
        <View style={{ marginTop: 12, gap: 8 }}>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
            {(
              [
                { key: 'ALL', label: `All Open (${openPipelineRequests.length})` },
                {
                  key: 'PENDING',
                  label: `1️⃣ Stage 1 Pending (${openPipelineRequests.filter((r) => r.status === 'pending').length})`,
                },
                {
                  key: 'AWAITING_CONFIRMATION',
                  label: `2️⃣ Stage 2 Confirm (${openPipelineRequests.filter((r) => r.status === 'awaiting_confirmation').length})`,
                },
              ] as { key: StageFilter; label: string }[]
            ).map((chip) => {
              const active = stageFilter === chip.key;
              return (
                <Pressable
                  key={chip.key}
                  onPress={() => {
                    triggerHaptic.selection();
                    setStageFilter(chip.key);
                  }}
                  style={{
                    backgroundColor: active ? colors.primary : colors.card,
                    borderColor: active ? colors.primary : colors.border,
                    borderWidth: 1,
                    borderRadius: borderRadius.full,
                    paddingHorizontal: 11,
                    paddingVertical: 5,
                  }}
                >
                  <Text
                    style={[
                      typography.caption,
                      { color: active ? '#FFFFFF' : colors.textSecondary, fontWeight: '700' },
                    ]}
                  >
                    {chip.label}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>

          {departments.length > 1 && (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
              {[{ name: 'ALL' }, ...departments].map((d) => {
                const active = deptFilter === d.name;
                return (
                  <Pressable
                    key={d.name}
                    onPress={() => setDeptFilter(d.name)}
                    style={{
                      backgroundColor: active ? colors.primaryLight + '22' : colors.surfaceSubtle,
                      borderColor: active ? colors.primary : colors.border,
                      borderWidth: 1,
                      borderRadius: borderRadius.full,
                      paddingHorizontal: 10,
                      paddingVertical: 4,
                    }}
                  >
                    <Text
                      style={[
                        typography.caption,
                        { color: active ? colors.primary : colors.textSecondary, fontWeight: '700', fontSize: 11 },
                      ]}
                    >
                      {d.name === 'ALL' ? 'All Departments' : d.name}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>
          )}
        </View>
      )}
    </View>
  );

  const activeListData = activeTab === 'previous' ? previousRequests : queueRequests;
  const conflictCount = useMemo(
    () => activeListData.filter((r) => r.hasConflict).length,
    [activeListData]
  );

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      {activeTab === 'users' && canViewMobileUsers ? (
        <View style={{ flex: 1 }}>
          <MobileUsersManagement
            headerPrefix={renderCommonHeader('users')}
            contentContainerStyle={{
              paddingTop: Math.max(insets.top, 16) + 12,
              paddingBottom: insets.bottom + 90,
              paddingHorizontal: 20,
            }}
          />
        </View>
      ) : activeTab === 'departments' && canManageDepts ? (
        <ScrollView
          contentContainerStyle={{
            paddingTop: Math.max(insets.top, 16) + 12,
            paddingBottom: insets.bottom + 100,
            paddingHorizontal: 20,
            gap: 12,
          }}
        >
          {renderCommonHeader('departments')}

          <Pressable
            onPress={openCreateDeptModal}
            style={{
              backgroundColor: colors.primary,
              borderRadius: borderRadius.md,
              paddingVertical: 11,
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 6,
            }}
          >
            <Plus size={16} color="#FFFFFF" />
            <Text style={[typography.subtitle2, { color: '#FFFFFF', fontWeight: '700' }]}>
              Add New Department & 2-Stage Approvers
            </Text>
          </Pressable>

          {departments.map((d) => {
            const count = orgEmployees.filter(
              (e) => String(e.department || 'General').trim().toLowerCase() === d.name.toLowerCase()
            ).length;
            return (
              <View
                key={String(d.id)}
                style={{
                  backgroundColor: colors.card,
                  borderColor: colors.border,
                  borderWidth: 1,
                  borderRadius: borderRadius.lg,
                  padding: 14,
                  gap: 10,
                }}
              >
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                  <View style={{ flex: 1 }}>
                    <Text style={[typography.subtitle1, { color: colors.textPrimary, fontWeight: '800' }]}>
                      {d.name} {d.code ? `(${d.code})` : ''}
                    </Text>
                    <Text style={[typography.caption, { color: colors.textSecondary }]}>
                      {count} assigned employees
                    </Text>
                  </View>
                  <View style={{ flexDirection: 'row', gap: 8 }}>
                    <Pressable
                      onPress={() => {
                        setAssignModalDept(d.name);
                        const currentMembers = orgEmployees
                          .filter(
                            (e) =>
                              String(e.department || 'General').trim().toLowerCase() ===
                              d.name.toLowerCase()
                          )
                          .map((e) => String(e.userId || e.id));
                        setSelectedEmpIds(currentMembers);
                      }}
                      style={{
                        backgroundColor: colors.surfaceSubtle,
                        paddingHorizontal: 9,
                        paddingVertical: 6,
                        borderRadius: borderRadius.sm,
                      }}
                    >
                      <Text style={[typography.caption, { color: colors.primary, fontWeight: '700' }]}>
                        Assign Staff
                      </Text>
                    </Pressable>
                    <Pressable
                      onPress={() => openEditDeptModal(d)}
                      style={{
                        backgroundColor: colors.surfaceSubtle,
                        padding: 6,
                        borderRadius: borderRadius.sm,
                      }}
                    >
                      <Edit3 size={15} color={colors.textPrimary} />
                    </Pressable>
                    {d.name.toLowerCase() !== 'general' && (
                      <Pressable
                        onPress={() => handleDeleteDepartment(d)}
                        style={{
                          backgroundColor: colors.dangerBg,
                          padding: 6,
                          borderRadius: borderRadius.sm,
                        }}
                      >
                        <Trash2 size={15} color={colors.danger} />
                      </Pressable>
                    )}
                  </View>
                </View>

                <View style={{ flexDirection: 'row', gap: 8 }}>
                  <View
                    style={{
                      flex: 1,
                      backgroundColor: colors.surfaceSubtle,
                      padding: 8,
                      borderRadius: borderRadius.sm,
                    }}
                  >
                    <Text style={[typography.caption, { color: colors.success, fontWeight: '800', fontSize: 10 }]}>
                      STAGE 1 APPROVERS
                    </Text>
                    <Text style={[typography.caption, { color: colors.textPrimary, fontWeight: '700', marginTop: 2 }]}>
                      {d.approver1Name || 'Not set'}
                    </Text>
                  </View>
                  <View
                    style={{
                      flex: 1,
                      backgroundColor: colors.surfaceSubtle,
                      padding: 8,
                      borderRadius: borderRadius.sm,
                    }}
                  >
                    <Text style={[typography.caption, { color: colors.primary, fontWeight: '800', fontSize: 10 }]}>
                      STAGE 2 CONFIRMERS
                    </Text>
                    <Text style={[typography.caption, { color: colors.textPrimary, fontWeight: '700', marginTop: 2 }]}>
                      {d.approver2Name || 'Not set'}
                    </Text>
                  </View>
                </View>
              </View>
            );
          })}
        </ScrollView>
      ) : (
        <FlatList
          data={activeListData}
          keyExtractor={(item) => item.id}
          renderItem={({ item, index }) => {
            const canAct = canViewerActOnRequest(item);
            const showAi =
              activeTab === 'approvals' &&
              (item.status === 'pending' || item.status === 'awaiting_confirmation');
            const pred = showAi
              ? predictLeaveDecision(targetOrgId, item, {
                  hasConflict: Boolean(item.hasConflict),
                })
              : null;
            const badgeColor =
              pred?.recommendation === 'APPROVE'
                ? colors.success
                : pred?.recommendation === 'REJECT'
                ? colors.danger
                : colors.warning;
            const badgeBg =
              pred?.recommendation === 'APPROVE'
                ? colors.successBg
                : pred?.recommendation === 'REJECT'
                ? colors.dangerBg
                : colors.warningBg;

            return (
              <View>
                {pred && (
                  <View
                    style={[
                      styles.aiBanner,
                      {
                        backgroundColor: badgeBg,
                        borderColor: badgeColor + '40',
                        borderRadius: borderRadius.md,
                      },
                    ]}
                  >
                    <Sparkles size={14} color={badgeColor} />
                    <View style={{ flex: 1, marginLeft: 8 }}>
                      <Text style={[typography.caption, { color: badgeColor, fontWeight: '800' }]}>
                        AI Assistant: {pred.recommendation} ({pred.approvalProbability}% • {pred.confidence})
                      </Text>
                      <Text
                        numberOfLines={1}
                        style={[typography.caption, { color: colors.textSecondary, fontSize: 11 }]}
                      >
                        {pred.reasons[0]}
                        {aiModel && aiModel.samplesTrained > 0
                          ? ` • Trained on ${aiModel.samplesTrained} decisions (${aiModel.accuracy}%)`
                          : ''}
                      </Text>
                    </View>
                  </View>
                )}
                <LeaveRequestCard
                  request={item}
                  index={index}
                  isManagerView
                  canAct={canAct}
                  onApprove={handleApproveStage1}
                  onConfirm={handleConfirmStage2}
                  onReject={handleRejectRequest}
                />
              </View>
            );
          }}
          showsVerticalScrollIndicator={false}
          initialNumToRender={10}
          maxToRenderPerBatch={10}
          windowSize={7}
          removeClippedSubviews={Platform.OS === 'android'}
          contentContainerStyle={[
            styles.scrollContent,
            {
              paddingTop: Math.max(insets.top, 16) + 12,
              paddingBottom: insets.bottom + 90,
              paddingHorizontal: 20,
            },
          ]}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={onRefresh}
              tintColor={colors.primary}
            />
          }
          ListHeaderComponent={
            <View>
              {renderCommonHeader(activeTab)}

              {activeTab === 'approvals' && conflictCount > 0 && (
                <View
                  style={[
                    styles.conflictStrip,
                    {
                      backgroundColor: colors.warningBg,
                      borderColor: colors.warning,
                      borderRadius: borderRadius.md,
                    },
                  ]}
                >
                  <AlertTriangle size={16} color={colors.warning} />
                  <Text
                    style={[
                      typography.caption,
                      { color: colors.warning, flex: 1, fontWeight: '600' },
                    ]}
                  >
                    {conflictCount} {conflictCount === 1 ? 'request has' : 'requests have'} overlapping department dates.
                  </Text>
                </View>
              )}
            </View>
          }
          ListEmptyComponent={
            <View
              style={[
                styles.allClearBox,
                {
                  backgroundColor: colors.card,
                  borderColor: colors.border,
                  borderRadius: borderRadius.lg,
                },
              ]}
            >
              <CheckCircle2 size={42} color={colors.success} />
              <Text style={[typography.h3, { color: colors.textPrimary, marginTop: 12 }]}>
                {activeTab === 'previous' ? 'No Previous History Yet' : 'All Caught Up!'}
              </Text>
              <Text
                style={[
                  typography.body2,
                  { color: colors.textSecondary, textAlign: 'center', marginTop: 4 },
                ]}
              >
                {activeTab === 'previous'
                  ? 'Previously approved, confirmed, or rejected leave requests will appear here.'
                  : 'No leave requests are currently awaiting your approval.'}
              </Text>
            </View>
          }
        />
      )}

      {/* Stage 1 / Stage 2 Review Modal */}
      <ManagerReviewModal
        visible={modalVisible}
        request={selectedRequest}
        decision={reviewDecision}
        onClose={() => setModalVisible(false)}
        onSubmit={handleSubmitReview}
      />

      {/* Create / Edit Department & 2-Stage Approvers Modal */}
      <Modal
        visible={deptModalVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setDeptModalVisible(false)}
      >
        <View style={styles.modalBackdrop}>
          <View
            style={[
              styles.modalCard,
              {
                backgroundColor: colors.card,
                borderColor: colors.border,
                borderRadius: borderRadius.xl,
              },
            ]}
          >
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
              <Text style={[typography.h3, { color: colors.textPrimary }]}>
                {editingDeptId ? 'Edit Department & Approvers' : 'New Department'}
              </Text>
              <Pressable onPress={() => setDeptModalVisible(false)}>
                <X size={20} color={colors.textSecondary} />
              </Pressable>
            </View>

            <ScrollView style={{ maxHeight: 440 }} contentContainerStyle={{ gap: 12, paddingVertical: 8 }}>
              <View>
                <Text style={[typography.caption, { color: colors.textSecondary, fontWeight: '700' }]}>
                  Department Name *
                </Text>
                <TextInput
                  value={deptName}
                  onChangeText={setDeptName}
                  placeholder="e.g. Accounts, Field Staff"
                  placeholderTextColor={colors.textTertiary}
                  style={[
                    styles.input,
                    {
                      backgroundColor: colors.inputBg,
                      borderColor: colors.inputBorder,
                      color: colors.textPrimary,
                      borderRadius: borderRadius.md,
                    },
                  ]}
                />
              </View>

              <View>
                <Text style={[typography.caption, { color: colors.textSecondary, fontWeight: '700' }]}>
                  Short Code
                </Text>
                <TextInput
                  value={deptCode}
                  onChangeText={setDeptCode}
                  placeholder="e.g. ACC"
                  placeholderTextColor={colors.textTertiary}
                  style={[
                    styles.input,
                    {
                      backgroundColor: colors.inputBg,
                      borderColor: colors.inputBorder,
                      color: colors.textPrimary,
                      borderRadius: borderRadius.md,
                    },
                  ]}
                />
              </View>

              <View>
                <Text style={[typography.caption, { color: colors.success, fontWeight: '800', marginBottom: 6 }]}>
                  1️⃣ Stage 1 Approvers ({approver1Ids.length} selected — tap to select multiple)
                </Text>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                  <Pressable
                    onPress={() => {
                      triggerHaptic.selection();
                      setApprover1Ids([]);
                    }}
                    style={{
                      paddingHorizontal: 10,
                      paddingVertical: 6,
                      borderRadius: borderRadius.sm,
                      backgroundColor: approver1Ids.length === 0 ? colors.success : colors.surfaceSubtle,
                    }}
                  >
                    <Text
                      style={[
                        typography.caption,
                        { color: approver1Ids.length === 0 ? '#FFF' : colors.textSecondary, fontWeight: '700' },
                      ]}
                    >
                      None
                    </Text>
                  </Pressable>
                  {orgEmployees.map((emp) => {
                    const eid = String(emp.userId || emp.id);
                    const sel = approver1Ids.includes(eid);
                    return (
                      <Pressable
                        key={`a1_${eid}`}
                        onPress={() => toggleStage1Approver(eid)}
                        style={{
                          paddingHorizontal: 10,
                          paddingVertical: 6,
                          borderRadius: borderRadius.sm,
                          backgroundColor: sel ? colors.success : colors.surfaceSubtle,
                        }}
                      >
                        <Text style={[typography.caption, { color: sel ? '#FFF' : colors.textPrimary, fontWeight: '700' }]}>
                          {sel ? '✓ ' : ''}
                          {emp.name || `#${eid}`}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </View>

              <View>
                <Text style={[typography.caption, { color: colors.primary, fontWeight: '800', marginBottom: 6 }]}>
                  2️⃣ Stage 2 Confirmers ({approver2Ids.length} selected — tap to select multiple)
                </Text>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                  <Pressable
                    onPress={() => {
                      triggerHaptic.selection();
                      setApprover2Ids([]);
                    }}
                    style={{
                      paddingHorizontal: 10,
                      paddingVertical: 6,
                      borderRadius: borderRadius.sm,
                      backgroundColor: approver2Ids.length === 0 ? colors.primary : colors.surfaceSubtle,
                    }}
                  >
                    <Text
                      style={[
                        typography.caption,
                        { color: approver2Ids.length === 0 ? '#FFF' : colors.textSecondary, fontWeight: '700' },
                      ]}
                    >
                      None
                    </Text>
                  </Pressable>
                  {orgEmployees.map((emp) => {
                    const eid = String(emp.userId || emp.id);
                    const sel = approver2Ids.includes(eid);
                    return (
                      <Pressable
                        key={`a2_${eid}`}
                        onPress={() => toggleStage2Confirmer(eid)}
                        style={{
                          paddingHorizontal: 10,
                          paddingVertical: 6,
                          borderRadius: borderRadius.sm,
                          backgroundColor: sel ? colors.primary : colors.surfaceSubtle,
                        }}
                      >
                        <Text style={[typography.caption, { color: sel ? '#FFF' : colors.textPrimary, fontWeight: '700' }]}>
                          {sel ? '✓ ' : ''}
                          {emp.name || `#${eid}`}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </View>
            </ScrollView>

            <Pressable
              onPress={handleSaveDepartment}
              style={{
                backgroundColor: colors.primary,
                borderRadius: borderRadius.md,
                paddingVertical: 12,
                alignItems: 'center',
              }}
            >
              <Text style={[typography.subtitle2, { color: '#FFFFFF', fontWeight: '800' }]}>
                Save Department
              </Text>
            </Pressable>
          </View>
        </View>
      </Modal>

      {/* Assign Employees to Department Modal */}
      <Modal
        visible={Boolean(assignModalDept)}
        transparent
        animationType="slide"
        onRequestClose={() => setAssignModalDept(null)}
      >
        <View style={styles.modalBackdrop}>
          <View
            style={[
              styles.modalCard,
              {
                backgroundColor: colors.card,
                borderColor: colors.border,
                borderRadius: borderRadius.xl,
              },
            ]}
          >
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
              <Text style={[typography.h3, { color: colors.textPrimary }]}>
                Assign Staff to {assignModalDept}
              </Text>
              <Pressable onPress={() => setAssignModalDept(null)}>
                <X size={20} color={colors.textSecondary} />
              </Pressable>
            </View>

            <ScrollView style={{ maxHeight: 380, marginVertical: 10 }} contentContainerStyle={{ gap: 6 }}>
              {orgEmployees.map((emp) => {
                const eid = String(emp.userId || emp.id);
                const checked = selectedEmpIds.includes(eid);
                return (
                  <Pressable
                    key={`assign_${eid}`}
                    onPress={() =>
                      setSelectedEmpIds((prev) =>
                        prev.includes(eid) ? prev.filter((x) => x !== eid) : [...prev, eid]
                      )
                    }
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      padding: 10,
                      borderRadius: borderRadius.sm,
                      backgroundColor: checked ? colors.primaryLight + '18' : colors.surfaceSubtle,
                      borderWidth: 1,
                      borderColor: checked ? colors.primary : colors.border,
                    }}
                  >
                    <View>
                      <Text style={[typography.body2, { color: colors.textPrimary, fontWeight: '700' }]}>
                        {emp.name || `Employee #${eid}`}
                      </Text>
                      <Text style={[typography.caption, { color: colors.textSecondary }]}>
                        ID #{eid} • Current: {emp.department || 'General'}
                      </Text>
                    </View>
                    <Text style={[typography.caption, { color: checked ? colors.primary : colors.textTertiary, fontWeight: '800' }]}>
                      {checked ? '✓ SELECTED' : 'SELECT'}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>

            <Pressable
              onPress={handleAssignEmployeesSubmit}
              style={{
                backgroundColor: colors.success,
                borderRadius: borderRadius.md,
                paddingVertical: 12,
                alignItems: 'center',
              }}
            >
              <Text style={[typography.subtitle2, { color: '#FFFFFF', fontWeight: '800' }]}>
                Assign {selectedEmpIds.length} Selected Staff
              </Text>
            </Pressable>
          </View>
        </View>
      </Modal>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    width: '100%',
    maxWidth: 680,
    alignSelf: 'center',
  },
  headerBlock: {
    marginBottom: 14,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  queueCountBadge: {
    paddingHorizontal: 12,
    paddingVertical: 5,
  },
  tabSwitchContainer: {
    flexDirection: 'row',
    padding: 4,
    borderWidth: 1,
    gap: 4,
  },
  tabSwitchBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    paddingVertical: 8,
  },
  tabSwitchBtnActive: {
    elevation: 2,
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.1,
    shadowRadius: 2,
  },
  aiBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderWidth: 1,
    marginBottom: 6,
  },
  conflictStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    padding: 12,
    borderWidth: 1,
    marginBottom: 14,
  },
  scrollContent: {
    gap: 6,
  },
  allClearBox: {
    alignItems: 'center',
    justifyContent: 'center',
    padding: 36,
    borderWidth: 1,
    marginTop: 20,
    gap: 6,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.55)',
    justifyContent: 'center',
    padding: 18,
  },
  modalCard: {
    borderWidth: 1,
    padding: 18,
    gap: 12,
  },
  input: {
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 9,
    marginTop: 4,
    fontSize: 14,
  },
});
