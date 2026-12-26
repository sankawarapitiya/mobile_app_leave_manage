import React, { useMemo } from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { CheckCircle2, Clock, XCircle, ArrowRight, ShieldCheck } from 'lucide-react-native';
import { useShallow } from 'zustand/react/shallow';
import { LeaveRequest } from '../types';
import { useTheme } from '../theme/ThemeContext';
import { useAuthStore } from '../store/useAuthStore';
import { parseApproverIds } from '../utils/userUtils';

interface ApprovalStageStepperProps {
  request: LeaveRequest;
}

export const ApprovalStageStepper: React.FC<ApprovalStageStepperProps> = React.memo(({ request }) => {
  const { colors, typography, borderRadius } = useTheme();
  const departments = useAuthStore(useShallow((s) => s.departments));

  const deptInfo = useMemo(() => {
    const reqDept = String(request.department || 'General').trim().toLowerCase();
    return departments.find((d) => String(d.name || '').trim().toLowerCase() === reqDept);
  }, [departments, request.department]);

  const st = String(request.status || 'pending').toLowerCase();
  const approvedBy = request.approvedBy || (request as any).approved_by || '';
  const confirmedBy = request.confirmedBy || (request as any).confirmed_by || '';
  const actionBy = request.actionBy || request.managerName || '';

  const s1Assigned =
    request.deptApprover1Name || deptInfo?.approver1Name || 'Stage 1 Approver';
  const s2Assigned =
    request.deptApprover2Name ||
    deptInfo?.approver2Name ||
    (deptInfo?.approver2Id ? `Member #${deptInfo.approver2Id}` : 'Admin / Final');

  const a1Ids = parseApproverIds(
    deptInfo?.approver1Ids?.length
      ? deptInfo.approver1Ids
      : deptInfo?.approver1Id || request.deptApprover1Id
  );
  const applicantCleanId = String(request.rawUserId || request.fingerprintId || request.userId || '')
    .replace(/^emp_/, '')
    .trim();
  const s1Bypassed = Boolean(
    request.stage1Bypassed ||
      request.stage1_bypassed ||
      (st === 'awaiting_confirmation' && !approvedBy) ||
      (applicantCleanId && a1Ids.includes(applicantCleanId))
  );

  const hasStage2 = Boolean(
    deptInfo?.approver2Id ||
      request.deptApprover2Id ||
      confirmedBy ||
      st === 'awaiting_confirmation' ||
      s1Bypassed
  );

  const s1Done = !s1Bypassed && (Boolean(approvedBy) || st === 'awaiting_confirmation' || st === 'approved');
  const s1Rejected = !s1Bypassed && st === 'rejected' && !approvedBy;
  const s2Done = st === 'approved';
  const s2Rejected = st === 'rejected' && (Boolean(approvedBy) || s1Bypassed);

  const s1Color = s1Bypassed
    ? colors.textSecondary
    : s1Done
    ? colors.success
    : s1Rejected
    ? colors.danger
    : st === 'pending'
    ? colors.warning
    : colors.textTertiary;

  const s2Color = s2Done
    ? colors.success
    : s2Rejected
    ? colors.danger
    : st === 'awaiting_confirmation'
    ? colors.primary
    : colors.textTertiary;

  return (
    <View
      style={[
        styles.container,
        {
          backgroundColor: colors.surfaceSubtle,
          borderColor: colors.border,
          borderRadius: borderRadius.md,
        },
      ]}
    >
      <View style={styles.titleRow}>
        <ShieldCheck size={12} color={colors.primary} />
        <Text style={[typography.caption, { color: colors.textSecondary, fontWeight: '700', fontSize: 10.5 }]}>
          APPROVAL PROCESS • {request.department || 'General'}
        </Text>
      </View>

      <View style={styles.stagesRow}>
        {/* Stage 1 Pill */}
        <View
          style={[
            styles.stageBox,
            {
              backgroundColor: colors.card,
              borderColor: s1Color + '55',
              borderRadius: borderRadius.sm,
            },
          ]}
        >
          <View style={styles.stageHeader}>
            {s1Done ? (
              <CheckCircle2 size={13} color={s1Color} />
            ) : s1Rejected ? (
              <XCircle size={13} color={s1Color} />
            ) : (
              <Clock size={13} color={s1Color} />
            )}
            <Text style={[typography.caption, { color: s1Color, fontWeight: '800', fontSize: 10.5 }]}>
              STAGE 1 • APPROVE
            </Text>
          </View>
          <Text
            numberOfLines={1}
            style={[typography.caption, { color: colors.textPrimary, fontWeight: '700', fontSize: 11.5, marginTop: 2 }]}
          >
            {s1Bypassed
              ? 'Bypassed (Stage 1 Approver)'
              : approvedBy || (s1Done && !hasStage2 ? actionBy || s1Assigned : s1Assigned)}
          </Text>
          <Text style={[typography.caption, { color: colors.textTertiary, fontSize: 10 }]}>
            {s1Bypassed ? 'Skipped → Direct to Stage 2' : s1Done ? 'Approved' : s1Rejected ? 'Rejected' : 'Awaiting Approval'}
          </Text>
        </View>

        {hasStage2 && (
          <>
            <ArrowRight size={14} color={colors.textTertiary} />

            {/* Stage 2 Pill */}
            <View
              style={[
                styles.stageBox,
                {
                  backgroundColor: colors.card,
                  borderColor: s2Color + '55',
                  borderRadius: borderRadius.sm,
                },
              ]}
            >
              <View style={styles.stageHeader}>
                {s2Done ? (
                  <CheckCircle2 size={13} color={s2Color} />
                ) : s2Rejected ? (
                  <XCircle size={13} color={s2Color} />
                ) : (
                  <Clock size={13} color={s2Color} />
                )}
                <Text style={[typography.caption, { color: s2Color, fontWeight: '800', fontSize: 10.5 }]}>
                  STAGE 2 • CONFIRM
                </Text>
              </View>
              <Text
                numberOfLines={1}
                style={[typography.caption, { color: colors.textPrimary, fontWeight: '700', fontSize: 11.5, marginTop: 2 }]}
              >
                {confirmedBy || (s2Done ? actionBy || s2Assigned : s2Assigned)}
              </Text>
              <Text style={[typography.caption, { color: colors.textTertiary, fontSize: 10 }]}>
                {s2Done
                  ? 'Confirmed (Final)'
                  : s2Rejected
                  ? 'Rejected'
                  : st === 'awaiting_confirmation'
                  ? 'Ready to Confirm'
                  : 'Pending Stage 1'}
              </Text>
            </View>
          </>
        )}
      </View>
    </View>
  );
});

ApprovalStageStepper.displayName = 'ApprovalStageStepper';

const styles = StyleSheet.create({
  container: {
    padding: 10,
    borderWidth: 1,
    marginBottom: 10,
    gap: 7,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  stagesRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  stageBox: {
    flex: 1,
    paddingHorizontal: 9,
    paddingVertical: 6,
    borderWidth: 1,
  },
  stageHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
});
