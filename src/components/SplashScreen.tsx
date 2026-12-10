import React, { useEffect, useState, useRef } from 'react';
import { View, Text, StyleSheet, Dimensions, Image } from 'react-native';
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  withTiming,
  withSpring,
  cancelAnimation,
  Easing,
  runOnJS,
} from 'react-native-reanimated';
import { Shield, Sparkles } from 'lucide-react-native';
import { useTheme } from '../theme/ThemeContext';
import { LoadingSpinner } from './LoadingSpinner';

const { width } = Dimensions.get('window');

interface SplashScreenProps {
  onAnimationComplete?: () => void;
  orgName?: string;
  isReady?: boolean;
}

export const SplashScreen: React.FC<SplashScreenProps> = ({
  onAnimationComplete,
  orgName = 'Divisional Secretariat Office',
  isReady = true,
}) => {
  const { colors, typography, isDark } = useTheme();

  const iconScale = useSharedValue(0.4);
  const iconOpacity = useSharedValue(0);
  const glowScale = useSharedValue(0.8);
  const textTranslateY = useSharedValue(25);
  const textOpacity = useSharedValue(0);
  const containerOpacity = useSharedValue(1);

  const [minTimeElapsed, setMinTimeElapsed] = useState(false);
  const [hardTimedOut, setHardTimedOut] = useState(false);
  const [statusMessage, setStatusMessage] = useState('Starting secure partition...');
  const exitTriggered = useRef(false);
  const onCompleteRef = useRef(onAnimationComplete);

  useEffect(() => {
    onCompleteRef.current = onAnimationComplete;
  }, [onAnimationComplete]);

  useEffect(() => {
    // 1. Crisp entrance for main emblem
    iconScale.set(
      withSpring(1, {
        damping: 16,
        stiffness: 180,
      })
    );
    iconOpacity.set(withTiming(1, { duration: 250 }));

    // 2. Subtle single-pass glow settle (avoids infinite background animation overhead)
    glowScale.set(withTiming(1.12, { duration: 350, easing: Easing.out(Easing.ease) }));

    // 3. Fade and slide in titles
    textTranslateY.set(
      withTiming(0, {
        duration: 280,
        easing: Easing.out(Easing.cubic),
      })
    );
    textOpacity.set(withTiming(1, { duration: 280 }));

    // 4. Staged status messages for fast loading feedback
    const msgTimer1 = setTimeout(() => {
      setStatusMessage('Syncing biometric cloud...');
    }, 250);

    // 5. Fast minimum presentation time (450ms) before handover
    const timer = setTimeout(() => {
      setMinTimeElapsed(true);
    }, 450);

    // 6. Hard safety timeout (1800ms): force smooth exit even if network stalls
    const hardTimeout = setTimeout(() => {
      setHardTimedOut(true);
    }, 1800);

    return () => {
      clearTimeout(msgTimer1);
      clearTimeout(timer);
      clearTimeout(hardTimeout);
      cancelAnimation(iconScale);
      cancelAnimation(iconOpacity);
      cancelAnimation(glowScale);
      cancelAnimation(textTranslateY);
      cancelAnimation(textOpacity);
      cancelAnimation(containerOpacity);
    };
  }, [iconScale, iconOpacity, glowScale, textTranslateY, textOpacity, containerOpacity]);

  const shouldExit = (minTimeElapsed && isReady) || hardTimedOut;
  const displayedStatus = shouldExit ? 'Ready' : statusMessage;

  // Graceful exit handover when minimum display duration + readiness (or hard timeout) completes
  useEffect(() => {
    if (!shouldExit || exitTriggered.current) return;
    exitTriggered.current = true;
    const finishExit = () => {
      onCompleteRef.current?.();
    };
    containerOpacity.set(
      withTiming(0, { duration: 420 }, (finished) => {
        if (finished) {
          runOnJS(finishExit)();
        }
      })
    );
  }, [shouldExit, containerOpacity]);

  const animatedIconStyle = useAnimatedStyle(() => ({
    transform: [{ scale: iconScale.get() }],
    opacity: iconOpacity.get(),
  }));

  const animatedGlowStyle = useAnimatedStyle(() => ({
    transform: [{ scale: glowScale.get() }],
  }));

  const animatedTextStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: textTranslateY.get() }],
    opacity: textOpacity.get(),
  }));

  const animatedContainerStyle = useAnimatedStyle(() => ({
    opacity: containerOpacity.get(),
  }));

  return (
    <Animated.View
      style={[
        styles.container,
        { backgroundColor: colors.background },
        animatedContainerStyle,
      ]}
    >
      {/* Background Subtle Gradient Blobs */}
      <View
        style={[
          styles.ambientCircle,
          {
            backgroundColor: isDark ? 'rgba(2,132,199,0.12)' : 'rgba(2,132,199,0.08)',
            top: -60,
            right: -60,
          },
        ]}
      />
      <View
        style={[
          styles.ambientCircle,
          {
            backgroundColor: isDark ? 'rgba(16,185,129,0.08)' : 'rgba(16,185,129,0.06)',
            bottom: -80,
            left: -60,
          },
        ]}
      />

      <View style={styles.centerContent}>
        {/* Animated Emblem with Multi-Layer Glow */}
        <View style={styles.emblemContainer}>
          <Animated.View
            style={[
              styles.glowAura,
              {
                backgroundColor: colors.primary + '18',
                borderColor: colors.primary + '30',
              },
              animatedGlowStyle,
            ]}
          />
          <Animated.View
            style={[
              styles.iconCard,
              {
                backgroundColor: colors.card,
                borderColor: colors.border,
                shadowColor: colors.primary,
              },
              animatedIconStyle,
            ]}
          >
            <Image
              source={require('../../assets/splash-logo.png')}
              style={styles.logoImage}
              resizeMode="cover"
            />
            <View
              style={[
                styles.floatingSparkle,
                { backgroundColor: colors.primaryLight, borderColor: colors.card },
              ]}
            >
              <Shield size={12} color="#ffffff" />
            </View>
          </Animated.View>
        </View>

        {/* Animated Brand & Government Office Title */}
        <Animated.View style={[styles.titleBlock, animatedTextStyle]}>
          <View
            style={[
              styles.statusPill,
              { backgroundColor: colors.primary + '12', borderColor: colors.primary + '25' },
            ]}
          >
            <Sparkles size={11} color={colors.primary} />
            <Text style={[typography.caption, { color: colors.primary, fontWeight: '700', fontSize: 11 }]}>
              SpeedFace Cloud System
            </Text>
          </View>

          <Text
            style={[
              typography.h2,
              styles.mainTitle,
              { color: colors.textPrimary },
            ]}
          >
            Leave & Attendance
          </Text>

          <Text
            style={[
              typography.body2,
              styles.subtitle,
              { color: colors.textSecondary },
            ]}
            numberOfLines={2}
          >
            {orgName}
          </Text>
        </Animated.View>
      </View>

      {/* Footer Branded Spinner */}
      <Animated.View style={[styles.footerSpinner, animatedTextStyle]}>
        <LoadingSpinner
          size="md"
          color={colors.primary}
          label={displayedStatus}
        />
      </Animated.View>
    </Animated.View>
  );
};

