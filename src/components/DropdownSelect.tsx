import React, { useState, useMemo } from 'react';
import {
  View,
  Text,
  StyleSheet,
  Pressable,
  Modal,
  ScrollView,
  TextInput,
} from 'react-native';
import { ChevronDown, Check, X, Search } from 'lucide-react-native';
import { useTheme } from '../theme/ThemeContext';
import { triggerHaptic } from '../utils/haptics';

export interface DropdownOption {
  label: string;
  value: string;
  subtitle?: string;
  section?: string;
}

export const EMPLOYEE_ROLE_OPTIONS: DropdownOption[] = [
  { label: 'Staff', value: 'Staff', subtitle: 'Standard employee' },
  { label: 'Department Approver', value: 'Department Approver', subtitle: 'Stage 1 / Stage 2 leave approver' },
  { label: 'Manager', value: 'Manager', subtitle: 'HR / Operations manager' },
  { label: 'Admin', value: 'Admin', subtitle: 'Full system administrator' },
  { label: 'Supervisor', value: 'Supervisor' },
  { label: 'Administrative Officer', value: 'Administrative Officer' },
  { label: 'Development Officer', value: 'Development Officer' },
  { label: 'Management Assistant', value: 'Management Assistant' },
  { label: 'Field Officer', value: 'Field Officer' },
  { label: 'Accountant', value: 'Accountant' },
  { label: 'IT Officer', value: 'IT Officer' },
  { label: 'Office Aide', value: 'Office Aide' },
  { label: 'Driver', value: 'Driver' },
  { label: 'Security Officer', value: 'Security Officer' },
];

export const SYSTEM_PERMISSION_ROLE_OPTIONS: DropdownOption[] = [
  {
    label: 'Employee (Staff)',
    value: 'staff',
    subtitle: 'Apply for leave & view personal attendance',
  },
  {
    label: 'Department Leave Approver',
    value: 'approver',
    subtitle: 'Review Stage 1 / Stage 2 leaves for assigned department',
  },
  {
    label: 'Manager',
    value: 'manager',
    subtitle: 'View reports, directory & organization leave pipeline',
  },
  {
    label: 'Admin (System Administrator)',
    value: 'admin',
    subtitle: 'Full access to settings, departments, users & audit',
  },
];

interface DropdownSelectProps {
  label?: string;
  modalTitle?: string;
  value: string;
  options: DropdownOption[];
  onSelect: (value: string) => void;
  placeholder?: string;
  leftIcon?: React.ReactNode;
  error?: string;
  preserveCustomValue?: boolean;
  searchable?: boolean;
  searchPlaceholder?: string;
}

