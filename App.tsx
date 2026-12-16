import React from 'react';
import { StyleSheet } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { ThemeProvider, useTheme } from './src/theme/ThemeContext';
import { AppNavigator } from './src/navigation/AppNavigator';
import { MobileViewportShell } from './src/components/MobileViewportShell';
import { ToastHost } from './src/components/ToastHost';

const ThemedAppRoot: React.FC = () => {
  const { isDark } = useTheme();

  return (
    <MobileViewportShell>
      <StatusBar style={isDark ? 'light' : 'dark'} />
      <AppNavigator />
      <ToastHost />
    </MobileViewportShell>
  );
};

export default function App() {
  return (
    <GestureHandlerRootView style={styles.container}>
      <SafeAreaProvider>
        <ThemeProvider>
          <ThemedAppRoot />
        </ThemeProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
});