const styles = StyleSheet.create({
  container: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 99999,
  },
  ambientCircle: {
    position: 'absolute',
    width: width * 0.75,
    height: width * 0.75,
    borderRadius: (width * 0.75) / 2,
  },
  centerContent: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 24,
  },
  emblemContainer: {
    position: 'relative',
    alignItems: 'center',
    justifyContent: 'center',
    width: 140,
    height: 140,
    marginBottom: 20,
  },
  glowAura: {
    position: 'absolute',
    width: 130,
    height: 130,
    borderRadius: 65,
    borderWidth: 1.5,
  },
  iconCard: {
    width: 96,
    height: 96,
    borderRadius: 28,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.22,
    shadowRadius: 20,
    elevation: 12,
  },
  logoImage: {
    width: 88,
    height: 88,
    borderRadius: 24,
  },
  floatingSparkle: {
    position: 'absolute',
    top: -4,
    right: -4,
    width: 24,
    height: 24,
    borderRadius: 12,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  titleBlock: {
    alignItems: 'center',
    marginTop: 10,
  },
  statusPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 20,
    borderWidth: 1,
    marginBottom: 12,
  },
  mainTitle: {
    fontWeight: '800',
    fontSize: 26,
    letterSpacing: -0.5,
    textAlign: 'center',
  },
  subtitle: {
    marginTop: 6,
    textAlign: 'center',
    fontWeight: '500',
    maxWidth: 280,
  },
  footerSpinner: {
    position: 'absolute',
    bottom: 50,
    alignItems: 'center',
  },
});
