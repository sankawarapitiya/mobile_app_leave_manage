import React, { useState, useMemo } from 'react';
import {
  View,
  Text,
  StyleSheet,
  Platform,
  Pressable,
  useWindowDimensions,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Smartphone, Tablet, Maximize2, Sun, Moon, Wifi, BatteryCharging } from 'lucide-react-native';
import { useTheme } from '../theme/ThemeContext';
import { ViewportProvider } from '../utils/responsive';

type PreviewPreset = 'compact' | 'phone' | 'tablet' | 'full';

const PRESET_WIDTHS: Record<Exclude<PreviewPreset, 'full'>, number> = {
  compact: 360,
  phone: 412,
  tablet: 720,
};

export const MobileViewportShell: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { width: winWidth, height: winHeight } = useWindowDimensions();
  const { colors, isDark, toggleTheme } = useTheme();
  const [preset, setPreset] = useState<PreviewPreset>('phone');

  // Native Android / iOS OR actual mobile web browser (< 540px): render 100% edge-to-edge natively!
  const shouldShowWebShell = Platform.OS === 'web' && winWidth >= 540;

  const activeFrameWidth = useMemo(() => {
    if (!shouldShowWebShell || preset === 'full') return winWidth;
    return Math.min(PRESET_WIDTHS[preset], winWidth - 32);
  }, [shouldShowWebShell, preset, winWidth]);

  const activeFrameHeight = useMemo(() => {
    if (!shouldShowWebShell || preset === 'full') return winHeight;
    return Math.min(Math.max(winHeight - 76, 620), 890);
  }, [shouldShowWebShell, preset, winHeight]);

  const viewportCtx = useMemo(
    () => ({
      frameWidth: activeFrameWidth,
      frameHeight: activeFrameHeight,
      isFramedWeb: shouldShowWebShell && preset !== 'full',
    }),
    [activeFrameWidth, activeFrameHeight, shouldShowWebShell, preset]
  );

  if (!shouldShowWebShell) {
    return (
      <ViewportProvider value={viewportCtx}>
        <View style={styles.nativeFull}>{children}</View>
      </ViewportProvider>
    );
  }

  const nowTime = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });

  return (
    <ViewportProvider value={viewportCtx}>
      <LinearGradient
        colors={
          isDark
            ? ['#050811', '#0B132B', '#111C38']
            : ['#E0E7FF', '#EFF6FF', '#F8FAFC']
        }
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={styles.webBackdrop}
      >
        {/* Top Responsive Preview Toolbar */}
        <View
          style={[
            styles.toolbar,
            {
              backgroundColor: isDark ? 'rgba(15, 23, 42, 0.85)' : 'rgba(255, 255, 255, 0.88)',
              borderColor: isDark ? 'rgba(148, 163, 184, 0.2)' : 'rgba(15, 23, 42, 0.1)',
            },
          ]}
        >
          <View style={styles.brandDotRow}>
            <View style={[styles.liveIndicator, { backgroundColor: '#10B981' }]} />
            <Text style={[styles.toolbarBrand, { color: colors.textPrimary }]}>
              Attendance & Leave Mobile
            </Text>
          </View>

          <View style={styles.presetGroup}>
            {(
              [
                { key: 'compact', label: '360px', icon: Smartphone },
                { key: 'phone', label: 'Mobile 412px', icon: Smartphone },
                { key: 'tablet', label: 'Tablet', icon: Tablet },
                { key: 'full', label: 'Full', icon: Maximize2 },
              ] as const
            ).map((item) => {
              const IconComp = item.icon;
              const active = preset === item.key;
              return (
                <Pressable
                  key={item.key}
                  onPress={() => setPreset(item.key)}
                  style={[
                    styles.presetBtn,
                    active && {
                      backgroundColor: colors.primary,
                    },
                  ]}
                >
                  <IconComp size={13} color={active ? '#FFFFFF' : colors.textSecondary} />
                  <Text
                    style={[
                      styles.presetText,
                      { color: active ? '#FFFFFF' : colors.textSecondary },
                    ]}
                  >
                    {item.label}
                  </Text>
                </Pressable>
              );
            })}

            <View style={[styles.toolbarDivider, { backgroundColor: colors.border }]} />

            <Pressable onPress={toggleTheme} style={styles.themeBtn} accessibilityLabel="Toggle theme">
              {isDark ? (
                <Sun size={15} color="#FBBF24" />
              ) : (
                <Moon size={15} color={colors.textSecondary} />
              )}
            </Pressable>
          </View>
        </View>

        {/* Responsive Device Frame or Full Container */}
        {preset === 'full' ? (
          <View style={[styles.fullWebViewport, { backgroundColor: colors.background }]}>
            <View style={styles.fullCenteredInner}>{children}</View>
          </View>
        ) : (
          <View
            style={[
              styles.deviceBezel,
              {
                width: activeFrameWidth + 16,
                height: activeFrameHeight + 16,
                backgroundColor: isDark ? '#1E293B' : '#0F172A',
                borderColor: isDark ? '#334155' : '#1E293B',
              },
            ]}
          >
            <View
              style={[
                styles.deviceScreen,
                {
                  backgroundColor: colors.background,
                },
              ]}
            >
              {/* Simulated Mobile Status Bar */}
              <View
                style={[
                  styles.statusBar,
                  {
                    backgroundColor: colors.background,
                    borderBottomColor: isDark ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.04)',
                  },
                ]}
              >
                <Text style={[styles.statusTime, { color: colors.textPrimary }]}>{nowTime}</Text>
                <View style={styles.dynamicIsland} />
                <View style={styles.statusIcons}>
                  <Wifi size={12} color={colors.textPrimary} />
                  <BatteryCharging size={14} color={colors.success} />
                </View>
              </View>

              {/* Actual App Content */}
              <View style={styles.appBody}>{children}</View>

              {/* Bottom Home Gesture Pill */}
              <View style={[styles.homeIndicatorBar, { backgroundColor: colors.background }]}>
                <View
                  style={[
                    styles.homeIndicatorPill,
                    { backgroundColor: isDark ? 'rgba(255,255,255,0.28)' : 'rgba(15,23,42,0.22)' },
                  ]}
                />
              </View>
            </View>
          </View>
        )}
      </LinearGradient>
    </ViewportProvider>
  );
};

