import React, { useCallback, useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet, Pressable, Platform, Image, Animated } from 'react-native';
import { useVideoPlayer, VideoView } from 'expo-video';
import { LinearGradient } from 'expo-linear-gradient';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Volume2, VolumeX, ArrowRight } from 'lucide-react-native';
import { triggerHaptic } from '../utils/haptics';

const INTRO_VIDEO_SOURCE = require('../../assets/videos/app-intro.mp4');
const APP_LOGO_SOURCE = require('../../assets/splash-logo.png');

interface IntroVideoScreenProps {
  orgName?: string;
  onComplete: () => void;
}

function resolveWebVideoUri(source: any): string {
  if (typeof source === 'string') return source;
  if (source && typeof source.uri === 'string') return source.uri;
  if (source && typeof source.default === 'string') return source.default;
  return '';
}

const NativeIntroVideoPlayer: React.FC<{
  isMuted: boolean;
  onComplete: () => void;
}> = ({ isMuted, onComplete }) => {
  const player = useVideoPlayer(INTRO_VIDEO_SOURCE, (p) => {
    p.loop = false;
    p.muted = isMuted;
    p.play();
  });
  const playerRef = useRef(player);

  useEffect(() => {
    playerRef.current = player;
    if (playerRef.current) {
      playerRef.current.muted = isMuted;
    }
  }, [player, isMuted]);

  useEffect(() => {
    const endSub = player.addListener('playToEnd', () => {
      onComplete();
    });
    const statusSub = player.addListener('statusChange', ({ status }) => {
      if (status === 'readyToPlay') {
        try {
          player.play();
        } catch {
          // Ignore
        }
      } else if (status === 'error') {
        onComplete();
      }
    });

    return () => {
      endSub.remove();
      statusSub.remove();
    };
  }, [player, onComplete]);

  return (
    <VideoView
      player={player}
      style={StyleSheet.absoluteFill}
      contentFit="cover"
      nativeControls={false}
      allowsPictureInPicture={false}
    />
  );
};

const WebIntroVideoPlayer: React.FC<{
  isMuted: boolean;
  onComplete: () => void;
}> = ({ isMuted, onComplete }) => {
  const videoRef = useRef<any>(null);
  const videoUri = resolveWebVideoUri(INTRO_VIDEO_SOURCE);

  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    el.muted = isMuted;
  }, [isMuted]);

  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    el.muted = true;
    const playPromise = el.play?.();
    if (playPromise && typeof playPromise.catch === 'function') {
      playPromise.catch(() => {
        // Fallback if browser still blocks playback
      });
    }
  }, []);

  if (!videoUri) return null;

  return React.createElement('video', {
    ref: videoRef,
    src: videoUri,
    autoPlay: true,
    muted: isMuted,
    playsInline: true,
    preload: 'auto',
    onEnded: onComplete,
    onError: onComplete,
    style: {
      position: 'absolute',
      top: 0,
      left: 0,
      width: '100%',
      height: '100%',
      objectFit: 'cover',
      backgroundColor: '#0F172A',
    },
  });
};

