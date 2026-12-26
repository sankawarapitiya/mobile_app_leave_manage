import React, { useState, useEffect, useMemo } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TextInput,
  Pressable,
  KeyboardAvoidingView,
  Platform,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Calendar as CalendarPicker } from 'react-native-calendars';
import * as DocumentPicker from 'expo-document-picker';
import {
  Calendar as CalendarIcon,
  Clock,
  FileText,
  Paperclip,
  Check,
  AlertCircle,
  X,
  UserCheck,
  ShieldCheck,
} from 'lucide-react-native';
import { useTheme } from '../../theme/ThemeContext';
import { useAuthStore } from '../../store/useAuthStore';
import { leaveService } from '../../services/firebase/leaveService';
import {
  LeaveType,
  LeaveRequest,
  HalfDayPeriod,
  UserLeaveBalances,
  CompanyHoliday,
  CloudLeaveCategory,
  WorkCoverMode,
} from '../../types';
import { isManagerOrAdminUser, parseApproverIds } from '../../utils/userUtils';
import { CustomButton } from '../../components/CustomButton';
import { DropdownSelect, DropdownOption } from '../../components/DropdownSelect';
import {
  calculateWorkingDays,
  getMarkedRange,
  formatDate,
} from '../../utils/dateUtils';
import { triggerHaptic } from '../../utils/haptics';
import { toast } from '../../utils/toast';
import { palette } from '../../theme/colors';

const FALLBACK_LEAVE_TYPES: { type: LeaveType; id: string; code: string; label: string; desc: string; color: string; remainingDays: number; allocatedDays: number; isPaid: boolean; pendingDays?: number }[] = [
  { type: 'casual', id: 'casual', code: 'CAS', label: 'Casual Leave', desc: 'Personal errands', color: palette.leaveTypes.casual.color, remainingDays: 21, allocatedDays: 21, isPaid: true, pendingDays: 0 },
  { type: 'sick', id: 'sick', code: 'MED', label: 'Sick / Medical Leave', desc: 'Health & recovery', color: palette.leaveTypes.sick.color, remainingDays: 24, allocatedDays: 24, isPaid: true, pendingDays: 0 },
  { type: 'duty', id: 'duty', code: 'DL', label: 'Duty Leave', desc: 'Official duties & exams', color: palette.leaveTypes.duty.color, remainingDays: 999, allocatedDays: 0, isPaid: true, pendingDays: 0 },
  { type: 'unpaid', id: 'unpaid', code: 'UNPAID', label: 'Unpaid Leave', desc: 'Extended absence', color: palette.leaveTypes.unpaid.color, remainingDays: 999, allocatedDays: 0, isPaid: false, pendingDays: 0 },
];