export const DropdownSelect: React.FC<DropdownSelectProps> = ({
  label,
  modalTitle,
  value,
  options,
  onSelect,
  placeholder = 'Select an option',
  leftIcon,
  error,
  preserveCustomValue = true,
  searchable = false,
  searchPlaceholder = 'Search...',
}) => {
  const { colors, typography, borderRadius } = useTheme();
  const [open, setOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');

  const mergedOptions = useMemo(() => {
    const cleanVal = String(value || '').trim();
    if (
      preserveCustomValue &&
      cleanVal &&
      !options.some((o) => o.value.toLowerCase() === cleanVal.toLowerCase())
    ) {
      return [{ label: cleanVal, value: cleanVal, subtitle: 'Existing custom value' }, ...options];
    }
    return options;
  }, [options, preserveCustomValue, value]);

  const activeOption = useMemo(
    () =>
      mergedOptions.find(
        (o) => o.value.toLowerCase() === String(value || '').trim().toLowerCase()
      ),
    [mergedOptions, value]
  );

  const filteredOptions = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!searchable || !q) return mergedOptions;
    return mergedOptions.filter(
      (o) =>
        o.label.toLowerCase().includes(q) ||
        (o.subtitle && o.subtitle.toLowerCase().includes(q)) ||
        (o.section && o.section.toLowerCase().includes(q)) ||
        o.value.toLowerCase().includes(q)
    );
  }, [mergedOptions, searchable, searchQuery]);

  const handleClose = () => {
    setOpen(false);
    setSearchQuery('');
  };

  return (
    <View>
      {label ? (
        <Text
          style={[
            typography.caption,
            { color: colors.textSecondary, marginBottom: 5, fontWeight: '700' },
          ]}
        >
          {label}
        </Text>
      ) : null}

      <Pressable
        onPress={() => {
          triggerHaptic.selection();
          setOpen(true);
        }}
        style={[
          styles.trigger,
          {
            backgroundColor: colors.inputBg,
            borderColor: error ? colors.danger : colors.inputBorder,
            borderRadius: borderRadius.md,
          },
        ]}
      >
        {leftIcon ? <View style={styles.leftIcon}>{leftIcon}</View> : null}
        <Text
          numberOfLines={1}
          style={[
            typography.body2,
            {
              flex: 1,
              color: activeOption ? colors.textPrimary : colors.textTertiary,
              fontWeight: activeOption ? '600' : '400',
            },
          ]}
        >
          {activeOption ? activeOption.label : placeholder}
        </Text>
        <ChevronDown size={16} color={colors.textSecondary} />
      </Pressable>

      {error ? (
        <Text style={[typography.caption, { color: colors.danger, marginTop: 4 }]}>{error}</Text>
      ) : null}

      <Modal
        visible={open}
        transparent
        animationType="fade"
        onRequestClose={handleClose}
      >
        <Pressable style={styles.backdrop} onPress={handleClose}>
          <Pressable
            onPress={(e) => e.stopPropagation()}
            style={[
              styles.sheet,
              {
                backgroundColor: colors.surface,
                borderColor: colors.border,
                borderRadius: borderRadius.lg,
              },
            ]}
          >
            <View style={[styles.sheetHeader, { borderBottomColor: colors.border }]}>
              <Text style={[typography.subtitle1, { color: colors.textPrimary, fontWeight: '800' }]}>
                {modalTitle || label || 'Select Option'}
              </Text>
              <Pressable onPress={handleClose} hitSlop={10}>
                <X size={20} color={colors.textSecondary} />
              </Pressable>
            </View>

            {searchable && (
              <View
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 8,
                  paddingHorizontal: 12,
                  paddingVertical: 8,
                  marginHorizontal: 12,
                  marginTop: 10,
                  marginBottom: 4,
                  backgroundColor: colors.inputBg,
                  borderColor: colors.inputBorder,
                  borderWidth: 1,
                  borderRadius: borderRadius.md,
                }}
              >
                <Search size={15} color={colors.textTertiary} />
                <TextInput
                  value={searchQuery}
                  onChangeText={setSearchQuery}
                  placeholder={searchPlaceholder}
                  placeholderTextColor={colors.textTertiary}
                  style={[
                    typography.body2,
                    { flex: 1, color: colors.textPrimary, paddingVertical: 0 },
                  ]}
                  autoCorrect={false}
                />
                {searchQuery.length > 0 && (
                  <Pressable onPress={() => setSearchQuery('')} hitSlop={8}>
                    <X size={15} color={colors.textSecondary} />
                  </Pressable>
                )}
              </View>
            )}

            <ScrollView style={styles.optionsScroll} showsVerticalScrollIndicator keyboardShouldPersistTaps="handled">
              {filteredOptions.length === 0 ? (
                <View style={{ paddingVertical: 24, alignItems: 'center' }}>
                  <Text style={[typography.caption, { color: colors.textTertiary }]}>
                    No matching options found.
                  </Text>
                </View>
              ) : (
                filteredOptions.map((opt, idx) => {
                  const isSelected =
                    opt.value.toLowerCase() === String(value || '').trim().toLowerCase();
                  const prevSection = idx > 0 ? filteredOptions[idx - 1].section : undefined;
                  const showSectionHeader = Boolean(opt.section) && opt.section !== prevSection;
                  return (
                    <React.Fragment key={`${opt.value}_${idx}`}>
                      {showSectionHeader && (
                        <Text
                          style={[
                            typography.caption,
                            {
                              color: colors.textSecondary,
                              fontWeight: '800',
                              fontSize: 10.5,
                              letterSpacing: 0.4,
                              marginTop: idx === 0 ? 4 : 10,
                              marginBottom: 4,
                              marginLeft: 4,
                              textTransform: 'uppercase',
                            },
                          ]}
                        >
                          {opt.section}
                        </Text>
                      )}
                      <Pressable
                        onPress={() => {
                          triggerHaptic.selection();
                          onSelect(opt.value);
                          handleClose();
                        }}
                        style={[
                          styles.optionRow,
                          {
                            backgroundColor: isSelected ? colors.primary + '14' : 'transparent',
                            borderColor: isSelected ? colors.primary + '55' : colors.border,
                            borderRadius: borderRadius.md,
                          },
                        ]}
                      >
                        <View style={{ flex: 1 }}>
                          <Text
                            style={[
                              typography.body2,
                              {
                                color: isSelected ? colors.primary : colors.textPrimary,
                                fontWeight: isSelected ? '700' : '600',
                              },
                            ]}
                          >
                            {opt.label}
                          </Text>
                          {opt.subtitle ? (
                            <Text
                              style={[
                                typography.caption,
                                { color: colors.textSecondary, marginTop: 1, fontSize: 11 },
                              ]}
                            >
                              {opt.subtitle}
                            </Text>
                          ) : null}
                        </View>
                        {isSelected ? <Check size={17} color={colors.primary} /> : null}
                      </Pressable>
                    </React.Fragment>
                  );
                })
              )}
            </ScrollView>
          </Pressable>
        </Pressable>
      </Modal>
    </View>
  );
};

const styles = StyleSheet.create({
  trigger: {
    minHeight: 44,
    paddingHorizontal: 12,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  leftIcon: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.55)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 18,
  },
  sheet: {
    width: '100%',
    maxWidth: 420,
    maxHeight: '76%',
    borderWidth: 1,
    padding: 16,
  },
  sheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingBottom: 12,
    marginBottom: 10,
    borderBottomWidth: 1,
  },
  optionsScroll: {
    maxHeight: 380,
  },
  optionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderWidth: 1,
    marginBottom: 7,
    gap: 10,
  },
});
