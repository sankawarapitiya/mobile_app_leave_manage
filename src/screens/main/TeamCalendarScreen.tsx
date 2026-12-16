import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  FlatList,
  Image,
  Pressable,
  TextInput,
  Platform,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Calendar as CalendarPicker } from 'react-native-calendars';
import {
  Users,
  CalendarCheck,
  Building2,
  Search,
  X,
  ShieldCheck,
  ChevronDown,
  ChevronUp,
} from 'lucide-react-native';
import { useShallow } from 'zustand/react/shallow';
import { useTheme } from '../../theme/ThemeContext';
import { useAuthStore } from '../../store/useAuthStore';
import { leaveService } from '../../services/firebase/leaveService';
import { LeaveRequest } from '../../types';
import { formatDate, parseISODate, toISODateString } from '../../utils/dateUtils';
import { triggerHaptic } from '../../utils/haptics';
import { isManagerOrAdminUser, parseApproverIds } from '../../utils/userUtils';
import { palette } from '../../theme/colors';

interface OrgEmployeeItem {
  id: string;
  userId?: string;
  name?: string;
  department?: string;
  employeeServiceId?: string;
  role?: string;
  isActive?: boolean;
  employmentStatus?: string;
}

export const TeamCalendarScreen: React.FC = () => {
  const insets = useSafeAreaInsets();
  const { colors, typography, borderRadius } = useTheme();
  const { user, activeRole, currentOrgId, currentOrgName, departments, loadDepartments, rbacPolicy, canAccessModule } = useAuthStore(
    useShallow((s) => ({
      user: s.user,
      activeRole: s.activeRole,
      currentOrgId: s.currentOrgId,
      currentOrgName: s.currentOrgName,
      departments: s.departments,
      loadDepartments: s.loadDepartments,
      rbacPolicy: s.rbacPolicy,
      canAccessModule: s.canAccessModule,
    }))
  );

  void rbacPolicy;
  const canViewEmployeeDirectory = canAccessModule('employees', 'view');

  const [activeTab, setActiveTab] = useState<'departments' | 'calendar' | 'directory'>('departments');
  const [expandedDept, setExpandedDept] = useState<string | null>(null);
  const [teamRequests, setTeamRequests] = useState<LeaveRequest[]>([]);
  const [orgEmployees, setOrgEmployees] = useState<OrgEmployeeItem[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedDate, setSelectedDate] = useState<string>(
    toISODateString(new Date())
  );

  const userDept = user?.department || 'General';
  const isManagerView = activeRole === 'manager' || isManagerOrAdminUser(user);

  useEffect(() => {
    loadDepartments();
    // 1. Subscribe to partition team leaves (managers see org-wide schedule)
    const targetDept = isManagerView || userDept.toLowerCase() === 'administration' ? 'ALL' : userDept;
    const unsubLeaves = leaveService.subscribeToTeamLeaves(
      targetDept,
      setTeamRequests,
      currentOrgId
    );

    // 2. Subscribe to organization employee directory
    const unsubEmployees = leaveService.subscribeToOrganizationEmployees(
      currentOrgId,
      (data) => setOrgEmployees(data || [])
    );

    return () => {
      unsubLeaves();
      unsubEmployees();
    };
  }, [userDept, isManagerView, currentOrgId, loadDepartments]);

  // Build calendar marks for every day spanned by approved team leaves
  const markedDates = useMemo(() => {
    const marks: Record<string, any> = {};

    teamRequests.forEach((req) => {
      if (!req.startDate) return;
      const dotColor = palette.leaveTypes[req.leaveType]?.color || colors.primary;
      const start = parseISODate(req.startDate);
      const end = req.endDate ? parseISODate(req.endDate) : start;
      if (isNaN(start.getTime())) return;

      const maxEnd = !isNaN(end.getTime()) && end >= start ? end : start;
      const cursor = new Date(start);
      let steps = 0;
      while (cursor <= maxEnd && steps < 60) {
        const iso = toISODateString(cursor);
        if (!marks[iso]) {
          marks[iso] = { marked: true, dotColor };
        }
        cursor.setDate(cursor.getDate() + 1);
        steps += 1;
      }
    });

    marks[selectedDate] = {
      ...(marks[selectedDate] || {}),
      selected: true,
      selectedColor: colors.primary,
    };

    return marks;
  }, [teamRequests, selectedDate, colors.primary]);

  // Who is on leave on selectedDate?
  const membersOnLeave = useMemo(() => {
    return teamRequests.filter((r) => {
      return selectedDate >= r.startDate && selectedDate <= r.endDate;
    });
  }, [teamRequests, selectedDate]);

  // Build enriched departments list combining cloud departments + orgEmployees member rosters
  const enrichedDepartments = useMemo(() => {
    const map = new Map<string, {
      id: string;
      name: string;
      code: string;
      color: string;
      approver1Id: string;
      approver1Name: string;
      approver2Id: string;
      approver2Name: string;
      members: OrgEmployeeItem[];
    }>();

    for (const d of departments || []) {
      const key = String(d.name || 'General').trim().toLowerCase();
      map.set(key, {
        id: String(d.id || key),
        name: d.name || 'General',
        code: d.code || '',
        color: d.color || colors.primary,
        approver1Id: d.approver1Id || '',
        approver1Name: d.approver1Name || '',
        approver2Id: d.approver2Id || '',
        approver2Name: d.approver2Name || '',
        members: [],
      });
    }

    for (const emp of orgEmployees || []) {
      const deptName = String(emp.department || 'General').trim() || 'General';
      const key = deptName.toLowerCase();
      if (!map.has(key)) {
        map.set(key, {
          id: `dept_${key}`,
          name: deptName,
          code: deptName.slice(0, 5).toUpperCase(),
          color: colors.primary,
          approver1Id: '',
          approver1Name: '',
          approver2Id: '',
          approver2Name: '',
          members: [],
        });
      }
      map.get(key)!.members.push(emp);
    }

    if (map.size === 0) {
      map.set('general', {
        id: 'dept_general',
        name: 'General',
        code: 'GEN',
        color: colors.primary,
        approver1Id: '',
        approver1Name: '',
        approver2Id: '',
        approver2Name: '',
        members: [],
      });
    }

    const myKey = String(userDept || 'General').trim().toLowerCase();
    return Array.from(map.values()).sort((a, b) => {
      const aMine = a.name.toLowerCase() === myKey ? -1 : 0;
      const bMine = b.name.toLowerCase() === myKey ? -1 : 0;
      if (aMine !== bMine) return aMine - bMine;
      return a.name.localeCompare(b.name);
    });
  }, [departments, orgEmployees, userDept, colors.primary]);

  // Filtered employees for directory
  const filteredEmployees = useMemo(() => {
    if (!searchQuery.trim()) return orgEmployees;
    const q = searchQuery.toLowerCase().trim();
    return orgEmployees.filter(
      (emp) =>
        (emp.name && emp.name.toLowerCase().includes(q)) ||
        (emp.department && emp.department.toLowerCase().includes(q)) ||
        (emp.userId && String(emp.userId).includes(q)) ||
        (emp.employeeServiceId && emp.employeeServiceId.toLowerCase().includes(q))
    );
  }, [orgEmployees, searchQuery]);

  const employeeKeyExtractor = useCallback(
    (emp: OrgEmployeeItem) => String(emp.id || emp.userId || emp.name || ''),
    []
  );

  const renderEmployeeRow = useCallback(
    ({ item: emp }: { item: OrgEmployeeItem }) => (
      <View
        style={[
          styles.employeeRowCard,
          {
            backgroundColor: colors.card,
            borderColor: colors.border,
            borderRadius: borderRadius.md,
            marginBottom: 8,
          },
        ]}
      >
        <View style={[styles.avatarFallback, { backgroundColor: colors.primaryLight }]}>
          <Text style={styles.avatarText}>
            {emp.name ? emp.name.charAt(0) : 'E'}
          </Text>
        </View>

        <View style={{ flex: 1 }}>
          <Text style={[typography.subtitle2, { color: colors.textPrimary }]} numberOfLines={1}>
            {emp.name || `User ID #${emp.userId}`}
          </Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 2 }}>
            <Text style={[typography.caption, { color: colors.textSecondary }]}>
              {emp.department || 'General'}
            </Text>
            {emp.employeeServiceId && (
              <Text style={[typography.caption, { color: colors.primary, fontWeight: '600' }]}>
                • {emp.employeeServiceId}
              </Text>
            )}
          </View>
        </View>

        <View style={{ alignItems: 'flex-end', gap: 4 }}>
          <View
            style={[
              styles.statusPill,
              {
                backgroundColor: emp.isActive !== false ? colors.successBg : colors.surfaceSubtle,
                borderRadius: borderRadius.full,
              },
            ]}
          >
            <Text
              style={[
                typography.caption,
                {
                  color: emp.isActive !== false ? colors.success : colors.textTertiary,
                  fontWeight: '700',
                  fontSize: 10,
                },
              ]}
            >
              {emp.isActive !== false ? 'ACTIVE' : 'INACTIVE'}
            </Text>
          </View>
          <Text style={[typography.caption, { color: colors.textTertiary, fontSize: 11 }]}>
            ID: {emp.userId || emp.id}
          </Text>
        </View>
      </View>
    ),
    [colors, typography, borderRadius]
  );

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
      {/* Screen Title & Organization Subheader */}
      <View style={styles.header}>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 6 }}>
          <Text style={[typography.h2, { color: colors.textPrimary }]}>
            Departments & Team
          </Text>
          <View
            style={[
              styles.orgBadgePill,
              {
                backgroundColor: colors.surfaceSubtle,
                borderRadius: borderRadius.full,
                maxWidth: '100%',
                flexShrink: 1,
              },
            ]}
          >
            <Building2 size={12} color={colors.primary} />
            <Text
              numberOfLines={1}
              style={[typography.caption, { color: colors.primary, fontWeight: '700', fontSize: 11, flexShrink: 1 }]}
            >
              {currentOrgName || 'DS Office'}
            </Text>
          </View>
        </View>

        <Text style={[typography.body2, { color: colors.textSecondary, marginTop: 2 }]}>
          {enrichedDepartments.length} departments • {orgEmployees.length} staff members
        </Text>

        {/* Segmented Mode Selector */}
        <View
          style={[
            styles.segmentContainer,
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
              setActiveTab('departments');
            }}
            style={[
              styles.segmentBtn,
              activeTab === 'departments' && {
                backgroundColor: colors.card,
                borderRadius: borderRadius.sm,
                shadowColor: colors.shadowColor,
                shadowOffset: { width: 0, height: 1 },
                shadowOpacity: 0.1,
                shadowRadius: 2,
                elevation: 2,
              },
            ]}
          >
            <Building2
              size={14}
              color={activeTab === 'departments' ? colors.primary : colors.textSecondary}
            />
            <Text
              style={[
                typography.subtitle2,
                {
                  color: activeTab === 'departments' ? colors.primary : colors.textSecondary,
                  fontWeight: activeTab === 'departments' ? '700' : '500',
                  fontSize: 12,
                },
              ]}
            >
              Departments
            </Text>
          </Pressable>

          <Pressable
            onPress={() => {
              triggerHaptic.selection();
              setActiveTab('calendar');
            }}
            style={[
              styles.segmentBtn,
              activeTab === 'calendar' && {
                backgroundColor: colors.card,
                borderRadius: borderRadius.sm,
                shadowColor: colors.shadowColor,
                shadowOffset: { width: 0, height: 1 },
                shadowOpacity: 0.1,
                shadowRadius: 2,
                elevation: 2,
              },
            ]}
          >
            <CalendarCheck
              size={14}
              color={activeTab === 'calendar' ? colors.primary : colors.textSecondary}
            />
            <Text
              style={[
                typography.subtitle2,
                {
                  color: activeTab === 'calendar' ? colors.primary : colors.textSecondary,
                  fontWeight: activeTab === 'calendar' ? '700' : '500',
                  fontSize: 12,
                },
              ]}
            >
              Schedule
            </Text>
          </Pressable>

          {canViewEmployeeDirectory && (
            <Pressable
              onPress={() => {
                triggerHaptic.selection();
                setActiveTab('directory');
              }}
              style={[
                styles.segmentBtn,
                activeTab === 'directory' && {
                  backgroundColor: colors.card,
                  borderRadius: borderRadius.sm,
                  shadowColor: colors.shadowColor,
                  shadowOffset: { width: 0, height: 1 },
                  shadowOpacity: 0.1,
                  shadowRadius: 2,
                  elevation: 2,
                },
              ]}
            >
              <Users
                size={14}
                color={activeTab === 'directory' ? colors.primary : colors.textSecondary}
              />
              <Text
                style={[
                  typography.subtitle2,
                  {
                    color: activeTab === 'directory' ? colors.primary : colors.textSecondary,
                    fontWeight: activeTab === 'directory' ? '700' : '500',
                    fontSize: 12,
                  },
                ]}
              >
                Staff ({orgEmployees.length})
              </Text>
            </Pressable>
          )}
        </View>
      </View>

      {/* Main Content Area */}
      {activeTab === 'departments' ? (
        <ScrollView
          contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: insets.bottom + 100, gap: 14 }}
          showsVerticalScrollIndicator={false}
        >
          {enrichedDepartments.map((dept) => {
            const isMyDept = dept.name.toLowerCase() === String(userDept || 'General').toLowerCase();
            const isExpanded = expandedDept === dept.id || (expandedDept === null && isMyDept);

            return (
              <View
                key={dept.id}
                style={{
                  backgroundColor: colors.card,
                  borderColor: isMyDept ? colors.primary : colors.border,
                  borderWidth: isMyDept ? 1.5 : 1,
                  borderRadius: borderRadius.lg,
                  padding: 15,
                  gap: 12,
                }}
              >
                {/* Department Header */}
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                  <View style={{ flex: 1 }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7, flexWrap: 'wrap' }}>
                      <Text style={[typography.h3, { color: colors.textPrimary }]}>
                        {dept.name}
                      </Text>
                      {dept.code ? (
                        <View
                          style={{
                            backgroundColor: colors.surfaceSubtle,
                            paddingHorizontal: 7,
                            paddingVertical: 2,
                            borderRadius: borderRadius.xs,
                          }}
                        >
                          <Text style={[typography.caption, { color: colors.textSecondary, fontWeight: '700', fontSize: 10 }]}>
                            {dept.code}
                          </Text>
                        </View>
                      ) : null}
                      {isMyDept && (
                        <View
                          style={{
                            backgroundColor: colors.primaryLight + '20',
                            paddingHorizontal: 8,
                            paddingVertical: 2,
                            borderRadius: borderRadius.full,
                          }}
                        >
                          <Text style={[typography.caption, { color: colors.primary, fontWeight: '800', fontSize: 10 }]}>
                            MY DEPARTMENT
                          </Text>
                        </View>
                      )}
                    </View>
                    <Text style={[typography.caption, { color: colors.textSecondary, marginTop: 2 }]}>
                      {dept.members.length} Department {dept.members.length === 1 ? 'Member' : 'Members'}
                    </Text>
                  </View>
                </View>

                {/* 2-Stage Leave Approval Persons Box */}
                <View
                  style={{
                    backgroundColor: colors.surfaceSubtle,
                    borderColor: colors.border,
                    borderWidth: 1,
                    borderRadius: borderRadius.md,
                    padding: 10,
                    gap: 8,
                  }}
                >
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
                    <ShieldCheck size={13} color={colors.primary} />
                    <Text style={[typography.caption, { color: colors.textSecondary, fontWeight: '800', fontSize: 10.5 }]}>
                      2-STAGE LEAVE APPROVAL PERSONS
                    </Text>
                  </View>

                  <View style={{ flexDirection: 'row', gap: 8 }}>
                    <View
                      style={{
                        flex: 1,
                        backgroundColor: colors.card,
                        borderColor: dept.approver1Id ? colors.success + '55' : colors.border,
                        borderWidth: 1,
                        borderRadius: borderRadius.sm,
                        padding: 8,
                      }}
                    >
                      <Text style={[typography.caption, { color: colors.success, fontWeight: '800', fontSize: 10 }]}>
                        1. STAGE 1 APPROVERS
                      </Text>
                      <Text
                        numberOfLines={3}
                        style={[
                          typography.subtitle2,
                          {
                            color: dept.approver1Name ? colors.textPrimary : colors.textTertiary,
                            fontSize: 12,
                            marginTop: 2,
                          },
                        ]}
                      >
                        {dept.approver1Name || 'Admin / Manager'}
                      </Text>
                      {dept.approver1Id ? (
                        <Text style={[typography.caption, { color: colors.textTertiary, fontSize: 10 }]}>
                          ID #{dept.approver1Id.split(',').join(', #')}
                        </Text>
                      ) : null}
                    </View>

                    <View
                      style={{
                        flex: 1,
                        backgroundColor: colors.card,
                        borderColor: dept.approver2Id ? colors.primary + '55' : colors.border,
                        borderWidth: 1,
                        borderRadius: borderRadius.sm,
                        padding: 8,
                      }}
                    >
                      <Text style={[typography.caption, { color: colors.primary, fontWeight: '800', fontSize: 10 }]}>
                        2. STAGE 2 CONFIRMERS
                      </Text>
                      <Text
                        numberOfLines={3}
                        style={[
                          typography.subtitle2,
                          {
                            color: dept.approver2Name ? colors.textPrimary : colors.textTertiary,
                            fontSize: 12,
                            marginTop: 2,
                          },
                        ]}
                      >
                        {dept.approver2Name || 'Single-Stage'}
                      </Text>
                      {dept.approver2Id ? (
                        <Text style={[typography.caption, { color: colors.textTertiary, fontSize: 10 }]}>
                          ID #{dept.approver2Id.split(',').join(', #')}
                        </Text>
                      ) : null}
                    </View>
                  </View>
                </View>

                {/* Collapsible Department Members Roster */}
                <Pressable
                  onPress={() => {
                    triggerHaptic.selection();
                    setExpandedDept(isExpanded ? '__none__' : dept.id);
                  }}
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    paddingTop: 2,
                  }}
                >
                  <Text style={[typography.subtitle2, { color: colors.primary, fontSize: 12.5, fontWeight: '700' }]}>
                    {isExpanded ? 'Hide' : 'View'} Department Members ({dept.members.length})
                  </Text>
                  {isExpanded ? (
                    <ChevronUp size={16} color={colors.primary} />
                  ) : (
                    <ChevronDown size={16} color={colors.primary} />
                  )}
                </Pressable>

                {isExpanded && (
                  <View style={{ gap: 6 }}>
                    {dept.members.length === 0 ? (
                      <Text style={[typography.caption, { color: colors.textTertiary, fontStyle: 'italic' }]}>
                        No employees assigned to this department yet.
                      </Text>
                    ) : (
                      dept.members.map((m) => {
                        const mId = String(m.userId || m.id || '');
                        const isS1 = parseApproverIds((dept as any).approver1Ids || dept.approver1Id).includes(mId);
                        const isS2 = parseApproverIds((dept as any).approver2Ids || dept.approver2Id).includes(mId);
                        return (
                          <View
                            key={mId + (m.name || '')}
                            style={{
                              flexDirection: 'row',
                              alignItems: 'center',
                              justifyContent: 'space-between',
                              backgroundColor: colors.surfaceSubtle,
                              paddingHorizontal: 10,
                              paddingVertical: 7,
                              borderRadius: borderRadius.sm,
                            }}
                          >
                            <View style={{ flex: 1 }}>
                              <Text style={[typography.body2, { color: colors.textPrimary, fontWeight: '600', fontSize: 13 }]}>
                                {m.name || `Employee #${mId}`}
                              </Text>
                              <Text style={[typography.caption, { color: colors.textTertiary, fontSize: 11 }]}>
                                ID #{mId} {m.role ? `• ${m.role}` : ''}
                              </Text>
                            </View>
                            <View style={{ flexDirection: 'row', gap: 4 }}>
                              {isS1 && (
                                <View style={{ backgroundColor: colors.successBg, paddingHorizontal: 6, paddingVertical: 2, borderRadius: 4 }}>
                                  <Text style={[typography.caption, { color: colors.success, fontWeight: '800', fontSize: 9.5 }]}>
                                    STAGE 1
                                  </Text>
                                </View>
                              )}
                              {isS2 && (
                                <View style={{ backgroundColor: colors.primaryLight + '22', paddingHorizontal: 6, paddingVertical: 2, borderRadius: 4 }}>
                                  <Text style={[typography.caption, { color: colors.primary, fontWeight: '800', fontSize: 9.5 }]}>
                                    STAGE 2
                                  </Text>
                                </View>
                              )}
                            </View>
                          </View>
                        );
                      })
                    )}
                  </View>
                )}
              </View>
            );
          })}
        </ScrollView>
      ) : activeTab === 'calendar' ? (
        <ScrollView contentContainerStyle={{ paddingBottom: insets.bottom + 100 }}>
          {/* Calendar Picker */}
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
              current={selectedDate}
              markedDates={markedDates}
              onDayPress={(day) => {
                triggerHaptic.selection();
                setSelectedDate(day.dateString);
              }}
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

          {/* Selected Date Header */}
          <View style={styles.selectedDateBanner}>
            <Text style={[typography.subtitle1, { color: colors.textPrimary }]}>
              Colleagues Out on {formatDate(selectedDate)}
            </Text>
            <View
              style={[
                styles.countPill,
                {
                  backgroundColor:
                    membersOnLeave.length > 0 ? colors.warningBg : colors.successBg,
                  borderRadius: borderRadius.full,
                },
              ]}
            >
              <Text
                style={[
                  typography.caption,
                  {
                    color: membersOnLeave.length > 0 ? colors.warning : colors.success,
                    fontWeight: '700',
                  },
                ]}
              >
                {membersOnLeave.length} On Leave
              </Text>
            </View>
          </View>

          {/* Members List */}
          <View style={styles.membersList}>
            {membersOnLeave.map((req) => {
              const typeConfig = palette.leaveTypes[req.leaveType];
              return (
                <View
                  key={req.id}
                  style={[
                    styles.memberCard,
                    {
                      backgroundColor: colors.card,
                      borderColor: colors.border,
                      borderRadius: borderRadius.md,
                    },
                  ]}
                >
                  {req.userAvatar ? (
                    <Image source={{ uri: req.userAvatar }} style={styles.avatar} />
                  ) : (
                    <View style={[styles.avatarFallback, { backgroundColor: colors.primary }]}>
                      <Text style={styles.avatarText}>{req.userName.charAt(0)}</Text>
                    </View>
                  )}

                  <View style={{ flex: 1 }}>
                    <Text style={[typography.subtitle2, { color: colors.textPrimary }]}>
                      {req.userName}
                    </Text>
                    <Text style={[typography.caption, { color: colors.textSecondary }]}>
                      {req.isHalfDay ? 'Half-Day' : 'Full Day'} • {req.startDate} to {req.endDate}
                    </Text>
                  </View>

                  <View
                    style={[
                      styles.typePill,
                      {
                        backgroundColor: req.leaveColor ? req.leaveColor + '20' : (typeConfig?.lightBg || colors.primaryLight),
                        borderRadius: borderRadius.full,
                      },
                    ]}
                  >
                    <Text
                      style={[
                        typography.caption,
                        { color: req.leaveColor || typeConfig?.color || colors.primary, fontWeight: '700' },
                      ]}
                    >
                      {req.leaveTypeName || typeConfig?.label || req.leaveType}
                    </Text>
                  </View>
                </View>
              );
            })}

            {membersOnLeave.length === 0 && (
              <View
                style={[
                  styles.emptyDayBox,
                  {
                    backgroundColor: colors.card,
                    borderColor: colors.border,
                    borderRadius: borderRadius.md,
                  },
                ]}
              >
                <Users size={32} color={colors.success} />
                <Text style={[typography.subtitle2, { color: colors.textPrimary, marginTop: 4 }]}>
                  Full Team Availability
                </Text>
                <Text style={[typography.caption, { color: colors.textSecondary }]}>
                  No colleagues in {userDept} are on leave on this date.
                </Text>
              </View>
            )}
          </View>
        </ScrollView>
      ) : (
        /* Staff Directory Tab (Virtualized FlatList for full staff directory) */
        <View style={{ flex: 1 }}>
          {/* Search Box */}
          <View
            style={[
              styles.searchBar,
              {
                backgroundColor: colors.card,
                borderColor: colors.border,
                borderRadius: borderRadius.md,
              },
            ]}
          >
            <Search size={16} color={colors.textTertiary} />
            <TextInput
              placeholder="Search by name, department, or ID..."
              placeholderTextColor={colors.textTertiary}
              value={searchQuery}
              onChangeText={setSearchQuery}
              style={[typography.body2, { flex: 1, color: colors.textPrimary, paddingVertical: 4 }]}
              returnKeyType="search"
            />
            {searchQuery.length > 0 && (
              <Pressable onPress={() => setSearchQuery('')} hitSlop={8}>
                <X size={16} color={colors.textTertiary} />
              </Pressable>
            )}
          </View>

          <Text style={[typography.caption, { color: colors.textSecondary, marginBottom: 12 }]}>
            Showing {filteredEmployees.length} of {orgEmployees.length} registered employees
          </Text>

          <FlatList
            data={filteredEmployees}
            keyExtractor={employeeKeyExtractor}
            renderItem={renderEmployeeRow}
            showsVerticalScrollIndicator={false}
            initialNumToRender={15}
            maxToRenderPerBatch={20}
            windowSize={7}
            removeClippedSubviews={Platform.OS === 'android'}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
            contentContainerStyle={{ paddingBottom: insets.bottom + 100 }}
          />
        </View>
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    paddingHorizontal: 20,
  },
  header: {
    marginBottom: 16,
  },
  orgBadgePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  segmentContainer: {
    flexDirection: 'row',
    padding: 3,
    borderWidth: 1,
    marginTop: 12,
  },
  segmentBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 8,
  },
  calendarCard: {
    borderWidth: 1,
    padding: 8,
    marginBottom: 20,
  },
  selectedDateBanner: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  countPill: {
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  membersList: {
    gap: 10,
  },
  memberCard: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 12,
    borderWidth: 1,
    gap: 12,
  },
  avatar: {
    width: 40,
    height: 40,
    borderRadius: 20,
  },
  avatarFallback: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: {
    color: '#FFFFFF',
    fontWeight: '700',
    fontSize: 16,
  },
  typePill: {
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  emptyDayBox: {
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
    borderWidth: 1,
    gap: 4,
  },
  searchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderWidth: 1,
    marginBottom: 10,
  },
  employeeRowCard: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 12,
    borderWidth: 1,
    gap: 12,
  },
  statusPill: {
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
});
