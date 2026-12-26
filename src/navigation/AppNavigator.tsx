import React, { useEffect, useState, useCallback, useRef } from 'react';
import { View, StyleSheet } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { NavigationContainer } from '@react-navigation/native';
import { useShallow } from 'zustand/react/shallow';
import { useAuthStore } from '../store/useAuthStore';
import { AuthNavigator } from './AuthNavigator';
import { MainTabNavigator } from './MainTabNavigator';
import { SplashScreen } from '../components/SplashScreen';
import { IntroVideoScreen } from '../components/IntroVideoScreen';
import { VersionLockScreen } from '../components/VersionLockScreen';

const INTRO_SEEN_KEY = '@intro_video_seen_v1';

export const AppNavigator: React.FC = () => {
  const {
    isAuthenticated,
    isLoading,
    initialize,
    currentOrgName,
    isVersionLocked,
    versionLockInfo,
    recheckVersionGate,
    introReplayNonce,
  } = useAuthStore(
    useShallow((s) => ({
      isAuthenticated: s.isAuthenticated,
      isLoading: s.isLoading,
      initialize: s.initialize,
      currentOrgName: s.currentOrgName,
      isVersionLocked: s.isVersionLocked,
      versionLockInfo: s.versionLockInfo,
      recheckVersionGate: s.recheckVersionGate,
      introReplayNonce: s.introReplayNonce,
    }))
  );
  const [splashFinished, setSplashFinished] = useState(false);
  const [showIntroVideo, setShowIntroVideo] = useState(false);
  const prevReplayNonceRef = useRef(introReplayNonce);

  const handleSplashComplete = useCallback(() => {
    setSplashFinished(true);
  }, []);

  const handleIntroComplete = useCallback(() => {
    setShowIntroVideo(false);
    AsyncStorage.setItem(INTRO_SEEN_KEY, 'true').catch(() => {});
  }, []);

  useEffect(() => {
    initialize();
    AsyncStorage.getItem(INTRO_SEEN_KEY)
      .then((seen) => {
        if (seen !== 'true') {
          setShowIntroVideo(true);
        }
      })
      .catch(() => {});
  }, [initialize]);

  // Allow replaying the intro video anytime from Profile
  useEffect(() => {
    if (introReplayNonce !== prevReplayNonceRef.current) {
      prevReplayNonceRef.current = introReplayNonce;
      setShowIntroVideo(true);
    }
  }, [introReplayNonce]);

  return (
    <View style={styles.root}>
      {isVersionLocked && versionLockInfo ? (
        <VersionLockScreen updateInfo={versionLockInfo} onRecheck={recheckVersionGate} />
      ) : (
        <NavigationContainer>
          {isAuthenticated ? <MainTabNavigator /> : <AuthNavigator />}
        </NavigationContainer>
      )}

      {splashFinished && showIntroVideo && !isVersionLocked && (
        <IntroVideoScreen
          orgName={currentOrgName || 'Divisional Secretariat Office'}
          onComplete={handleIntroComplete}
        />
      )}

      {!splashFinished && (
        <SplashScreen
          isReady={!isLoading}
          onAnimationComplete={handleSplashComplete}
          orgName={currentOrgName || 'Divisional Secretariat Office'}
        />
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
});