export const ApplyLeaveScreen: React.FC<{ navigation: any }> = ({ navigation }) => {
  const insets = useSafeAreaInsets();
  const { colors, typography, borderRadius } = useTheme();
  const user = useAuthStore((s) => s.user);
  const departments = useAuthStore((s) => s.departments);
  const approverInfo = useAuthStore((s) => s.approverInfo);
  const userId = user?.uid;
  const orgId = user?.orgId;
  const fpId = user?.fingerprintId || user?.fingerprint_id || user?.rawUserId;

  const myDeptInfo = useMemo(() => {
    const uDept = String(user?.department || 'General').trim().toLowerCase();
    return (departments || []).find((d) => String(d.name || '').trim().toLowerCase() === uDept);
  }, [departments, user?.department]);

  const [balances, setBalances] = useState<UserLeaveBalances | null>(null);
  const [holidays, setHolidays] = useState<CompanyHoliday[]>([]);
  const [leaveCategories, setLeaveCategories] = useState<CloudLeaveCategory[]>([]);
  const [orgEmployees, setOrgEmployees] = useState<any[]>([]);
  const [orgRequests, setOrgRequests] = useState<LeaveRequest[]>([]);
  const [selectedType, setSelectedType] = useState<LeaveType>('casual');
  const [workCoverUserId, setWorkCoverUserId] = useState<string>('');

  // Dates
  const [startDate, setStartDate] = useState<string | null>(null);
  const [endDate, setEndDate] = useState<string | null>(null);

  // Half Day
  const [isHalfDay, setIsHalfDay] = useState(false);
  const [halfDayPeriod, setHalfDayPeriod] = useState<HalfDayPeriod>('first_half');

  // Reason & Attachment
  const [reason, setReason] = useState('');
  const [attachment, setAttachment] = useState<{ name: string; uri: string } | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');

  useEffect(() => {
    if (!userId) return;
    const unsubBal = leaveService.subscribeToUserBalances(
      userId,
      setBalances,
      orgId,
      fpId
    );
    const unsubHol = leaveService.subscribeToCompanyHolidays(setHolidays, orgId);
    const unsubCats = leaveService.subscribeToLeaveCategories(orgId || '', setLeaveCategories);
    const unsubEmps = leaveService.subscribeToOrganizationEmployees(orgId || '', setOrgEmployees);
    const unsubReqs = leaveService.subscribeToAllOrgLeaveRequests(orgId || '', setOrgRequests);
    return () => {
      unsubBal();
      unsubHol();
      unsubCats();
      unsubEmps();
      unsubReqs();
    };
  }, [userId, orgId, fpId]);

  // Dynamically resolve leave types from the user's cloud balance
  const availableLeaveTypes = useMemo(() => {
    if (balances?.balances && balances.balances.length > 0) {
      return balances.balances.map((b) => {
        const totalQuota = (b.allocatedDays || 0) + (b.carriedForwardDays || 0);
        const pending = b.pendingDays || 0;
        const available = Math.max(0, (b.remainingDays || 0) - pending);
        const codeUpper = String(b.code || '').toUpperCase();
        const isQuotaExempt = ['DL', 'DUTY', 'DUTY_LEAVE', 'CO', 'COMP', 'COMPENSATORY', 'UL', 'UNPAID', 'NOPAY', 'NO_PAY'].includes(codeUpper);
        return {
          type: b.code || b.leaveTypeName,
          id: b.leaveTypeId,
          code: b.code,
          label: b.leaveTypeName,
          desc:
            totalQuota > 0 && !isQuotaExempt
              ? `${available} of ${totalQuota} days available`
              : b.notes || 'Official Leave • Quota-Free',
          color: b.color || colors.primary,
          remainingDays: b.remainingDays,
          allocatedDays: b.allocatedDays,
          carriedForwardDays: b.carriedForwardDays || 0,
          isPaid: b.isPaid,
          pendingDays: pending,
          isQuotaExempt,
          workCoverMode: b.workCoverMode,
        };
      });
    }

    return FALLBACK_LEAVE_TYPES;
  }, [balances, colors.primary]);

  const selectedTypeItem = useMemo(() => {
    return availableLeaveTypes.find((t) => t.type === selectedType || t.code === selectedType) || availableLeaveTypes[0];
  }, [availableLeaveTypes, selectedType]);

  // Resolve Work Cover Mode ('none' | 'optional' | 'mandatory') from balance item or cloud leave categories
  const workCoverMode: WorkCoverMode = useMemo(() => {
    const fromItem = (selectedTypeItem as any)?.workCoverMode;
    if (fromItem && ['none', 'optional', 'mandatory'].includes(String(fromItem).toLowerCase())) {
      return String(fromItem).toLowerCase() as WorkCoverMode;
    }
    const selId = String(selectedTypeItem?.id || '').trim();
    const selCode = String(selectedTypeItem?.code || '').trim().toUpperCase();
    const selLabel = String(selectedTypeItem?.label || '').trim().toLowerCase();
    for (const cat of leaveCategories || []) {
      for (const lt of cat.leaveTypes || []) {
        const match =
          (selId && String(lt.id) === selId) ||
          (selCode && String(lt.code || '').toUpperCase() === selCode) ||
          (selLabel && String(lt.name || '').trim().toLowerCase() === selLabel);
        if (match) {
          const m = String(lt.workCoverMode || lt.work_cover_mode || 'optional').toLowerCase();
          if (['none', 'optional', 'mandatory'].includes(m)) {
            return m as WorkCoverMode;
          }
        }
      }
    }
    return 'optional';
  }, [selectedTypeItem, leaveCategories]);

  // All colleagues (excluding current user): own department members FIRST, then other departments
  const allColleagues = useMemo(() => {
    const myDeptName = String(user?.department || 'General').trim() || 'General';
    const myDeptLower = myDeptName.toLowerCase();
    const myCleanIds = new Set(
      [user?.uid, user?.rawUserId, user?.fingerprintId, user?.fingerprint_id]
        .filter(Boolean)
        .map((v) => String(v).replace(/^emp_/, '').trim())
    );
    return (orgEmployees || [])
      .filter((emp) => {
        const empId = String(emp.userId || emp.user_id || emp.fingerprintId || emp.id || '')
          .replace(/^emp_/, '')
          .trim();
        return Boolean(empId) && !myCleanIds.has(empId);
      })
      .map((emp) => {
        const cleanId = String(emp.userId || emp.user_id || emp.fingerprintId || emp.id || '')
          .replace(/^emp_/, '')
          .trim();
        const empName = String(emp.name || emp.fullName || `Employee #${cleanId}`).trim();
        const empDept = String(emp.department || 'General').trim() || 'General';
        return {
          id: cleanId,
          name: empName,
          department: empDept,
          isOwnDept: empDept.toLowerCase() === myDeptLower,
          role: String(emp.role || empDept || 'Staff').trim(),
        };
      })
      .sort((a, b) => {
        if (a.isOwnDept !== b.isOwnDept) return a.isOwnDept ? -1 : 1;
        if (!a.isOwnDept && a.department.toLowerCase() !== b.department.toLowerCase()) {
          return a.department.localeCompare(b.department);
        }
        return a.name.localeCompare(b.name);
      });
  }, [orgEmployees, user]);

  const ownDeptColleagueCount = useMemo(
    () => allColleagues.filter((c) => c.isOwnDept).length,
    [allColleagues]
  );

  const workCoverOptions: DropdownOption[] = useMemo(() => {
    const myDeptName = String(user?.department || 'General').trim() || 'General';
    const list: DropdownOption[] = allColleagues.map((c) => ({
      label: c.name,
      value: c.id,
      subtitle: c.isOwnDept ? `#${c.id} • ${c.role}` : `${c.department} • #${c.id} • ${c.role}`,
      section: c.isOwnDept ? `My Department — ${myDeptName}` : 'Other Departments',
    }));
    if (workCoverMode === 'optional') {
      return [{ label: 'None (Optional)', value: '', subtitle: 'No work cover person selected' }, ...list];
    }
    return list;
  }, [allColleagues, workCoverMode, user?.department]);

  const selectedWorkCoverPerson = useMemo(() => {
    return allColleagues.find((c) => c.id === workCoverUserId) || null;
  }, [allColleagues, workCoverUserId]);

  const isManagerOrAdmin = useMemo(() => isManagerOrAdminUser(user), [user]);

  // Check if the applicant is an assigned Stage 1 Approver for their own department -> request bypasses Stage 1 straight to Stage 2
  const isApplicantStage1Approver = useMemo(() => {
    if (!user) return false;
    const myDeptLower = String(user.department || 'General').trim().toLowerCase();
    const myCleanIds = new Set(
      [user.uid, user.rawUserId, user.fingerprintId, user.fingerprint_id]
        .filter(Boolean)
        .map((v) => String(v).replace(/^emp_/, '').trim())
    );
    const deptA1Ids = parseApproverIds(
      myDeptInfo?.approver1Ids?.length ? myDeptInfo.approver1Ids : myDeptInfo?.approver1Id
    );
    if (deptA1Ids.some((id) => myCleanIds.has(id))) return true;
    return (approverInfo?.stage1Departments || []).some(
      (d) => String(d || '').trim().toLowerCase() === myDeptLower
    );
  }, [user, myDeptInfo, approverInfo]);

  // Check if the current user is assigned as Work Cover for someone else on the selected dates
  const workCoverDateConflict = useMemo(() => {
    if (!startDate || !user) return null;
    const reqEnd = endDate || startDate;
    const myCleanIds = new Set(
      [user.uid, user.rawUserId, user.fingerprintId, user.fingerprint_id]
        .filter(Boolean)
        .map((v) => String(v).replace(/^emp_/, '').trim())
    );
    if (myCleanIds.size === 0) return null;

    return (
      (orgRequests || []).find((req) => {
        const wcId = String(req.workCoverUserId || req.work_cover_user_id || '')
          .replace(/^emp_/, '')
          .trim();
        if (!wcId || !myCleanIds.has(wcId)) return false;
        const st = String(req.status || '').toLowerCase();
        if (st === 'rejected' || st === 'cancelled') return false;
        const cStart = req.startDate || req.start_date || '';
        const cEnd = req.endDate || req.end_date || cStart;
        if (!cStart) return false;
        return cStart <= reqEnd && cEnd >= startDate;
      }) || null
    );
  }, [startDate, endDate, user, orgRequests]);

  const now = new Date();
  const currentYear = now.getFullYear();
  const todayStr = `${currentYear}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const calendarMinDate = todayStr;
  const calendarMaxDate = `${currentYear + 1}-12-31`;

  // Holiday date list for working day exclusions
  const holidayDateStrings = useMemo(() => holidays.map((h) => h.date), [holidays]);

  // Working days count
  const calculatedWorkingDays = useMemo(() => {
    if (!startDate) return 0;
    if (isHalfDay) return 0.5;
    const end = endDate || startDate;
    return calculateWorkingDays(startDate, end, holidayDateStrings);
  }, [startDate, endDate, isHalfDay, holidayDateStrings]);

  // Balance Check
  const isSelectedQuotaExempt = useMemo(() => {
    if (!selectedTypeItem) return false;
    const codeUpper = String(selectedTypeItem.code || selectedType || '').toUpperCase();
    return (
      Boolean((selectedTypeItem as any).isQuotaExempt) ||
      ['DL', 'DUTY', 'DUTY_LEAVE', 'CO', 'COMP', 'COMPENSATORY', 'UL', 'UNPAID', 'NOPAY', 'NO_PAY'].includes(codeUpper)
    );
  }, [selectedTypeItem, selectedType]);

  const availableBalance = useMemo(() => {
    if (!selectedTypeItem) return 0;
    const totalQuota = (selectedTypeItem.allocatedDays || 0) + ((selectedTypeItem as any).carriedForwardDays || 0);
    if (isSelectedQuotaExempt || (totalQuota === 0 && selectedTypeItem.remainingDays === 0)) {
      return 999;
    }
    const pending = (selectedTypeItem as any).pendingDays || 0;
    return Math.max(0, selectedTypeItem.remainingDays - pending);
  }, [selectedTypeItem, isSelectedQuotaExempt]);

  const hasExceededBalance =
    selectedTypeItem &&
    !isSelectedQuotaExempt &&
    ((selectedTypeItem.allocatedDays || 0) + ((selectedTypeItem as any).carriedForwardDays || 0)) > 0 &&
    calculatedWorkingDays > availableBalance;

  // Calendar Day Press Handler
  const handleDayPress = (day: { dateString: string }) => {
    triggerHaptic.selection();
    setErrorMessage('');

    if (!startDate || (startDate && endDate)) {
      setStartDate(day.dateString);
      setEndDate(null);
    } else if (startDate && !endDate) {
      if (day.dateString < startDate) {
        setStartDate(day.dateString);
        setEndDate(null);
      } else {
        setEndDate(day.dateString);
      }
    }
  };

  // Pick Document
  const handlePickDocument = async () => {
    try {
      triggerHaptic.light();
      const res = await DocumentPicker.getDocumentAsync({
        type: ['*/*'],
        copyToCacheDirectory: true,
      });

      if (!res.canceled && res.assets && res.assets.length > 0) {
        const file = res.assets[0];
        setAttachment({ name: file.name, uri: file.uri });
      }
    } catch {
      // Pick cancelled
    }
  };

  // Submit Application
  const handleSubmit = async () => {
    if (!user) return;
    if (!startDate) {
      setErrorMessage('Please select leave start and end dates from the calendar.');
      triggerHaptic.error();
      return;
    }
    if (calculatedWorkingDays <= 0) {
      setErrorMessage('Selected dates have 0 working days (weekends or company holidays).');
      triggerHaptic.error();
      return;
    }
    if (startDate < todayStr) {
      setErrorMessage('Previous/past leave applications can only be submitted through the Attendance System web app.');
      triggerHaptic.error();
      return;
    }
    if (hasExceededBalance) {
      setErrorMessage(
        `Insufficient ${selectedTypeItem?.label || selectedType} balance. You have ${availableBalance} day(s) available, but requested ${calculatedWorkingDays} day(s).`
      );
      triggerHaptic.error();
      return;
    }
    if (workCoverDateConflict && !isManagerOrAdmin) {
      const cStart = workCoverDateConflict.startDate || workCoverDateConflict.start_date;
      const cEnd = workCoverDateConflict.endDate || workCoverDateConflict.end_date || cStart;
      const rangeText = cStart === cEnd ? cStart : `${cStart} to ${cEnd}`;
      setErrorMessage(
        `You are assigned as Work Cover for ${workCoverDateConflict.userName || 'a colleague'} (${rangeText}). Only a Manager or Admin can apply leave for you on these dates.`
      );
      triggerHaptic.error();
      return;
    }
    if (workCoverMode === 'mandatory' && !workCoverUserId) {
      setErrorMessage(
        allColleagues.length === 0
          ? `Work cover person is mandatory for ${selectedTypeItem?.label || selectedType}, but no colleagues were found. Please contact HR/Admin.`
          : `Please select a Work Cover Person for ${selectedTypeItem?.label || selectedType}.`
      );
      triggerHaptic.error();
      return;
    }
    if (!reason.trim()) {
      setErrorMessage('Please provide a reason for your leave request.');
      triggerHaptic.error();
      return;
    }

    setErrorMessage('');
    setIsSubmitting(true);

    try {
      const fpId = user.fingerprintId || user.fingerprint_id || user.rawUserId;
      await leaveService.applyForLeave({
        userId: user.uid,
        userName: user.fullName || 'Employee',
        userAvatar: user.avatarUrl || '',
        department: user.department || 'General',
        leaveType: selectedTypeItem?.type || selectedType,
        leaveTypeId: selectedTypeItem?.id || '',
        leaveTypeCode: selectedTypeItem?.code || '',
        leaveTypeName: selectedTypeItem?.label || '',
        leaveColor: selectedTypeItem?.color || '',
        fingerprintId: fpId || '',
        rawUserId: user.rawUserId || fpId || '',
        organizationId: user.orgId || '',
        startDate,
        endDate: endDate || startDate,
        isHalfDay,
        halfDayPeriod: isHalfDay ? halfDayPeriod : undefined,
        totalDays: calculatedWorkingDays,
        reason: reason.trim(),
        workCoverUserId: workCoverMode === 'none' ? undefined : workCoverUserId || undefined,
        workCoverUserName:
          workCoverMode === 'none' ? undefined : selectedWorkCoverPerson?.name || undefined,
        attachmentName: attachment?.name || '',
        attachmentUrl: attachment?.uri || '',
        deptApprover1Id: myDeptInfo?.approver1Ids?.length
          ? myDeptInfo.approver1Ids.join(',')
          : myDeptInfo?.approver1Id || '',
        deptApprover1Name: myDeptInfo?.approver1Name || '',
        deptApprover2Id: myDeptInfo?.approver2Ids?.length
          ? myDeptInfo.approver2Ids.join(',')
          : myDeptInfo?.approver2Id || '',
        deptApprover2Name: myDeptInfo?.approver2Name || '',
        stage1Bypassed: isApplicantStage1Approver,
      });

      triggerHaptic.success();
      toast.success(
        isApplicantStage1Approver ? 'Sent directly to Stage 2' : 'Leave request submitted',
        isApplicantStage1Approver
          ? `${calculatedWorkingDays} day(s) of ${selectedTypeItem?.label || selectedType} routed straight to Stage 2 Confirmation.`
          : `${calculatedWorkingDays} day(s) of ${selectedTypeItem?.label || selectedType} sent for approval.`
      );
      navigation.navigate('Leaves');

      // Reset Form
      setStartDate(null);
      setEndDate(null);
      setIsHalfDay(false);
      setWorkCoverUserId('');
      setReason('');
      setAttachment(null);
    } catch (err: any) {
      triggerHaptic.error();
      setErrorMessage(err.message || 'Failed to submit leave request');
      toast.error('Could not submit leave', err.message || 'Failed to submit leave request');
    } finally {
      setIsSubmitting(false);
    }
  };

  const markedDates = useMemo(() => {
    const primary = selectedTypeItem?.color || palette.leaveTypes[selectedType]?.color || colors.primary;
    return getMarkedRange(startDate, endDate, primary);
  }, [startDate, endDate, selectedType, selectedTypeItem, colors.primary]);

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      style={[styles.container, { backgroundColor: colors.background }]}
    >
      <ScrollView
        contentContainerStyle={[
          styles.scrollContent,
          {
            paddingTop: Math.max(insets.top, 16) + 12,
            paddingBottom: insets.bottom + 100,
          },
        ]}
        keyboardShouldPersistTaps="handled"
      >
        {/* Header */}
        <View style={styles.header}>
          <Text style={[typography.h1, { color: colors.textPrimary }]}>
            Apply for Leave
          </Text>
          <Text style={[typography.body1, { color: colors.textSecondary, marginTop: 2 }]}>
            Submit time-off requests for 2-stage department review
          </Text>
        </View>

        {/* Department 2-Stage Approval Chain Banner */}
        <View
          style={{
            backgroundColor: colors.card,
            borderColor: colors.border,
            borderWidth: 1,
            borderRadius: borderRadius.md,
            padding: 12,
            marginBottom: 14,
            gap: 6,
          }}
        >
          <Text style={[typography.caption, { color: colors.primary, fontWeight: '800' }]}>
            DEPARTMENT APPROVAL WORKFLOW • {user?.department || 'General'}
          </Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <Text style={[typography.caption, { color: colors.textSecondary }]}>
              1️⃣ Stage 1:{' '}
              <Text style={{ color: colors.textPrimary, fontWeight: '700' }}>
                {myDeptInfo?.approver1Name || 'Department Approver'}
              </Text>
            </Text>
            <Text style={[typography.caption, { color: colors.textTertiary }]}>→</Text>
            <Text style={[typography.caption, { color: colors.textSecondary }]}>
              2️⃣ Stage 2:{' '}
              <Text style={{ color: colors.textPrimary, fontWeight: '700' }}>
                {myDeptInfo?.approver2Name || 'Final Confirmation'}
              </Text>
            </Text>
          </View>
        </View>

        {/* Error Notification Banner */}
        {errorMessage ? (
          <View
            style={[
              styles.errorBanner,
              {
                backgroundColor: colors.dangerBg,
                borderColor: colors.danger,
                borderRadius: borderRadius.md,
              },
            ]}
          >
            <AlertCircle size={16} color={colors.danger} />
            <Text style={[typography.caption, { color: colors.danger, flex: 1, fontWeight: '600' }]}>
              {errorMessage}
            </Text>
          </View>
        ) : null}

        {/* 1. Leave Type Pills */}
        <View style={styles.section}>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
            <Text style={[typography.subtitle1, { color: colors.textPrimary }]}>
              1. Select Leave Category
            </Text>
            {balances?.leaveCategoryName ? (
              <View
                style={[
                  styles.categoryPill,
                  {
                    backgroundColor: (balances.leaveCategoryColor || colors.primary) + '20',
                    borderRadius: borderRadius.sm,
                  },
                ]}
              >
                <Text
                  style={[
                    typography.caption,
                    { color: balances.leaveCategoryColor || colors.primary, fontWeight: '700', fontSize: 10 },
                  ]}
                >
                  {balances.leaveCategoryName}
                </Text>
              </View>
            ) : null}
          </View>
          <View style={styles.typeGrid}>
            {availableLeaveTypes.map((item) => {
              const activeKey = selectedTypeItem?.type || selectedType;
              const isSelected = activeKey === item.type || (Boolean(item.code) && activeKey === item.code);
              const itemColor = item.color || colors.primary;
              const lightBg = itemColor + '18';
              return (
                <Pressable
                  key={item.type + '_' + item.id}
                  onPress={() => {
                    triggerHaptic.selection();
                    setSelectedType(item.type);
                    setErrorMessage('');
                  }}
                  style={[
                    styles.typeCard,
                    {
                      backgroundColor: isSelected ? lightBg : colors.card,
                      borderColor: isSelected ? itemColor : colors.border,
                      borderWidth: isSelected ? 2 : 1,
                      borderRadius: borderRadius.md,
                    },
                  ]}
                >
                  <View style={styles.typeCardTop}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flex: 1 }}>
                      <Text
                        style={[
                          typography.subtitle2,
                          { color: isSelected ? itemColor : colors.textPrimary, fontWeight: '700' },
                        ]}
                        numberOfLines={1}
                      >
                        {item.label}
                      </Text>
                      {item.code ? (
                        <View
                          style={[
                            styles.codeBadge,
                            { backgroundColor: itemColor + '22', borderRadius: borderRadius.xs },
                          ]}
                        >
                          <Text style={[typography.caption, { color: itemColor, fontSize: 9, fontWeight: '800' }]}>
                            {item.code}
                          </Text>
                        </View>
                      ) : null}
                    </View>
                    {isSelected && (
                      <View
                        style={[
                          styles.checkBadge,
                          { backgroundColor: itemColor, borderRadius: borderRadius.full },
                        ]}
                      >
                        <Check size={11} color="#FFFFFF" strokeWidth={3} />
                      </View>
                    )}
                  </View>
                  <Text
                    style={[
                      typography.caption,
                      { color: isSelected ? itemColor : colors.textSecondary, fontSize: 11, marginTop: 2 },
                    ]}
                  >
                    {item.desc}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          {/* Balance Pill Preview */}
          <View
            style={[
              styles.balancePill,
              {
                backgroundColor: colors.surfaceSubtle,
                borderRadius: borderRadius.md,
              },
            ]}
          >
            <Text style={[typography.body2, { color: colors.textSecondary }]}>
              Available balance:{' '}
              <Text style={{ fontWeight: '700', color: colors.textPrimary }}>
                {isSelectedQuotaExempt || availableBalance === 999 ? 'Unlimited' : `${availableBalance} days`}
              </Text>
            </Text>
          </View>
        </View>

        {/* 2. Calendar Range Picker */}
        <View style={styles.section}>
          <Text style={[typography.subtitle1, { color: colors.textPrimary, marginBottom: 10 }]}>
            2. Choose Date Range
          </Text>
          <View
            style={[
              styles.calendarCard,
              {
                backgroundColor: colors.card,
                borderColor: colors.border,
                borderRadius: borderRadius.lg,
              },
            ]}
          >
            <CalendarPicker
              markingType="period"
              markedDates={markedDates}
              onDayPress={handleDayPress}
              minDate={calendarMinDate}
              maxDate={calendarMaxDate}
              theme={{
                calendarBackground: 'transparent',
                textSectionTitleColor: colors.textSecondary,
                dayTextColor: colors.textPrimary,
                todayTextColor: colors.primary,
                selectedDayTextColor: '#FFFFFF',
                monthTextColor: colors.textPrimary,
                arrowColor: colors.primary,
                textDisabledColor: colors.textTertiary,
              }}
            />
          </View>

          {/* Range & Working Days Pill */}
          <View
            style={[
              styles.calculationBox,
              {
                backgroundColor: hasExceededBalance ? colors.dangerBg : colors.surfaceSubtle,
                borderColor: hasExceededBalance ? colors.danger : colors.border,
                borderRadius: borderRadius.md,
              },
            ]}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flex: 1 }}>
              <CalendarIcon
                size={16}
                color={hasExceededBalance ? colors.danger : colors.primary}
              />
              <Text
                style={[
                  typography.subtitle2,
                  { color: hasExceededBalance ? colors.danger : colors.textPrimary },
                ]}
              >
                {startDate
                  ? `${formatDate(startDate)} ${endDate ? `→ ${formatDate(endDate)}` : ''}`
                  : 'Tap dates above to select range'}
              </Text>
            </View>

            <View
              style={[
                styles.totalDaysBadge,
                {
                  backgroundColor: hasExceededBalance ? colors.danger : colors.primary,
                  borderRadius: borderRadius.full,
                },
              ]}
            >
              <Text style={[typography.caption, { color: '#FFFFFF', fontWeight: '700' }]}>
                {calculatedWorkingDays} {calculatedWorkingDays === 1 ? 'Working Day' : 'Working Days'}
              </Text>
            </View>
          </View>

          {hasExceededBalance && (
            <Text style={[typography.caption, { color: colors.danger, marginTop: 6 }]}>
              Requested days ({calculatedWorkingDays}) exceed your remaining balance ({availableBalance}).
            </Text>
          )}

          {workCoverDateConflict && !isManagerOrAdmin && (
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 6,
                marginTop: 8,
                padding: 10,
                backgroundColor: colors.dangerBg,
                borderColor: colors.danger,
                borderWidth: 1,
                borderRadius: borderRadius.md,
              }}
            >
              <AlertCircle size={15} color={colors.danger} />
              <Text style={[typography.caption, { color: colors.danger, flex: 1, fontWeight: '600' }]}>
                You are assigned as Work Cover for {workCoverDateConflict.userName || 'a colleague'} ({workCoverDateConflict.startDate}
                {workCoverDateConflict.endDate && workCoverDateConflict.endDate !== workCoverDateConflict.startDate
                  ? ` to ${workCoverDateConflict.endDate}`
                  : ''}
                ). Only a Manager or Admin can submit leave for you on these dates.
              </Text>
            </View>
          )}
        </View>

        {/* 3. Half-Day Toggle */}
        <View
          style={[
            styles.halfDaySection,
            {
              backgroundColor: colors.card,
              borderColor: colors.border,
              borderRadius: borderRadius.lg,
            },
          ]}
        >
          <View style={styles.halfDayTopRow}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1 }}>
              <Clock size={16} color={colors.primary} />
              <View>
                <Text style={[typography.subtitle2, { color: colors.textPrimary }]}>
                  Half-Day Leave
                </Text>
                <Text style={[typography.caption, { color: colors.textSecondary }]}>
                  Count as 0.5 working day
                </Text>
              </View>
            </View>

            <Pressable
              onPress={() => {
                triggerHaptic.selection();
                setIsHalfDay(!isHalfDay);
              }}
              style={[
                styles.toggleSwitch,
                {
                  backgroundColor: isHalfDay ? colors.primary : colors.surfaceSubtle,
                  borderRadius: borderRadius.full,
                },
              ]}
            >
              <View
                style={[
                  styles.toggleThumb,
                  {
                    backgroundColor: '#FFFFFF',
                    transform: [{ translateX: isHalfDay ? 18 : 2 }],
                  },
                ]}
              />
            </Pressable>
          </View>

          {isHalfDay && (
            <View style={styles.periodRow}>
              <Pressable
                onPress={() => setHalfDayPeriod('first_half')}
                style={[
                  styles.periodTab,
                  {
                    backgroundColor:
                      halfDayPeriod === 'first_half' ? colors.primaryLight : colors.surfaceSubtle,
                    borderRadius: borderRadius.md,
                  },
                ]}
              >
                <Text
                  style={[
                    typography.caption,
                    {
                      color: halfDayPeriod === 'first_half' ? '#FFFFFF' : colors.textSecondary,
                      fontWeight: '700',
                    },
                  ]}
                >
                  1st Half (Morning)
                </Text>
              </Pressable>

              <Pressable
                onPress={() => setHalfDayPeriod('second_half')}
                style={[
                  styles.periodTab,
                  {
                    backgroundColor:
                      halfDayPeriod === 'second_half' ? colors.primaryLight : colors.surfaceSubtle,
                    borderRadius: borderRadius.md,
                  },
                ]}
              >
                <Text
                  style={[
                    typography.caption,
                    {
                      color: halfDayPeriod === 'second_half' ? '#FFFFFF' : colors.textSecondary,
                      fontWeight: '700',
                    },
                  ]}
                >
                  2nd Half (Afternoon)
                </Text>
              </Pressable>
            </View>
          )}
        </View>

        {/* Work Cover Person Selector (Configured per Leave Type) */}
        {workCoverMode !== 'none' && (
          <View style={styles.section}>
            <View style={styles.labelWithCounter}>
              <Text style={[typography.subtitle1, { color: colors.textPrimary }]}>
                Work Cover Person
              </Text>
              <View
                style={{
                  backgroundColor:
                    workCoverMode === 'mandatory' ? colors.warningBg : colors.surfaceSubtle,
                  borderColor:
                    workCoverMode === 'mandatory' ? colors.warning : colors.border,
                  borderWidth: 1,
                  paddingHorizontal: 8,
                  paddingVertical: 2,
                  borderRadius: borderRadius.full,
                }}
              >
                <Text
                  style={[
                    typography.caption,
                    {
                      color:
                        workCoverMode === 'mandatory' ? colors.warning : colors.textSecondary,
                      fontWeight: '700',
                      fontSize: 10,
                    },
                  ]}
                >
                  {workCoverMode === 'mandatory' ? 'REQUIRED' : 'OPTIONAL'}
                </Text>
              </View>
            </View>

            <DropdownSelect
              modalTitle="Select Work Cover Person"
              value={workCoverUserId}
              options={workCoverOptions}
              onSelect={(val) => {
                setWorkCoverUserId(val);
                if (errorMessage) setErrorMessage('');
              }}
              placeholder={
                allColleagues.length > 0
                  ? `Search or select colleague (${user?.department || 'General'} first)...`
                  : 'No colleagues found'
              }
              leftIcon={<UserCheck size={16} color={colors.primary} />}
              preserveCustomValue={false}
              searchable
              searchPlaceholder="Search by name, #ID, or department..."
            />

            <Text
              style={[
                typography.caption,
                {
                  color:
                    workCoverMode === 'mandatory' && allColleagues.length === 0
                      ? colors.danger
                      : colors.textTertiary,
                  marginTop: 6,
                },
              ]}
            >
              {allColleagues.length > 0
                ? `${ownDeptColleagueCount} in ${user?.department || 'General'} • ${allColleagues.length - ownDeptColleagueCount} in other departments`
                : 'No other employees found in organization directory.'}
            </Text>
          </View>
        )}

        {/* Stage 1 Approver Direct-to-Stage-2 Routing Notice */}
        {isApplicantStage1Approver && (
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: 8,
              padding: 12,
              marginBottom: 14,
              backgroundColor: colors.primary + '14',
              borderColor: colors.primary + '45',
              borderWidth: 1,
              borderRadius: borderRadius.md,
            }}
          >
            <ShieldCheck size={17} color={colors.primary} />
            <Text style={[typography.caption, { color: colors.textPrimary, flex: 1, fontWeight: '600' }]}>
              Direct to Stage 2: As a Stage 1 Approver for {user?.department || 'your department'}, this request will bypass Stage 1 and go straight to{' '}
              <Text style={{ fontWeight: '800', color: colors.primary }}>
                {myDeptInfo?.approver2Name || 'Stage 2 Confirmer'}
              </Text>
              .
            </Text>
          </View>
        )}

        {/* 4. Reason Text Area */}
        <View style={styles.section}>
          <View style={styles.labelWithCounter}>
            <Text style={[typography.subtitle1, { color: colors.textPrimary }]}>
              3. Reason for Absence
            </Text>
            <Text style={[typography.caption, { color: colors.textTertiary }]}>
              {reason.length}/200
            </Text>
          </View>
          <TextInput
            value={reason}
            onChangeText={(t) => setReason(t.slice(0, 200))}
            placeholder="e.g. Attending a family milestone. Handover documentation shared on Slack."
            placeholderTextColor={colors.textTertiary}
            multiline
            numberOfLines={4}
            style={[
              styles.reasonArea,
              {
                backgroundColor: colors.inputBg,
                borderColor: colors.inputBorder,
                color: colors.textPrimary,
                borderRadius: borderRadius.md,
              },
            ]}
          />
        </View>

        {/* 5. Supporting Document Picker */}
        <View style={styles.section}>
          <Text style={[typography.subtitle1, { color: colors.textPrimary, marginBottom: 8 }]}>
            4. Supporting Document (Optional)
          </Text>
          {attachment ? (
            <View
              style={[
                styles.attachedFileBox,
                {
                  backgroundColor: colors.surfaceSubtle,
                  borderColor: colors.border,
                  borderRadius: borderRadius.md,
                },
              ]}
            >
              <FileText size={18} color={colors.primary} />
              <Text
                numberOfLines={1}
                style={[typography.subtitle2, { color: colors.textPrimary, flex: 1 }]}
              >
                {attachment.name}
              </Text>
              <Pressable onPress={() => setAttachment(null)} style={styles.removeFileBtn}>
                <X size={16} color={colors.danger} />
              </Pressable>
            </View>
          ) : (
            <Pressable
              onPress={handlePickDocument}
              style={[
                styles.attachmentBtn,
                {
                  borderColor: colors.border,
                  backgroundColor: colors.card,
                  borderRadius: borderRadius.md,
                },
              ]}
            >
              <Paperclip size={16} color={colors.primary} />
              <Text style={[typography.subtitle2, { color: colors.primary }]}>
                Attach Medical Note / Flight Ticket
              </Text>
            </Pressable>
          )}
        </View>

        {/* Submit Button */}
        <CustomButton
          title="Submit Leave Request"
          size="lg"
          loading={isSubmitting}
          disabled={hasExceededBalance || calculatedWorkingDays === 0}
          onPress={handleSubmit}
          style={{ marginTop: 12 }}
        />
      </ScrollView>
    </KeyboardAvoidingView>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: 18,
    gap: 18,
    width: '100%',
    maxWidth: 680,
    alignSelf: 'center',
  },
  header: {
    marginBottom: 4,
  },
  errorBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    padding: 12,
    borderWidth: 1,
  },
  section: {},
  typeGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  typeCard: {
    flex: 1,
    minWidth: '46%',
    padding: 12,
    gap: 4,
  },
  typeCardTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  categoryPill: {
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  codeBadge: {
    paddingHorizontal: 5,
    paddingVertical: 1,
  },
  checkBadge: {
    width: 18,
    height: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  balancePill: {
    padding: 10,
    marginTop: 10,
    alignItems: 'center',
  },
  calendarCard: {
    borderWidth: 1,
    padding: 8,
  },
  calculationBox: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: 12,
    borderWidth: 1,
    marginTop: 10,
  },
  totalDaysBadge: {
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  halfDaySection: {
    padding: 14,
    borderWidth: 1,
    gap: 12,
  },
  halfDayTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  toggleSwitch: {
    width: 44,
    height: 24,
    justifyContent: 'center',
  },
  toggleThumb: {
    width: 20,
    height: 20,
    borderRadius: 10,
  },
  periodRow: {
    flexDirection: 'row',
    gap: 10,
  },
  periodTab: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 8,
  },
  labelWithCounter: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  reasonArea: {
    borderWidth: 1,
    padding: 12,
    fontSize: 14,
    minHeight: 80,
    textAlignVertical: 'top',
  },
  attachmentBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 14,
    borderWidth: 1.5,
    borderStyle: 'dashed',
  },
  attachedFileBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 12,
    borderWidth: 1,
  },
  removeFileBtn: {
    padding: 4,
  },
});
