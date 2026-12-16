import React, { useEffect, useState, useCallback } from 'react';
import { View, StyleSheet } from 'react-native';
import { NavigationContainer } from '@react-navigation/native';
import { useShallow } from 'zustand/react/shallow';
import { useAuthStore } from '../store/useAuthStore';
import { AuthNavigator } from './AuthNavigator';
import { MainTabNavigator } from './MainTabNavigator';
import { SplashScreen } from '../components/SplashScreen';
import { VersionLockScreen } from '../components/VersionLockScreen';

export const AppNavigator: React.FC = () => {
  const {
    isAuthenticated,
    isLoading,
    initialize,
    currentOrgName,
    isVersionLocked,
    versionLockInfo,
    recheckVersionGate,
  } = useAuthStore(
    useShallow((s) => ({
      isAuthenticated: s.isAuthenticated,
      isLoading: s.isLoading,
      initialize: s.initialize,
      currentOrgName: s.currentOrgName,
      isVersionLocked: s.isVersionLocked,
      versionLockInfo: s.versionLockInfo,
      recheckVersionGate: s.recheckVersionGate,
    }))
  );
  const [splashFinished, setSplashFinished] = useState(false);

  const handleSplashComplete = useCallback(() => {
    setSplashFinished(true);
  }, []);

  useEffect(() => {
    initialize();
  }, [initialize]);

  return (
    <View style={styles.root}>
      {isVersionLocked && versionLockInfo ? (
        <VersionLockScreen updateInfo={versionLockInfo} onRecheck={recheckVersionGate} />
      ) : (
        <NavigationContainer>
          {isAuthenticated ? <MainTabNavigator /> : <AuthNavigator />}
        </NavigationContainer>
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