export const IntroVideoScreen: React.FC<IntroVideoScreenProps> = ({
  orgName = 'DS Office Lunugamwehera',
  onComplete,
}) => {
  const insets = useSafeAreaInsets();
  const [isMuted, setIsMuted] = useState(Platform.OS === 'web');
  const [showEndLogo, setShowEndLogo] = useState(false);
  const finishedRef = useRef(false);
  const endTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [endLogoOpacity] = useState(() => new Animated.Value(0));
  const [endLogoScale] = useState(() => new Animated.Value(0.82));

  const finishOnce = useCallback(() => {
    if (finishedRef.current) return;
    finishedRef.current = true;
    if (endTimerRef.current) {
      clearTimeout(endTimerRef.current);
      endTimerRef.current = null;
    }
    onComplete();
  }, [onComplete]);

  const handleVideoEnded = useCallback(() => {
    if (finishedRef.current) return;
    setShowEndLogo(true);
    Animated.parallel([
      Animated.timing(endLogoOpacity, {
        toValue: 1,
        duration: 420,
        useNativeDriver: true,
      }),
      Animated.spring(endLogoScale, {
        toValue: 1,
        friction: 7,
        tension: 60,
        useNativeDriver: true,
      }),
    ]).start();

    if (endTimerRef.current) clearTimeout(endTimerRef.current);
    endTimerRef.current = setTimeout(() => {
      finishOnce();
    }, 2200);
  }, [endLogoOpacity, endLogoScale, finishOnce]);

  useEffect(() => {
    // Safety fallback timeout (video is 8s; show end logo if stalled, then auto-advance)
    const safetyTimer = setTimeout(() => {
      finishOnce();
    }, 15000);
    return () => {
      clearTimeout(safetyTimer);
      if (endTimerRef.current) clearTimeout(endTimerRef.current);
    };
  }, [finishOnce]);

  const handleToggleMute = () => {
    triggerHaptic.selection();
    setIsMuted((prev) => !prev);
  };

  const handleSkip = () => {
    triggerHaptic.light();
    finishOnce();
  };

  return (
    <View style={styles.container}>
      {Platform.OS === 'web' ? (
        <WebIntroVideoPlayer isMuted={isMuted} onComplete={handleVideoEnded} />
      ) : (
        <NativeIntroVideoPlayer isMuted={isMuted} onComplete={handleVideoEnded} />
      )}

      {/* End-of-Video Centered App Logo Reveal */}
      {showEndLogo && (
        <Animated.View
          pointerEvents="none"
          style={[
            styles.endLogoOverlay,
            {
              opacity: endLogoOpacity,
            },
          ]}
        >
          <Animated.View
            style={[
              styles.endLogoCard,
              {
                transform: [{ scale: endLogoScale }],
              },
            ]}
          >
            <View style={styles.endLogoRing}>
              <Image source={APP_LOGO_SOURCE} style={styles.endLogoImage} resizeMode="cover" />
            </View>
            <Text style={styles.endLogoOrgText} numberOfLines={2}>
              {orgName}
            </Text>
            <Text style={styles.endLogoSubtext}>Smart Attendance &amp; Leave Management</Text>
          </Animated.View>
        </Animated.View>
      )}

      {/* Top Controls Bar */}
      <View
        style={[
          styles.topBar,
          {
            paddingTop: Math.max(insets.top, 16) + 8,
          },
        ]}
      >
        <Pressable
          onPress={handleToggleMute}
          accessibilityLabel={isMuted ? 'Unmute intro video' : 'Mute intro video'}
          style={styles.glassPill}
        >
          {isMuted ? (
            <VolumeX size={15} color="#FFFFFF" />
          ) : (
            <Volume2 size={15} color="#FFFFFF" />
          )}
          <Text style={styles.glassPillText}>{isMuted ? 'Sound Off' : 'Sound On'}</Text>
        </Pressable>

        <Pressable
          onPress={handleSkip}
          accessibilityLabel="Skip intro video"
          style={styles.glassPill}
        >
          <Text style={styles.glassPillText}>Skip Intro</Text>
          <ArrowRight size={14} color="#FFFFFF" />
        </Pressable>
      </View>

      {/* Bottom Branded Gradient Scrim */}
      <LinearGradient
        colors={['transparent', 'rgba(15, 23, 42, 0.72)', 'rgba(15, 23, 42, 0.96)']}
        style={[
          styles.bottomOverlay,
          {
            paddingBottom: Math.max(insets.bottom, 20) + 16,
          },
        ]}
      >
        <View style={styles.brandRow}>
          <View style={styles.logoFrame}>
            <Image source={APP_LOGO_SOURCE} style={styles.logoImage} resizeMode="cover" />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={styles.brandBadgeText}>SMART ATTENDANCE &amp; LEAVE</Text>
            <Text style={styles.orgTitle} numberOfLines={2}>
              {orgName}
            </Text>
          </View>
        </View>
        <Text style={styles.subtitle}>
          Biometric attendance tracking, instant leave approvals &amp; team coverage in one place.
        </Text>

        <Pressable onPress={handleSkip} style={styles.continueBtn}>
          <Text style={styles.continueBtnText}>Get Started</Text>
          <ArrowRight size={16} color="#0F172A" />
        </Pressable>
      </LinearGradient>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: '#0F172A',
    zIndex: 998,
  },
  topBar: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    paddingHorizontal: 18,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    zIndex: 10,
  },
  glassPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
    backgroundColor: 'rgba(15, 23, 42, 0.58)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.22)',
  },
  glassPillText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '700',
  },
  bottomOverlay: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    paddingTop: 56,
    paddingHorizontal: 22,
    gap: 8,
  },
  brandRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  logoFrame: {
    width: 54,
    height: 54,
    borderRadius: 14,
    overflow: 'hidden',
    backgroundColor: 'rgba(255, 255, 255, 0.14)',
    borderWidth: 1.5,
    borderColor: 'rgba(255, 255, 255, 0.32)',
    flexShrink: 0,
  },
  logoImage: {
    width: '100%',
    height: '100%',
  },
  brandBadgeText: {
    color: '#38BDF8',
    fontSize: 10.5,
    fontWeight: '800',
    letterSpacing: 0.6,
    marginBottom: 2,
  },
  orgTitle: {
    color: '#FFFFFF',
    fontSize: 22,
    fontWeight: '800',
    letterSpacing: -0.3,
  },
  subtitle: {
    color: 'rgba(226, 232, 240, 0.85)',
    fontSize: 13,
    lineHeight: 18,
  },
  continueBtn: {
    marginTop: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: '#FFFFFF',
    paddingVertical: 13,
    borderRadius: 14,
  },
  continueBtnText: {
    color: '#0F172A',
    fontSize: 14.5,
    fontWeight: '800',
  },
  endLogoOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(15, 23, 42, 0.88)',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 28,
    paddingBottom: 140,
    zIndex: 5,
  },
  endLogoCard: {
    alignItems: 'center',
    gap: 12,
  },
  endLogoRing: {
    width: 124,
    height: 124,
    borderRadius: 30,
    overflow: 'hidden',
    backgroundColor: 'rgba(255, 255, 255, 0.14)',
    borderWidth: 2,
    borderColor: 'rgba(56, 189, 248, 0.55)',
    shadowColor: '#38BDF8',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.35,
    shadowRadius: 20,
    elevation: 10,
  },
  endLogoImage: {
    width: '100%',
    height: '100%',
  },
  endLogoOrgText: {
    color: '#FFFFFF',
    fontSize: 20,
    fontWeight: '800',
    textAlign: 'center',
    marginTop: 4,
  },
  endLogoSubtext: {
    color: '#38BDF8',
    fontSize: 12,
    fontWeight: '700',
    letterSpacing: 0.4,
    textAlign: 'center',
  },
});
