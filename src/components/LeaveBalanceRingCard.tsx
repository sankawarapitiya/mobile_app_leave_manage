import React, { useEffect } from 'react';
import { View, Text, StyleSheet, Platform } from 'react-native';
import Svg, { Circle } from 'react-native-svg';
import Animated, {
  useSharedValue,
  useAnimatedProps,
  withTiming,
  cancelAnimation,
  Easing,
} from 'react-native-reanimated';
import { useTheme } from '../theme/ThemeContext';
import { useResponsiveLayout } from '../utils/responsive';
import { LeaveType } from '../types';

const AnimatedCircle = Animated.createAnimatedComponent(Circle);

interface LeaveBalanceRingCardProps {
  type?: LeaveType;
  title: string;
  code?: string;
  total: number;
  used: number;
  pending?: number;
  remaining?: number;
  accentColor: string;
  isPaid?: boolean;
}

export const LeaveBalanceRingCard: React.FC<LeaveBalanceRingCardProps> = React.memo(
  ({ title, code, total, used, pending = 0, remaining, accentColor }) => {
    const { colors, typography, borderRadius, elevation, isDark } = useTheme();
    const { isCompact } = useResponsiveLayout();

    const baseRemaining = remaining !== undefined ? remaining : Math.max(0, total - used);
    const available = Math.max(0, baseRemaining - pending);
    const rawRatio = total > 0 ? available / total : used > 0 ? 1 : 0;
    const ratio = Number.isFinite(rawRatio) ? Math.min(1, Math.max(0, rawRatio)) : 0;

    // Compact non-overlapping ring dimensions
    const size = isCompact ? 42 : 46;
    const strokeWidth = 4.5;
    const radius = (size - strokeWidth) / 2;
    const circumference = 2 * Math.PI * radius;

    const animatedProgress = useSharedValue(ratio);

    useEffect(() => {
      animatedProgress.value = withTiming(ratio, {
        duration: 750,
        easing: Easing.out(Easing.cubic),
      });
      return () => {
        cancelAnimation(animatedProgress);
      };
    }, [ratio, animatedProgress]);

    const animatedProps = useAnimatedProps(() => {
      'worklet';
      const val = typeof animatedProgress.value === 'number' ? animatedProgress.value : ratio;
      return {
        strokeDashoffset: circumference * (1 - Math.min(1, Math.max(0, val))),
      };
    });

    const percentage = Math.round(ratio * 100);
    const ringColor = accentColor || colors.primary;

    return (
      <View
        style={[
          styles.card,
          {
            backgroundColor: colors.card,
            borderColor: colors.border,
            borderRadius: borderRadius.lg,
            padding: isCompact ? 11 : 14,
            ...elevation.sm,
            shadowColor: colors.shadowColor,
          },
        ]}
      >
        {/* Subtle Top Accent Bar */}
        <View style={[styles.topAccentLine, { backgroundColor: ringColor }]} />

        {/* Header Row: Title + Code on left, Ring on right (zero overlap) */}
        <View style={styles.topRow}>
          <View style={styles.titleBlock}>
            {code ? (
              <View
                style={[
                  styles.codeBadge,
                  {
                    backgroundColor: ringColor + (isDark ? '28' : '16'),
                    borderRadius: borderRadius.xs,
                  },
                ]}
              >
                <Text style={[typography.caption, { color: ringColor, fontSize: 9.5, fontWeight: '800' }]}>
                  {code}
                </Text>
              </View>
            ) : null}
            <Text
              numberOfLines={1}
              style={[
                typography.caption,
                styles.categoryTitle,
                {
                  color: colors.textSecondary,
                  fontSize: isCompact ? 10.5 : 11.5,
                },
              ]}
            >
              {title}
            </Text>
          </View>

          <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
            <View style={{ width: size, height: size, transform: [{ rotate: '-90deg' }] }}>
              <Svg width={size} height={size}>
                <Circle
                  cx={size / 2}
                  cy={size / 2}
                  r={radius}
                  stroke={isDark ? 'rgba(255,255,255,0.09)' : 'rgba(15,23,42,0.07)'}
                  strokeWidth={strokeWidth}
                  fill="transparent"
                />
                {Platform.OS === 'web' ? (
                  <Circle
                    cx={size / 2}
                    cy={size / 2}
                    r={radius}
                    stroke={ringColor}
                    strokeWidth={strokeWidth}
                    strokeDasharray={`${circumference} ${circumference}`}
                    strokeDashoffset={circumference * (1 - ratio)}
                    strokeLinecap="round"
                    fill="transparent"
                  />
                ) : (
                  <AnimatedCircle
                    cx={size / 2}
                    cy={size / 2}
                    r={radius}
                    stroke={ringColor}
                    strokeWidth={strokeWidth}
                    strokeDasharray={`${circumference} ${circumference}`}
                    strokeDashoffset={circumference * (1 - ratio)}
                    animatedProps={animatedProps}
                    strokeLinecap="round"
                    fill="transparent"
                  />
                )}
              </Svg>
            </View>
            <View style={styles.ringCenterText} pointerEvents="none">
              <Text
                style={{
                  color: colors.textPrimary,
                  fontWeight: '800',
                  fontSize: total > 0 ? 10 : 9,
                }}
              >
                {total > 0 ? `${percentage}%` : 'Free'}
              </Text>
            </View>
          </View>
        </View>

        {/* KPI Number Row */}
        <View style={styles.daysRow}>
          <Text
            style={[
              typography.kpiNumber,
              {
                color: colors.textPrimary,
                fontSize: isCompact ? 22 : 25,
                lineHeight: isCompact ? 26 : 30,
              },
            ]}
          >
            {total > 0 ? available : used}
          </Text>
          <Text style={[typography.caption, { color: colors.textSecondary, fontWeight: '600' }]}>
            {total > 0 ? `/ ${total}d left` : 'days used'}
          </Text>
        </View>

        {/* Mini Progress Track */}
        <View
          style={[
            styles.progressTrack,
            { backgroundColor: isDark ? 'rgba(255,255,255,0.08)' : 'rgba(15,23,42,0.06)' },
          ]}
        >
          <View
            style={[
              styles.progressFill,
              {
                width: `${total > 0 ? Math.round(ratio * 100) : 100}%`,
                backgroundColor: ringColor,
              },
            ]}
          />
        </View>

        {/* Footer Used / Pending Breakdown */}
        <View style={styles.breakdownRow}>
          {total > 0 ? (
            <View style={styles.statPill}>
              <View style={[styles.dot, { backgroundColor: ringColor }]} />
              <Text style={[typography.caption, { color: colors.textSecondary, fontSize: 10.5 }]}>
                {used} used
              </Text>
            </View>
          ) : (
            <View style={styles.statPill}>
              <View style={[styles.dot, { backgroundColor: ringColor }]} />
              <Text style={[typography.caption, { color: colors.textSecondary, fontSize: 10.5 }]}>
                Quota-exempt
              </Text>
            </View>
          )}
          {pending > 0 && (
            <View style={styles.statPill}>
              <View style={[styles.dot, { backgroundColor: colors.warning }]} />
              <Text style={[typography.caption, { color: colors.warning, fontSize: 10.5, fontWeight: '700' }]}>
                {pending} pend
              </Text>
            </View>
          )}
        </View>
      </View>
    );
  }
);

LeaveBalanceRingCard.displayName = 'LeaveBalanceRingCard';

const styles = StyleSheet.create({
  card: {
    borderWidth: 1,
    flex: 1,
    minWidth: 132,
    position: 'relative',
    overflow: 'hidden',
    justifyContent: 'space-between',
    gap: 6,
  },
  topAccentLine: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: 3,
    opacity: 0.85,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 6,
  },
  titleBlock: {
    flex: 1,
    minWidth: 0,
    gap: 3,
  },
  categoryTitle: {
    fontWeight: '700',
  },
  codeBadge: {
    alignSelf: 'flex-start',
    paddingHorizontal: 6,
    paddingVertical: 1.5,
  },
  ringCenterText: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  daysRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 4,
  },
  progressTrack: {
    height: 4,
    borderRadius: 999,
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    borderRadius: 999,
  },
  breakdownRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 6,
  },
  statPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  dot: {
    width: 5,
    height: 5,
    borderRadius: 2.5,
  },
});
