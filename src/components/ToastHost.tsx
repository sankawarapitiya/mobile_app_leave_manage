import React, { useCallback, useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet, Pressable } from 'react-native';
import Animated, { useSharedValue, useAnimatedStyle, withSpring, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { CheckCircle2, AlertCircle, Info, X } from 'lucide-react-native';
import { useTheme } from '../theme/ThemeContext';
import { subscribeToToasts, ToastMessage } from '../utils/toast';

export const ToastHost: React.FC = () => {
  const insets = useSafeAreaInsets();
  const { colors, typography, borderRadius, elevation, isDark } = useTheme();
  const [current, setCurrent] = useState<ToastMessage | null>(null);
  const translateY = useSharedValue(-160);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clearRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const hide = useCallback(() => {
    if (timerRef.current) clearTimeout(timerRef.current);
    translateY.set(withTiming(-160, { duration: 220 }));
    if (clearRef.current) clearTimeout(clearRef.current);
    clearRef.current = setTimeout(() => setCurrent(null), 230);
  }, [translateY]);

  useEffect(() => {
    const unsub = subscribeToToasts((t) => {
      if (timerRef.current) clearTimeout(timerRef.current);
      if (clearRef.current) clearTimeout(clearRef.current);
      setCurrent(t);
      translateY.set(withSpring(0, { damping: 16, stiffness: 220 }));
      timerRef.current = setTimeout(hide, t.durationMs);
    });
    return () => {
      unsub();
      if (timerRef.current) clearTimeout(timerRef.current);
      if (clearRef.current) clearTimeout(clearRef.current);
    };
  }, [hide, translateY]);

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: translateY.get() }],
  }));

  if (!current) return null;

  const accent =
    current.kind === 'success' ? colors.success : current.kind === 'error' ? colors.danger : colors.primary;
  const Icon = current.kind === 'success' ? CheckCircle2 : current.kind === 'error' ? AlertCircle : Info;

  return (
    <Animated.View
      pointerEvents="box-none"
      style={[styles.overlay, { top: Math.max(insets.top, 8) + 6 }, animatedStyle]}
    >
      <Pressable
        onPress={hide}
        accessibilityRole="alert"
        style={[
          styles.card,
          {
            backgroundColor: isDark ? '#1E293B' : '#FFFFFF',
            borderColor: accent,
            borderRadius: borderRadius.lg,
            ...elevation.lg,
            shadowColor: colors.shadowColor,
          },
        ]}
      >
        <View style={[styles.iconWrap, { backgroundColor: accent + '22', borderRadius: borderRadius.md }]}>
          <Icon size={20} color={accent} />
        </View>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text numberOfLines={2} style={[typography.subtitle2, { color: colors.textPrimary, fontWeight: '800' }]}>
            {current.title}
          </Text>
          {current.message ? (
            <Text numberOfLines={3} style={[typography.caption, { color: colors.textSecondary, marginTop: 1 }]}>
              {current.message}
            </Text>
          ) : null}
        </View>
        <X size={15} color={colors.textTertiary} />
      </Pressable>
    </Animated.View>
  );
};

const styles = StyleSheet.create({
  overlay: {
    position: 'absolute',
    left: 12,
    right: 12,
    zIndex: 9999,
    alignItems: 'center',
  },
  card: {
    width: '100%',
    maxWidth: 460,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 12,
    borderWidth: 1.5,
  },
  iconWrap: {
    width: 36,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
