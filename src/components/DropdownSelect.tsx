import React, { useState, useMemo } from 'react';
import {
  View,
  Text,
  StyleSheet,
  Pressable,
  Modal,
  ScrollView,
} from 'react-native';
import { ChevronDown, Check, X } from 'lucide-react-native';
import { useTheme } from '../theme/ThemeContext';
import { triggerHaptic } from '../utils/haptics';

export interface DropdownOption {
  label: string;
  value: string;
  subtitle?: string;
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
}) => {
  const { colors, typography, borderRadius } = useTheme();
  const [open, setOpen] = useState(false);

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
        onRequestClose={() => setOpen(false)}
      >
        <Pressable style={styles.backdrop} onPress={() => setOpen(false)}>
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
              <Pressable onPress={() => setOpen(false)} hitSlop={10}>
                <X size={20} color={colors.textSecondary} />
              </Pressable>
            </View>

            <ScrollView style={styles.optionsScroll} showsVerticalScrollIndicator>
              {mergedOptions.map((opt) => {
                const isSelected =
                  opt.value.toLowerCase() === String(value || '').trim().toLowerCase();
                return (
                  <Pressable
                    key={opt.value}
                    onPress={() => {
                      triggerHaptic.selection();
                      onSelect(opt.value);
                      setOpen(false);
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
                );
              })}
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
