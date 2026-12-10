import React, { useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  Modal,
  Pressable,
  ScrollView,
  ActivityIndicator,
  Alert,
} from 'react-native';
import {
  ArrowUpCircle,
  Download,
  ExternalLink,
  Sparkles,
  X,
  AlertTriangle,
  HardDrive,
  CheckCircle2,
} from 'lucide-react-native';
import { useTheme } from '../theme/ThemeContext';
import { AppUpdateInfo } from '../types';
import {
  openGoogleDriveUpdate,
  downloadAndInstallApk,
  CURRENT_APP_VERSION,
  CURRENT_VERSION_CODE,
} from '../services/updateService';
import { triggerHaptic } from '../utils/haptics';

interface AppUpdateModalProps {
  visible: boolean;
  updateInfo: AppUpdateInfo | null;
  onClose: () => void;
}

export const AppUpdateModal: React.FC<AppUpdateModalProps> = ({
  visible,
  updateInfo,
  onClose,
}) => {
  const { colors, typography, borderRadius, elevation } = useTheme();

  const [isDownloading, setIsDownloading] = useState(false);
  const [downloadProgress, setDownloadProgress] = useState(0); // 0 to 1
  const [downloadStatus, setDownloadStatus] = useState<string>('');
  const [installReady, setInstallReady] = useState(false);

  if (!updateInfo) return null;

  const isForce = Boolean(updateInfo.forceUpdate);

  const handleDownload = async () => {
    if (isDownloading) return;
    triggerHaptic.selection();

    const targetUrl = updateInfo.directDownloadUrl || updateInfo.apkUrl;
    if (!targetUrl) {
      Alert.alert('Download Error', 'APK download link is not available.');
      return;
    }

    setIsDownloading(true);
    setInstallReady(false);
    setDownloadProgress(0);
    setDownloadStatus('Starting download...');

    try {
      const result = await downloadAndInstallApk(targetUrl, (progress, written, total) => {
        setDownloadProgress(progress);
        const mbWritten = (written / (1024 * 1024)).toFixed(1);
        const mbTotal = total > 0 ? (total / (1024 * 1024)).toFixed(1) : '?';
        const pct = Math.round(progress * 100);
        setDownloadStatus(`Downloading APK: ${mbWritten}MB / ${mbTotal}MB (${pct}%)`);
      });

      setIsDownloading(false);

      if (result.success) {
        triggerHaptic.success();
        if (result.actionTaken === 'intent_launched') {
          setInstallReady(true);
          setDownloadStatus('Download complete! Tap "Update" on the installer prompt.');
        } else {
          setDownloadStatus('Download opened in browser.');
        }
      } else {
        triggerHaptic.error();
        setDownloadStatus('');
        Alert.alert(
          'Installation Notice',
          result.error || 'Failed to download APK directly. Opening AttendanceApp_Releases folder.',
          [
            {
              text: 'Open Drive Folder',
              onPress: () =>
                openGoogleDriveUpdate(updateInfo.webPreviewUrl || updateInfo.apkUrl, false),
            },
            { text: 'Cancel', style: 'cancel' },
          ]
        );
      }
    } catch (err: any) {
      setIsDownloading(false);
      triggerHaptic.error();
      setDownloadStatus('');
      Alert.alert('Error', err?.message || 'Download could not be completed.');
    }
  };

  const handleOpenDrive = async () => {
    triggerHaptic.selection();
    const targetUrl = updateInfo.webPreviewUrl || updateInfo.apkUrl;
    await openGoogleDriveUpdate(targetUrl, false);
  };

  const handleDismiss = () => {
    if (!isForce && !isDownloading) {
      triggerHaptic.selection();
      onClose();
    }
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={handleDismiss}
    >
      <View style={styles.overlay}>
        <View
          style={[
            styles.card,
            {
              backgroundColor: colors.card,
              borderColor: colors.border,
              borderRadius: borderRadius.xl,
              ...elevation.lg,
              shadowColor: colors.shadowColor,
            },
          ]}
        >
          {/* Header */}
          <View style={styles.headerRow}>
            <View
              style={[
                styles.iconWrap,
                {
                  backgroundColor: colors.primaryLight + '20',
                  borderRadius: borderRadius.full,
                },
              ]}
            >
              <ArrowUpCircle size={28} color={colors.primary} />
            </View>

            <View style={{ flex: 1, marginLeft: 12 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <Text style={[typography.h3, { color: colors.textPrimary }]}>
                  Update Available
                </Text>
                {isForce && (
                  <View
                    style={[
                      styles.forceBadge,
                      { backgroundColor: colors.dangerBg, borderRadius: borderRadius.xs },
                    ]}
                  >
                    <Text
                      style={[
                        typography.caption,
                        { color: colors.danger, fontWeight: '700', fontSize: 10 },
                      ]}
                    >
                      REQUIRED
                    </Text>
                  </View>
                )}
              </View>
              <Text style={[typography.caption, { color: colors.textSecondary }]}>
                A new version of the app is ready to install
              </Text>
            </View>

            {!isForce && !isDownloading && (
              <Pressable
                onPress={handleDismiss}
                hitSlop={8}
                style={[
                  styles.closeBtn,
                  { backgroundColor: colors.surfaceSubtle, borderRadius: borderRadius.full },
                ]}
              >
                <X size={16} color={colors.textSecondary} />
              </Pressable>
            )}
          </View>

          {/* Version comparison row */}
          <View
            style={[
              styles.versionBanner,
              {
                backgroundColor: colors.surfaceSubtle,
                borderColor: colors.border,
                borderRadius: borderRadius.md,
              },
            ]}
          >
            <View style={styles.versionCol}>
              <Text style={[typography.caption, { color: colors.textTertiary }]}>Installed</Text>
              <Text style={[typography.subtitle2, { color: colors.textSecondary, fontWeight: '600' }]}>
                v{CURRENT_APP_VERSION} ({CURRENT_VERSION_CODE})
              </Text>
            </View>

            <View style={styles.versionArrow}>
              <Text style={{ color: colors.primary, fontSize: 18, fontWeight: '700' }}>→</Text>
            </View>

            <View style={styles.versionCol}>
              <Text style={[typography.caption, { color: colors.primary, fontWeight: '700' }]}>
                Latest
              </Text>
              <Text style={[typography.subtitle1, { color: colors.primary, fontWeight: '800' }]}>
                v{updateInfo.version} ({updateInfo.versionCode})
              </Text>
            </View>
          </View>

          {/* Details / Meta pills */}
          <View style={styles.metaPillsRow}>
            <View
              style={[
                styles.metaPill,
                { backgroundColor: colors.surfaceSubtle, borderRadius: borderRadius.sm },
              ]}
            >
              <HardDrive size={12} color={colors.textSecondary} />
              <Text style={[typography.caption, { color: colors.textSecondary, fontSize: 11 }]}>
                Google Drive APK {updateInfo.fileSize ? `• ${updateInfo.fileSize}` : ''}
              </Text>
            </View>

            {updateInfo.releaseDate && (
              <View
                style={[
                  styles.metaPill,
                  { backgroundColor: colors.surfaceSubtle, borderRadius: borderRadius.sm },
                ]}
              >
                <Text style={[typography.caption, { color: colors.textSecondary, fontSize: 11 }]}>
                  Released: {updateInfo.releaseDate}
                </Text>
              </View>
            )}
          </View>

          {/* Release Notes */}
          <View style={styles.notesSection}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 6 }}>
              <Sparkles size={14} color={colors.primary} />
              <Text style={[typography.subtitle2, { color: colors.textPrimary, fontWeight: '700' }]}>
                What&apos;s New
              </Text>
            </View>
            <ScrollView
              style={[
                styles.notesScroll,
                {
                  backgroundColor: colors.surfaceSubtle,
                  borderColor: colors.border,
                  borderRadius: borderRadius.md,
                },
              ]}
            >
              <Text
                style={[
                  typography.body2,
                  { color: colors.textPrimary, lineHeight: 20 },
                ]}
              >
                {updateInfo.releaseNotes || 'Bug fixes, performance upgrades, and live biometric sync improvements.'}
              </Text>
            </ScrollView>
          </View>

          {/* Download & Progress Section */}
          {isDownloading && (
            <View
              style={[
                styles.progressCard,
                {
                  backgroundColor: colors.surfaceSubtle,
                  borderColor: colors.border,
                  borderRadius: borderRadius.md,
                },
              ]}
            >
              <View style={styles.progressRow}>
                <ActivityIndicator size="small" color={colors.primary} />
                <Text
                  numberOfLines={1}
                  style={[typography.caption, { color: colors.textPrimary, fontWeight: '700', flex: 1, marginLeft: 8 }]}
                >
                  {downloadStatus || 'Downloading APK...'}
                </Text>
                <Text style={[typography.subtitle2, { color: colors.primary, fontWeight: '800' }]}>
                  {Math.round(downloadProgress * 100)}%
                </Text>
              </View>

              <View
                style={[
                  styles.progressBarTrack,
                  { backgroundColor: colors.border, borderRadius: borderRadius.full },
                ]}
              >
                <View
                  style={[
                    styles.progressBarFill,
                    {
                      backgroundColor: colors.primary,
                      borderRadius: borderRadius.full,
                      width: `${Math.max(5, Math.min(100, Math.round(downloadProgress * 100)))}%`,
                    },
                  ]}
                />
              </View>

              <Text style={[typography.caption, { color: colors.textTertiary, fontSize: 11, textAlign: 'center', marginTop: 4 }]}>
                Please keep the app open while downloading the update...
              </Text>
            </View>
          )}

          {installReady && !isDownloading && (
            <View
              style={[
                styles.readyCard,
                {
                  backgroundColor: colors.successBg || '#E6F9F0',
                  borderColor: colors.success || '#10B981',
                  borderRadius: borderRadius.md,
                },
              ]}
            >
              <CheckCircle2 size={16} color={colors.success || '#10B981'} />
              <Text
                style={[
                  typography.caption,
                  { color: colors.success || '#10B981', fontWeight: '700', flex: 1, marginLeft: 8 },
                ]}
              >
                Installer launched! Tap &ldquo;Update&rdquo; on your screen to complete.
              </Text>
            </View>
          )}

          {/* Action Buttons */}
          <View style={styles.actionsWrap}>
            <Pressable
              onPress={handleDownload}
              disabled={isDownloading}
              style={[
                styles.downloadBtn,
                {
                  backgroundColor: isDownloading ? colors.textTertiary : colors.primary,
                  borderRadius: borderRadius.md,
                  opacity: isDownloading ? 0.8 : 1,
                  ...elevation.sm,
                  shadowColor: colors.primary,
                },
              ]}
            >
              {isDownloading ? (
                <ActivityIndicator size="small" color="#FFFFFF" />
              ) : (
                <Download size={18} color="#FFFFFF" strokeWidth={2.5} />
              )}
              <Text style={[typography.subtitle2, { color: '#FFFFFF', fontWeight: '700' }]}>
                {isDownloading
                  ? 'Downloading APK...'
                  : installReady
                  ? 'Download & Install Again'
                  : 'Download & Install App'}
              </Text>
            </Pressable>

            {/* Open AttendanceApp_Releases folder in Google Drive */}
            <Pressable
              onPress={handleOpenDrive}
              disabled={isDownloading}
              style={[
                styles.drivePreviewBtn,
                {
                  backgroundColor: colors.surfaceSubtle,
                  borderColor: colors.border,
                  borderRadius: borderRadius.md,
                  opacity: isDownloading ? 0.5 : 1,
                },
              ]}
            >
              <ExternalLink size={14} color={colors.textSecondary} />
              <Text style={[typography.caption, { color: colors.textSecondary, fontWeight: '600' }]}>
                Open AttendanceApp_Releases Folder
              </Text>
            </Pressable>

            {!isForce && !isDownloading ? (
              <Pressable
                onPress={handleDismiss}
                style={styles.laterBtn}
              >
                <Text style={[typography.caption, { color: colors.textTertiary, fontWeight: '600' }]}>
                  Remind Me Later
                </Text>
              </Pressable>
            ) : isForce ? (
              <View style={styles.forceNotice}>
                <AlertTriangle size={12} color={colors.danger} />
                <Text style={[typography.caption, { color: colors.danger, fontSize: 11 }]}>
                  Please update to continue using the attendance system.
                </Text>
              </View>
            ) : null}
          </View>
        </View>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.65)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  card: {
    width: '100%',
    maxWidth: 420,
    padding: 22,
    borderWidth: 1,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 16,
  },
  iconWrap: {
    width: 48,
    height: 48,
    alignItems: 'center',
    justifyContent: 'center',
  },
  forceBadge: {
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  closeBtn: {
    width: 32,
    height: 32,
    alignItems: 'center',
    justifyContent: 'center',
  },
  versionBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-around',
    paddingVertical: 12,
    paddingHorizontal: 16,
    borderWidth: 1,
    marginBottom: 12,
  },
  versionCol: {
    alignItems: 'center',
  },
  versionArrow: {
    paddingHorizontal: 8,
  },
  metaPillsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 14,
    flexWrap: 'wrap',
  },
  metaPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  notesSection: {
    marginBottom: 14,
  },
  notesScroll: {
    maxHeight: 110,
    padding: 12,
    borderWidth: 1,
  },
  progressCard: {
    padding: 12,
    borderWidth: 1,
    marginBottom: 14,
  },
  progressRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 8,
  },
  progressBarTrack: {
    height: 8,
    width: '100%',
    overflow: 'hidden',
  },
  progressBarFill: {
    height: '100%',
  },
  readyCard: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 10,
    borderWidth: 1,
    marginBottom: 14,
  },
  actionsWrap: {
    gap: 10,
  },
  downloadBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 13,
  },
  drivePreviewBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 9,
    borderWidth: 1,
  },
  laterBtn: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 6,
  },
  forceNotice: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingTop: 4,
  },
});
