import React, { useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  Modal,
  Pressable,
  TextInput,
  ScrollView,
  ActivityIndicator,
  Alert,
} from 'react-native';
import {
  UploadCloud,
  X,
  CheckCircle2,
  AlertCircle,
  HardDrive,
  FileText,
  FolderDown,
  ExternalLink,
  Sparkles,
} from 'lucide-react-native';
import { useTheme } from '../theme/ThemeContext';
import {
  publishAppUpdate,
  parseGoogleDriveLink,
  openReleasesFolder,
  getReleasesFolderUrl,
  DEFAULT_RELEASES_FOLDER_SEARCH_URL,
  CURRENT_APP_VERSION,
  CURRENT_VERSION_CODE,
} from '../services/updateService';
import { triggerHaptic } from '../utils/haptics';

interface PublishUpdateModalProps {
  visible: boolean;
  orgId: string;
  adminEmail?: string;
  onClose: () => void;
  onSuccess?: () => void;
}

export const PublishUpdateModal: React.FC<PublishUpdateModalProps> = ({
  visible,
  orgId,
  adminEmail,
  onClose,
  onSuccess,
}) => {
  const { colors, typography, borderRadius, elevation } = useTheme();

  const versionParts = CURRENT_APP_VERSION.split('.').map((p) => parseInt(p, 10) || 0);
  while (versionParts.length < 3) versionParts.push(0);
  const nextSuggestedVersion = `${versionParts[0]}.${versionParts[1]}.${versionParts[2] + 1}`;
  const nextSuggestedCode = CURRENT_VERSION_CODE + 1;

  const [version, setVersion] = useState(nextSuggestedVersion);
  const [versionCode, setVersionCode] = useState(String(nextSuggestedCode));
  const [apkUrl, setApkUrl] = useState('');
  const [folderUrl, setFolderUrl] = useState('');
  const [releaseNotes, setReleaseNotes] = useState('');
  const [fileSize, setFileSize] = useState('');
  const [forceUpdate, setForceUpdate] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [statusMessage, setStatusMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  React.useEffect(() => {
    let isMounted = true;
    if (visible) {
      getReleasesFolderUrl(orgId).then((url) => {
        if (!isMounted) return;
        setFolderUrl(url);
        setApkUrl((prev) => (prev ? prev : url));
      });
    }
    return () => {
      isMounted = false;
    };
  }, [visible, orgId]);

  const driveInfo = parseGoogleDriveLink(apkUrl);

  const handleOneClickPublish = async () => {
    triggerHaptic.medium();
    const cleanVer = (version.trim() || nextSuggestedVersion);
    const cleanCode = parseInt(versionCode.trim(), 10) || nextSuggestedCode;
    const targetLink = apkUrl.trim() || folderUrl || DEFAULT_RELEASES_FOLDER_SEARCH_URL;
    const driveParsed = parseGoogleDriveLink(targetLink);

    setIsSubmitting(true);
    setStatusMessage(null);

    const todayStr = new Date().toISOString().slice(0, 10);
    const res = await publishAppUpdate(
      {
        version: cleanVer,
        versionCode: cleanCode,
        apkUrl: targetLink,
        directDownloadUrl: driveParsed.directDownloadUrl || targetLink,
        webPreviewUrl: driveParsed.webPreviewUrl || targetLink,
        folderUrl: folderUrl || targetLink,
        releaseDate: todayStr,
        releaseNotes:
          releaseNotes.trim() ||
          `Production update v${cleanVer} from Google Drive AttendanceApp_Releases folder.`,
        forceUpdate,
        updatedBy: adminEmail || 'Administrator',
      },
      orgId
    );

    setIsSubmitting(false);

    if (res.success) {
      triggerHaptic.success();
      setStatusMessage({
        type: 'success',
        text: `⚡ Update v${cleanVer} (${cleanCode}) successfully published from AttendanceApp_Releases! All employee devices will now receive this update.`,
      });
      setTimeout(() => {
        onSuccess?.();
        onClose();
      }, 1800);
    } else {
      triggerHaptic.error();
      setStatusMessage({
        type: 'error',
        text: res.error || 'Failed to publish update to Firestore.',
      });
    }
  };

  const handlePublish = async () => {
    const cleanVersion = version.trim();
    const cleanApk = apkUrl.trim();
    const parsedCode = parseInt(versionCode.trim(), 10);

    if (!cleanVersion) {
      triggerHaptic.error();
      Alert.alert('Version Required', 'Please enter a version number (e.g. 1.0.3).');
      return;
    }

    if (isNaN(parsedCode) || parsedCode <= 0) {
      triggerHaptic.error();
      Alert.alert('Version Code Required', 'Please enter a valid numeric build code (e.g. 4).');
      return;
    }

    if (!cleanApk) {
      triggerHaptic.error();
      Alert.alert('Google Drive Link Required', 'Please provide the Google Drive link to the updated APK file.');
      return;
    }

    setIsSubmitting(true);
    setStatusMessage(null);
    triggerHaptic.medium();

    const todayStr = new Date().toISOString().slice(0, 10);

    const res = await publishAppUpdate(
      {
        version: cleanVersion,
        versionCode: parsedCode,
        apkUrl: cleanApk,
        directDownloadUrl: driveInfo.directDownloadUrl,
        webPreviewUrl: driveInfo.webPreviewUrl,
        releaseDate: todayStr,
        releaseNotes: releaseNotes.trim() || 'General performance upgrades and fixes.',
        fileSize: fileSize.trim() || undefined,
        forceUpdate,
        updatedBy: adminEmail || 'Administrator',
      },
      orgId
    );

    setIsSubmitting(false);

    if (res.success) {
      triggerHaptic.success();
      setStatusMessage({
        type: 'success',
        text: `App update v${cleanVersion} (${parsedCode}) published to Cloud Firestore! All employee apps will now receive this update.`,
      });
      setTimeout(() => {
        onSuccess?.();
        onClose();
      }, 1800);
    } else {
      triggerHaptic.error();
      setStatusMessage({
        type: 'error',
        text: res.error || 'Failed to publish update to Firestore.',
      });
    }
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onClose}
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
                { backgroundColor: colors.primaryLight + '20', borderRadius: borderRadius.full },
              ]}
            >
              <UploadCloud size={24} color={colors.primary} />
            </View>

            <View style={{ flex: 1, marginLeft: 12 }}>
              <Text style={[typography.h3, { color: colors.textPrimary }]}>
                Publish App Update
              </Text>
              <Text style={[typography.caption, { color: colors.textSecondary }]}>
                Share new APK located on Google Drive
              </Text>
            </View>

            <Pressable
              onPress={onClose}
              hitSlop={8}
              style={[
                styles.closeBtn,
                { backgroundColor: colors.surfaceSubtle, borderRadius: borderRadius.full },
              ]}
            >
              <X size={16} color={colors.textSecondary} />
            </Pressable>
          </View>

          <ScrollView style={styles.scrollBody} showsVerticalScrollIndicator={false}>
            {/* Current Installed App Reference */}
            <View
              style={[
                styles.currentRefBox,
                {
                  backgroundColor: colors.surfaceSubtle,
                  borderColor: colors.border,
                  borderRadius: borderRadius.sm,
                },
              ]}
            >
              <Text style={[typography.caption, { color: colors.textSecondary }]}>
                Current Installed App: <Text style={{ fontWeight: '700', color: colors.primary }}>v{CURRENT_APP_VERSION} (Build {CURRENT_VERSION_CODE})</Text>
              </Text>
            </View>

            {/* Quick 1-Click Publish from AttendanceApp_Releases */}
            <View
              style={[
                styles.quickCard,
                {
                  backgroundColor: colors.primaryLight + '12',
                  borderColor: colors.primary,
                  borderRadius: borderRadius.md,
                },
              ]}
            >
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 4 }}>
                <FolderDown size={18} color={colors.primary} />
                <Text style={[typography.subtitle2, { color: colors.primary, fontWeight: '700' }]}>
                  One-Click from AttendanceApp_Releases
                </Text>
              </View>
              <Text style={[typography.caption, { color: colors.textSecondary, marginBottom: 10, lineHeight: 17 }]}>
                Instantly releases <Text style={{ fontWeight: '700', color: colors.textPrimary }}>v{nextSuggestedVersion} (Build {nextSuggestedCode})</Text> pointing to Google Drive folder <Text style={{ fontWeight: '700', color: colors.textPrimary }}>AttendanceApp_Releases</Text>.
              </Text>

              <View style={{ flexDirection: 'row', gap: 8 }}>
                <Pressable
                  onPress={handleOneClickPublish}
                  disabled={isSubmitting}
                  style={[
                    styles.oneClickQuickBtn,
                    {
                      backgroundColor: colors.primary,
                      borderRadius: borderRadius.sm,
                      opacity: isSubmitting ? 0.7 : 1,
                    },
                  ]}
                >
                  {isSubmitting ? (
                    <ActivityIndicator size="small" color="#FFFFFF" />
                  ) : (
                    <>
                      <Sparkles size={14} color="#FFFFFF" />
                      <Text style={[typography.caption, { color: '#FFFFFF', fontWeight: '700' }]}>
                        ⚡ 1-Click Publish
                      </Text>
                    </>
                  )}
                </Pressable>

                <Pressable
                  onPress={() => openReleasesFolder(folderUrl)}
                  style={[
                    styles.openFolderBtn,
                    {
                      backgroundColor: colors.surfaceSubtle,
                      borderColor: colors.border,
                      borderRadius: borderRadius.sm,
                    },
                  ]}
                >
                  <ExternalLink size={13} color={colors.textSecondary} />
                  <Text style={[typography.caption, { color: colors.textSecondary, fontWeight: '600' }]}>
                    Open Drive Folder
                  </Text>
                </Pressable>
              </View>
            </View>

            {/* Version & Code Inputs */}
            <View style={styles.rowInputs}>
              <View style={{ flex: 1 }}>
                <Text style={[typography.caption, { color: colors.textSecondary, marginBottom: 4, fontWeight: '700' }]}>
                  New Version (e.g. 1.0.3) *
                </Text>
                <TextInput
                  value={version}
                  onChangeText={setVersion}
                  placeholder="1.0.3"
                  placeholderTextColor={colors.textTertiary}
                  style={[
                    styles.input,
                    {
                      backgroundColor: colors.surfaceSubtle,
                      borderColor: colors.border,
                      color: colors.textPrimary,
                      borderRadius: borderRadius.sm,
                    },
                  ]}
                />
              </View>

              <View style={{ width: 120 }}>
                <Text style={[typography.caption, { color: colors.textSecondary, marginBottom: 4, fontWeight: '700' }]}>
                  Build Code *
                </Text>
                <TextInput
                  value={versionCode}
                  onChangeText={setVersionCode}
                  placeholder="4"
                  keyboardType="numeric"
                  placeholderTextColor={colors.textTertiary}
                  style={[
                    styles.input,
                    {
                      backgroundColor: colors.surfaceSubtle,
                      borderColor: colors.border,
                      color: colors.textPrimary,
                      borderRadius: borderRadius.sm,
                    },
                  ]}
                />
              </View>
            </View>

            {/* Google Drive APK Link */}
            <View style={{ marginTop: 12 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 4 }}>
                <HardDrive size={14} color={colors.primary} />
                <Text style={[typography.caption, { color: colors.textSecondary, fontWeight: '700' }]}>
                  Google Drive APK Link *
                </Text>
              </View>
              <TextInput
                value={apkUrl}
                onChangeText={setApkUrl}
                placeholder="https://drive.google.com/file/d/1A2B3C.../view?usp=sharing"
                placeholderTextColor={colors.textTertiary}
                autoCapitalize="none"
                autoCorrect={false}
                style={[
                  styles.input,
                  {
                    backgroundColor: colors.surfaceSubtle,
                    borderColor: driveInfo.isValid ? colors.primary : colors.border,
                    color: colors.textPrimary,
                    borderRadius: borderRadius.sm,
                  },
                ]}
              />

              {driveInfo.fileId ? (
                <View style={styles.detectedDriveInfo}>
                  <CheckCircle2 size={12} color={colors.primary} />
                  <Text style={[typography.caption, { color: colors.primary, fontSize: 11 }]}>
                    Google Drive File ID detected: {driveInfo.fileId.slice(0, 16)}...
                  </Text>
                </View>
              ) : apkUrl.trim() ? (
                <Text style={[typography.caption, { color: colors.textTertiary, fontSize: 11, marginTop: 4 }]}>
                  Paste any Google Drive sharing link (make sure permission is set to &quot;Anyone with the link can view&quot;).
                </Text>
              ) : null}
            </View>

            {/* Approximate File Size (Optional) */}
            <View style={{ marginTop: 12 }}>
              <Text style={[typography.caption, { color: colors.textSecondary, marginBottom: 4, fontWeight: '700' }]}>
                APK File Size (Optional)
              </Text>
              <TextInput
                value={fileSize}
                onChangeText={setFileSize}
                placeholder="e.g. 28 MB"
                placeholderTextColor={colors.textTertiary}
                style={[
                  styles.input,
                  {
                    backgroundColor: colors.surfaceSubtle,
                    borderColor: colors.border,
                    color: colors.textPrimary,
                    borderRadius: borderRadius.sm,
                  },
                ]}
              />
            </View>

            {/* Release Notes */}
            <View style={{ marginTop: 12 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 4 }}>
                <FileText size={14} color={colors.textSecondary} />
                <Text style={[typography.caption, { color: colors.textSecondary, fontWeight: '700' }]}>
                  Release Notes / What&apos;s New
                </Text>
              </View>
              <TextInput
                value={releaseNotes}
                onChangeText={setReleaseNotes}
                placeholder="• Live biometric attendance sync optimizations&#10;• Faster dashboard loading"
                placeholderTextColor={colors.textTertiary}
                multiline
                numberOfLines={3}
                style={[
                  styles.textArea,
                  {
                    backgroundColor: colors.surfaceSubtle,
                    borderColor: colors.border,
                    color: colors.textPrimary,
                    borderRadius: borderRadius.sm,
                  },
                ]}
              />
            </View>

            {/* Force Update Switch */}
            <Pressable
              onPress={() => setForceUpdate(!forceUpdate)}
              style={[
                styles.forceRow,
                {
                  backgroundColor: forceUpdate ? colors.dangerBg : colors.surfaceSubtle,
                  borderColor: forceUpdate ? colors.danger : colors.border,
                  borderRadius: borderRadius.sm,
                },
              ]}
            >
              <View style={{ flex: 1 }}>
                <Text style={[typography.subtitle2, { color: colors.textPrimary, fontWeight: '700' }]}>
                  Enforce Required Update
                </Text>
                <Text style={[typography.caption, { color: colors.textSecondary }]}>
                  Users cannot dismiss update prompt until downloaded
                </Text>
              </View>
              <View
                style={[
                  styles.switchBox,
                  {
                    backgroundColor: forceUpdate ? colors.danger : colors.border,
                    borderRadius: borderRadius.full,
                  },
                ]}
              >
                <View
                  style={[
                    styles.switchDot,
                    {
                      backgroundColor: '#FFFFFF',
                      transform: [{ translateX: forceUpdate ? 14 : -2 }],
                    },
                  ]}
                />
              </View>
            </Pressable>

            {/* Status Message */}
            {statusMessage && (
              <View
                style={[
                  styles.statusBox,
                  {
                    backgroundColor: statusMessage.type === 'success' ? colors.primaryLight + '20' : colors.dangerBg,
                    borderColor: statusMessage.type === 'success' ? colors.primary : colors.danger,
                    borderRadius: borderRadius.sm,
                  },
                ]}
              >
                {statusMessage.type === 'success' ? (
                  <CheckCircle2 size={16} color={colors.primary} />
                ) : (
                  <AlertCircle size={16} color={colors.danger} />
                )}
                <Text
                  style={[
                    typography.caption,
                    {
                      color: statusMessage.type === 'success' ? colors.primary : colors.danger,
                      flex: 1,
                      fontWeight: '600',
                    },
                  ]}
                >
                  {statusMessage.text}
                </Text>
              </View>
            )}
          </ScrollView>

          {/* Action Buttons */}
          <View style={styles.footerActions}>
            <Pressable
              onPress={onClose}
              style={[
                styles.cancelBtn,
                {
                  backgroundColor: colors.surfaceSubtle,
                  borderColor: colors.border,
                  borderRadius: borderRadius.md,
                },
              ]}
            >
              <Text style={[typography.subtitle2, { color: colors.textPrimary }]}>Cancel</Text>
            </Pressable>

            <Pressable
              onPress={handlePublish}
              disabled={isSubmitting}
              style={[
                styles.publishBtn,
                {
                  backgroundColor: colors.primary,
                  borderRadius: borderRadius.md,
                  opacity: isSubmitting ? 0.7 : 1,
                },
              ]}
            >
              {isSubmitting ? (
                <ActivityIndicator size="small" color="#FFFFFF" />
              ) : (
                <>
                  <UploadCloud size={16} color="#FFFFFF" />
                  <Text style={[typography.subtitle2, { color: '#FFFFFF', fontWeight: '700' }]}>
                    Publish Update
                  </Text>
                </>
              )}
            </Pressable>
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
    maxWidth: 440,
    maxHeight: '90%',
    padding: 20,
    borderWidth: 1,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 12,
  },
  iconWrap: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  closeBtn: {
    width: 32,
    height: 32,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scrollBody: {
    maxHeight: 460,
  },
  currentRefBox: {
    padding: 10,
    borderWidth: 1,
    marginBottom: 12,
  },
  quickCard: {
    padding: 12,
    borderWidth: 1.5,
    marginBottom: 14,
  },
  oneClickQuickBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 9,
    paddingHorizontal: 12,
  },
  openFolderBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 9,
    paddingHorizontal: 12,
    borderWidth: 1,
  },
  rowInputs: {
    flexDirection: 'row',
    gap: 10,
  },
  input: {
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 9,
    fontSize: 14,
  },
  textArea: {
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 9,
    fontSize: 14,
    minHeight: 65,
    textAlignVertical: 'top',
  },
  detectedDriveInfo: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 5,
  },
  forceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: 12,
    borderWidth: 1,
    marginTop: 14,
  },
  switchBox: {
    width: 40,
    height: 24,
    justifyContent: 'center',
    paddingHorizontal: 3,
  },
  switchDot: {
    width: 18,
    height: 18,
    borderRadius: 9,
  },
  statusBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    padding: 10,
    borderWidth: 1,
    marginTop: 12,
  },
  footerActions: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 16,
  },
  cancelBtn: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 12,
    borderWidth: 1,
  },
  publishBtn: {
    flex: 2,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 12,
  },
});
