import React from 'react';
import { View, Text, StyleSheet, Pressable } from 'react-native';
import { ArrowUpCircle, Download, X } from 'lucide-react-native';
import { useTheme } from '../theme/ThemeContext';
import { AppUpdateInfo } from '../types';
import { triggerHaptic } from '../utils/haptics';

interface AppUpdateBannerProps {
  updateInfo: AppUpdateInfo | null;
  onPress: () => void;
  onDismiss?: () => void;
}

export const AppUpdateBanner: React.FC<AppUpdateBannerProps> = ({
  updateInfo,
  onPress,
  onDismiss,
}) => {
  const { colors, typography, borderRadius, elevation } = useTheme();

  if (!updateInfo) return null;

  return (
    <Pressable
      onPress={() => {
        triggerHaptic.selection();
        onPress();
      }}
      style={[
        styles.banner,
        {
          backgroundColor: colors.primaryLight + '15',
          borderColor: colors.primary,
          borderRadius: borderRadius.md,
          ...elevation.sm,
          shadowColor: colors.primary,
        },
      ]}
    >
      <View style={[styles.iconWrap, { backgroundColor: colors.primary, borderRadius: borderRadius.full }]}>
        <ArrowUpCircle size={18} color="#FFFFFF" />
      </View>

      <View style={styles.textWrap}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <Text style={[typography.subtitle2, { color: colors.textPrimary, fontWeight: '700' }]}>
            App Update Available
          </Text>
          <View style={[styles.badge, { backgroundColor: colors.primary, borderRadius: borderRadius.xs }]}>
            <Text style={[typography.caption, { color: '#FFFFFF', fontWeight: '800', fontSize: 10 }]}>
              v{updateInfo.version}
            </Text>
          </View>
        </View>

        <Text style={[typography.caption, { color: colors.textSecondary }]} numberOfLines={1}>
          One-click download from AttendanceApp_Releases
        </Text>
      </View>

      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <View
          style={[
            styles.downloadAction,
            { backgroundColor: colors.primary, borderRadius: borderRadius.sm },
          ]}
        >
          <Download size={14} color="#FFFFFF" strokeWidth={2.5} />
          <Text style={[typography.caption, { color: '#FFFFFF', fontWeight: '700' }]}>
            1-Click
          </Text>
        </View>

        {onDismiss && !updateInfo.forceUpdate && (
          <Pressable
            onPress={(e) => {
              e.stopPropagation();
              triggerHaptic.selection();
              onDismiss();
            }}
            hitSlop={6}
            style={styles.closeAction}
          >
            <X size={16} color={colors.textTertiary} />
          </Pressable>
        )}
      </View>
    </Pressable>
  );
};

const styles = StyleSheet.create({
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 12,
    paddingHorizontal: 14,
    borderWidth: 1,
    width: '100%',
  },
  iconWrap: {
    width: 32,
    height: 32,
    alignItems: 'center',
    justifyContent: 'center',
  },
  textWrap: {
    flex: 1,
    marginLeft: 10,
  },
  badge: {
    paddingHorizontal: 5,
    paddingVertical: 1,
  },
  downloadAction: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  closeAction: {
    padding: 4,
  },
});