const styles = StyleSheet.create({
  nativeFull: {
    flex: 1,
  },
  webBackdrop: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'flex-start',
    paddingTop: 10,
    paddingBottom: 12,
    paddingHorizontal: 12,
  },
  toolbar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 999,
    borderWidth: 1,
    marginBottom: 10,
    gap: 14,
    maxWidth: 760,
  },
  brandDotRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  liveIndicator: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  toolbarBrand: {
    fontSize: 12,
    fontWeight: '800',
    letterSpacing: 0.2,
  },
  presetGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  presetBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
  },
  presetText: {
    fontSize: 11,
    fontWeight: '700',
  },
  toolbarDivider: {
    width: 1,
    height: 16,
    marginHorizontal: 4,
  },
  themeBtn: {
    padding: 5,
    borderRadius: 999,
  },
  deviceBezel: {
    padding: 8,
    borderRadius: 38,
    borderWidth: 2,
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 20 },
    shadowOpacity: 0.38,
    shadowRadius: 36,
    elevation: 24,
  },
  deviceScreen: {
    flex: 1,
    borderRadius: 30,
    overflow: 'hidden',
  },
  statusBar: {
    height: 28,
    paddingHorizontal: 18,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  statusTime: {
    fontSize: 11,
    fontWeight: '700',
    width: 46,
  },
  dynamicIsland: {
    width: 76,
    height: 16,
    borderRadius: 10,
    backgroundColor: '#090D16',
  },
  statusIcons: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 5,
    width: 46,
  },
  appBody: {
    flex: 1,
    overflow: 'hidden',
  },
  homeIndicatorBar: {
    height: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  homeIndicatorPill: {
    width: 108,
    height: 4,
    borderRadius: 2,
  },
  fullWebViewport: {
    flex: 1,
    width: '100%',
    borderRadius: 18,
    overflow: 'hidden',
    alignItems: 'center',
  },
  fullCenteredInner: {
    flex: 1,
    width: '100%',
    maxWidth: 960,
  },
});
