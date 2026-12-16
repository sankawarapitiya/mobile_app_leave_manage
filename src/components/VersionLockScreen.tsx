import React, { useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  Pressable,
  ScrollView,
  Platform,
  ActivityIndicator,
  Alert,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import {
  ShieldAlert,
  Download,
  ExternalLink,
  RefreshCw,
  Lock,
  DatabaseZap,
} from 'lucide-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../theme/ThemeContext';
import { AppUpdateInfo } from '../types';
import {
  CURRENT_APP_VERSION,
  CURRENT_VERSION_CODE,
  downloadAndInstallApk,
  openGoogleDriveUpdate,
  DEFAULT_RELEASES_FOLDER_SEARCH_URL,
} from '../services/updateService';
import { triggerHaptic } from '../utils/haptics';
import { useResponsiveLayout } from '../utils/responsive';

interface VersionLockScreenProps {
  updateInfo: AppUpdateInfo;
  onRecheck: () => Promise<void>;
}

export const VersionLockScreen: React.FC<VersionLockScreenProps> = ({
  updateInfo,
  onRecheck,
}) => {
  const insets = useSafeAreaInsets();
  const { colors, typography, borderRadius, isDark } = useTheme();
  const { isCompact, horizontalPadding } = useResponsiveLayout();

  const [isDownloading, setIsDownloading] = useState(false);
  const [statusText, setStatusText] = useState('');
  const [rechecking, setRechecking] = useState(false);

  const handleUpdateNow = async () => {
    triggerHaptic.medium();
    if (Platform.OS === 'web') {
      const targetUrl =
        updateInfo.webPreviewUrl || updateInfo.apkUrl || DEFAULT_RELEASES_FOLDER_SEARCH_URL;
      await openGoogleDriveUpdate(targetUrl, false);
      return;
    }

    const targetUrl = updateInfo.directDownloadUrl || updateInfo.apkUrl;
    if (!targetUrl) {
      Alert.alert('Update Link Missing', 'Please open the Google Drive releases folder to download the latest APK.');
      return;
    }

    setIsDownloading(true);
    setStatusText('Connecting to release server...');
    try {
      const res = await downloadAndInstallApk(targetUrl, (progress, written, total) => {
        const mbW = (written / (1024 * 1024)).toFixed(1);
        const mbT = total > 0 ? (total / (1024 * 1024)).toFixed(1) : '?';
        setStatusText(`Downloading v${updateInfo.version}: ${mbW}MB / ${mbT}MB (${Math.round(progress * 100)}%)`);
      });
      setIsDownloading(false);
      if (res.success) {
        triggerHaptic.success();
        setStatusText('Installer launched! Complete the installation to unlock database access.');
      } else {
        setStatusText('');
        await openGoogleDriveUpdate(updateInfo.webPreviewUrl || updateInfo.apkUrl, false);
      }
    } catch (err: any) {
      setIsDownloading(false);
      setStatusText(err?.message || 'Download failed.');
    }
  };

  const handleRecheck = async () => {
    triggerHaptic.selection();
    setRechecking(true);
    try {
      await onRecheck();
    } finally {
      setRechecking(false);
    }
  };

  return (
    <View style={[styles.root, { backgroundColor: colors.background }]}>
      <ScrollView
        contentContainerStyle={[
          styles.scroll,
          {
            paddingTop: Math.max(insets.top, 16) + 16,
            paddingBottom: insets.bottom + 28,
            paddingHorizontal: horizontalPadding,
          },
        ]}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.maxBox}>
          <LinearGradient
            colors={isDark ? ['#450A0A', '#7F1D1D', '#991B1B'] : ['#991B1B', '#DC2626', '#E11D48']}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={[styles.hero, { borderRadius: borderRadius.xl, padding: isCompact ? 18 : 22 }]}
          >
            <View style={styles.lockPill}>
              <DatabaseZap size={13} color="#FECACA" />
              <Text style={styles.lockPillText}>DATABASE CONNECTION LOCKED</Text>
            </View>

            <View style={styles.iconCircle}>
              <Lock size={28} color="#FFFFFF" />
            </View>

            <Text style={[typography.h1, { color: '#FFFFFF', textAlign: 'center', marginTop: 12, fontSize: isCompact ? 20 : 23 }]}>
              Mandatory Update Required
            </Text>
            <Text style={[typography.body2, { color: 'rgba(255,255,255,0.88)', textAlign: 'center', marginTop: 6, lineHeight: 19 }]}>
              Only the latest mobile app version is permitted to operate and connect to the organization database.
            </Text>
          </LinearGradient>

          <View
            style={[
              styles.card,
              {
                backgroundColor: colors.card,
                borderColor: colors.border,
                borderRadius: borderRadius.lg,
              },
            ]}
          >
            <View
              style={[
                styles.versionCompare,
                {
                  backgroundColor: colors.surfaceSubtle,
                  borderColor: colors.border,
                  borderRadius: borderRadius.md,
                },
              ]}
            >
              <View style={styles.verCol}>
                <Text style={[typography.caption, { color: colors.danger, fontWeight: '700' }]}>
                  OUTDATED
                </Text>
                <Text style={[typography.subtitle1, { color: colors.textSecondary, fontWeight: '700', marginTop: 2 }]}>
                  v{CURRENT_APP_VERSION} ({CURRENT_VERSION_CODE})
                </Text>
              </View>

              <Text style={{ color: colors.primary, fontSize: 20, fontWeight: '800' }}>→</Text>

              <View style={styles.verCol}>
                <Text style={[typography.caption, { color: colors.success, fontWeight: '800' }]}>
                  REQUIRED LATEST
                </Text>
                <Text style={[typography.subtitle1, { color: colors.primary, fontWeight: '800', marginTop: 2 }]}>
                  v{updateInfo.version} ({updateInfo.versionCode})
                </Text>
              </View>
            </View>

            <View
              style={[
                styles.noticeBox,
                {
                  backgroundColor: colors.dangerBg,
                  borderColor: colors.danger + '44',
                  borderRadius: borderRadius.md,
                },
              ]}
            >
              <ShieldAlert size={16} color={colors.danger} />
              <Text style={[typography.caption, { color: colors.danger, flex: 1, fontWeight: '600', lineHeight: 16 }]}>
                Active attendance sync, leave balance queries, and leave requests are suspended on v{CURRENT_APP_VERSION} until you upgrade to v{updateInfo.version}.
              </Text>
            </View>

            {updateInfo.releaseNotes ? (
              <View>
                <Text style={[typography.caption, { color: colors.textSecondary, fontWeight: '700', marginBottom: 4 }]}>
                  RELEASE NOTES
                </Text>
                <Text style={[typography.body2, { color: colors.textPrimary, lineHeight: 19 }]}>
                  {updateInfo.releaseNotes}
                </Text>
              </View>
            ) : null}

            {statusText ? (
              <Text style={[typography.caption, { color: colors.primary, fontWeight: '700', textAlign: 'center' }]}>
                {statusText}
              </Text>
            ) : null}

            <Pressable
              onPress={handleUpdateNow}
              disabled={isDownloading}
              style={[
                styles.primaryBtn,
                {
                  backgroundColor: colors.primary,
                  borderRadius: borderRadius.md,
                  opacity: isDownloading ? 0.75 : 1,
                },
              ]}
            >
              {isDownloading ? (
                <ActivityIndicator size="small" color="#FFFFFF" />
              ) : (
                <Download size={18} color="#FFFFFF" />
              )}
              <Text style={[typography.button, { color: '#FFFFFF' }]}>
                {isDownloading ? 'Downloading Update...' : `Download & Install v${updateInfo.version}`}
              </Text>
            </Pressable>

            <Pressable
              onPress={() =>
                openGoogleDriveUpdate(
                  updateInfo.folderUrl || updateInfo.webPreviewUrl || DEFAULT_RELEASES_FOLDER_SEARCH_URL,
                  false
                )
              }
              style={[
                styles.secondaryBtn,
                {
                  backgroundColor: colors.surfaceSubtle,
                  borderColor: colors.border,
                  borderRadius: borderRadius.md,
                },
              ]}
            >
              <ExternalLink size={15} color={colors.textPrimary} />
              <Text style={[typography.subtitle2, { color: colors.textPrimary, fontWeight: '700' }]}>
                Open AttendanceApp_Releases Folder
              </Text>
            </Pressable>

            <Pressable onPress={handleRecheck} disabled={rechecking} style={styles.recheckBtn}>
              {rechecking ? (
                <ActivityIndicator size="small" color={colors.textSecondary} />
              ) : (
                <RefreshCw size={14} color={colors.textSecondary} />
              )}
              <Text style={[typography.caption, { color: colors.textSecondary, fontWeight: '700' }]}>
                Re-verify App Version
              </Text>
            </Pressable>
          </View>
        </View>
      </ScrollView>
    </View>
  );
};

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  scroll: {
    flexGrow: 1,
    justifyContent: 'center',
  },
  maxBox: {
    width: '100%',
    maxWidth: 440,
    alignSelf: 'center',
    gap: 16,
  },
  hero: {
    alignItems: 'center',
    shadowColor: '#991B1B',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.3,
    shadowRadius: 18,
    elevation: 6,
  },
  lockPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: 'rgba(0,0,0,0.28)',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    marginBottom: 12,
  },
  lockPillText: {
    color: '#FECACA',
    fontSize: 10.5,
    fontWeight: '800',
    letterSpacing: 0.4,
  },
  iconCircle: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: 'rgba(255,255,255,0.16)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.28)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  card: {
    padding: 18,
    borderWidth: 1,
    gap: 14,
  },
  versionCompare: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-around',
    padding: 12,
    borderWidth: 1,
  },
  verCol: {
    alignItems: 'center',
  },
  noticeBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 12,
    borderWidth: 1,
  },
  primaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 14,
  },
  secondaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 11,
    borderWidth: 1,
  },
  recheckBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 6,
  },
});
