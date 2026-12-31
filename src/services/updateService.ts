import { Linking, Platform } from 'react-native';
import * as FileSystem from 'expo-file-system/legacy';
import * as IntentLauncher from 'expo-intent-launcher';
import Constants from 'expo-constants';
import { doc, getDoc, setDoc, onSnapshot } from 'firebase/firestore';
import { db, isFirebaseConfigured } from './firebase/config';
import { AppUpdateInfo, UpdateCheckResult } from '../types';
import appConfig from '../../app.json';

export interface DownloadProgressCallback {
  (progress: number, bytesWritten: number, totalBytes: number): void;
}

export interface DownloadAndInstallResult {
  success: boolean;
  error?: string;
  uri?: string;
  actionTaken: 'intent_launched' | 'opened_browser' | 'failed';
}

// Authoritative app version reading directly from app.json first so Web & Native stay strictly aligned
export const CURRENT_APP_VERSION: string =
  appConfig?.expo?.version || Constants?.expoConfig?.version || '1.0.10';
export const CURRENT_VERSION_CODE: number =
  Number(appConfig?.expo?.android?.versionCode ?? Constants?.expoConfig?.android?.versionCode ?? 11);

// Strict runtime version gate state: blocks all database queries/mutations when installed version < latest version
let _versionGateBlocked = false;
let _blockingUpdateInfo: AppUpdateInfo | null = null;

export function isClientOutdatedForDatabase(): boolean {
  return _versionGateBlocked;
}

export function getBlockingUpdateInfo(): AppUpdateInfo | null {
  return _blockingUpdateInfo;
}

export function setVersionGateState(isBlocked: boolean, info: AppUpdateInfo | null): void {
  _versionGateBlocked = isBlocked;
  _blockingUpdateInfo = info;
}

export async function assertClientIsLatestVersion(orgId?: string): Promise<void> {
  if (_versionGateBlocked) {
    throw new Error(
      `Outdated App Version (v${CURRENT_APP_VERSION}): Database access is disabled. Please update to v${_blockingUpdateInfo?.version || 'latest'} to connect.`
    );
  }
  const check = await checkForAppUpdate(orgId);
  if (check.isUpdateAvailable && check.updateInfo) {
    setVersionGateState(true, { ...check.updateInfo, forceUpdate: true });
    throw new Error(
      `Outdated App Version (v${CURRENT_APP_VERSION}): Only the latest version (v${check.updateInfo.version}) is allowed to connect to the database.`
    );
  }
}

export const DEFAULT_ORG_ID =
  process.env.EXPO_PUBLIC_DEFAULT_ORG_ID || 'DSOFFICE_LUNUGAMWEHERA';

/**
 * SECURITY: only HTTPS links on these hosts may be opened/downloaded as an app update.
 * Protects against a tampered update record pointing phones at an attacker's server.
 */
const TRUSTED_UPDATE_HOSTS = [
  'drive.google.com',
  'drive.usercontent.google.com',
  'docs.google.com',
  'expo.dev',
  'github.com',
  'objects.githubusercontent.com',
];

export function isTrustedUpdateUrl(raw: string): boolean {
  try {
    const u = new URL(String(raw || '').trim());
    if (u.protocol !== 'https:') return false;
    return TRUSTED_UPDATE_HOSTS.some((h) => u.hostname === h || u.hostname.endsWith('.' + h));
  } catch {
    return false;
  }
}

export const DEFAULT_RELEASES_FOLDER_NAME = 'AttendanceApp_Releases';
export const DEFAULT_RELEASES_FOLDER_SEARCH_URL =
  'https://drive.google.com/drive/search?q=AttendanceApp_Releases';

/**
 * Extracts Google Drive file ID from various sharing link formats and returns direct download and view URLs.
 */
export function parseGoogleDriveLink(rawUrl: string): {
  isValid: boolean;
  fileId: string | null;
  directDownloadUrl: string;
  webPreviewUrl: string;
} {
  const url = String(rawUrl || '').trim();
  if (!url) {
    return { isValid: false, fileId: null, directDownloadUrl: '', webPreviewUrl: '' };
  }

  // 1. Match /file/d/{FILE_ID}
  const fileDMatch = url.match(/\/file\/d\/([a-zA-Z0-9_-]+)/);
  if (fileDMatch && fileDMatch[1]) {
    const fileId = fileDMatch[1];
    return {
      isValid: true,
      fileId,
      directDownloadUrl: `https://drive.google.com/uc?export=download&id=${fileId}`,
      webPreviewUrl: `https://drive.google.com/file/d/${fileId}/view?usp=sharing`,
    };
  }

  // 2. Match id={FILE_ID} parameter
  const idParamMatch = url.match(/[?&]id=([a-zA-Z0-9_-]+)/);
  if (idParamMatch && idParamMatch[1]) {
    const fileId = idParamMatch[1];
    return {
      isValid: true,
      fileId,
      directDownloadUrl: `https://drive.google.com/uc?export=download&id=${fileId}`,
      webPreviewUrl: `https://drive.google.com/file/d/${fileId}/view?usp=sharing`,
    };
  }

  // 3. Match /folders/{FOLDER_ID}
  const folderMatch = url.match(/\/drive\/folders\/([a-zA-Z0-9_-]+)/);
  if (folderMatch && folderMatch[1]) {
    const folderId = folderMatch[1];
    return {
      isValid: true,
      fileId: folderId,
      directDownloadUrl: url,
      webPreviewUrl: `https://drive.google.com/drive/folders/${folderId}?usp=sharing`,
    };
  }

  // Fallback: If it's a general URL (e.g. direct APK link or custom hosting)
  return {
    isValid: url.startsWith('http://') || url.startsWith('https://'),
    fileId: null,
    directDownloadUrl: url,
    webPreviewUrl: url,
  };
}

/**
 * Compares two semantic version strings (e.g. "1.0.3" vs "1.0.2").
 * Returns:
 *   1  if v1 > v2
 *  -1  if v1 < v2
 *   0  if v1 === v2
 */
export function compareVersions(v1: string, v2: string): number {
  const p1 = (v1 || '0').split('.').map((n) => parseInt(n, 10) || 0);
  const p2 = (v2 || '0').split('.').map((n) => parseInt(n, 10) || 0);
  const len = Math.max(p1.length, p2.length);

  for (let i = 0; i < len; i++) {
    const num1 = p1[i] ?? 0;
    const num2 = p2[i] ?? 0;
    if (num1 > num2) return 1;
    if (num1 < num2) return -1;
  }
  return 0;
}

/**
 * Checks for latest mobile app update from Cloud Firestore and Google Drive metadata.
 */
export async function checkForAppUpdate(orgId?: string): Promise<UpdateCheckResult> {
  const cleanOrg = (orgId || DEFAULT_ORG_ID).trim().toUpperCase();

  if (!isFirebaseConfigured || !db) {
    return {
      isUpdateAvailable: false,
      currentVersion: CURRENT_APP_VERSION,
      currentVersionCode: CURRENT_VERSION_CODE,
      updateInfo: null,
      error: 'Cloud database is not configured.',
    };
  }

  const processUpdateData = (data: Record<string, any>): UpdateCheckResult => {
    const remoteVersion = String(data.version || '').trim();
    const remoteVersionCode = Number(data.versionCode || 0);
    const rawApkUrl = String(data.apkUrl || '').trim();

    if (!remoteVersion && !remoteVersionCode && !rawApkUrl) {
      return {
        isUpdateAvailable: false,
        currentVersion: CURRENT_APP_VERSION,
        currentVersionCode: CURRENT_VERSION_CODE,
        updateInfo: null,
      };
    }

    const driveInfo = parseGoogleDriveLink(rawApkUrl);

    // Strict Version Policy: ONLY the latest version works and connects to the database!
    const isCodeHigher = remoteVersionCode > CURRENT_VERSION_CODE;
    const isSemverHigher = compareVersions(remoteVersion, CURRENT_APP_VERSION) > 0;
    const isMinHigher = data.minVersion ? compareVersions(String(data.minVersion), CURRENT_APP_VERSION) > 0 : false;
    const isUpdateAvailable = isCodeHigher || isSemverHigher || isMinHigher;

    const updateInfo: AppUpdateInfo = {
      version: remoteVersion || CURRENT_APP_VERSION,
      versionCode: remoteVersionCode || CURRENT_VERSION_CODE,
      minVersion: data.minVersion ? String(data.minVersion) : remoteVersion || CURRENT_APP_VERSION,
      releaseDate: data.releaseDate ? String(data.releaseDate) : undefined,
      releaseNotes: data.releaseNotes || 'Mandatory version update — older versions cannot connect to the database.',
      apkUrl: rawApkUrl,
      directDownloadUrl: driveInfo.directDownloadUrl || rawApkUrl,
      webPreviewUrl: driveInfo.webPreviewUrl || rawApkUrl,
      folderUrl: data.folderUrl ? String(data.folderUrl) : undefined,
      // Always enforce mandatory update when installed app is behind latest version
      forceUpdate: isUpdateAvailable ? true : Boolean(data.forceUpdate),
      fileSize: data.fileSize ? String(data.fileSize) : undefined,
      updatedAt: data.updatedAt ? String(data.updatedAt) : undefined,
      updatedBy: data.updatedBy ? String(data.updatedBy) : undefined,
    };

    setVersionGateState(isUpdateAvailable, isUpdateAvailable ? updateInfo : null);

    return {
      isUpdateAvailable,
      currentVersion: CURRENT_APP_VERSION,
      currentVersionCode: CURRENT_VERSION_CODE,
      updateInfo,
    };
  };

  try {
    // 1. Check organizations/{cleanOrg} document directly (always readable by public/unauthenticated clients)
    try {
      const orgSnap = await getDoc(doc(db, 'organizations', cleanOrg));
      if (orgSnap.exists()) {
        const orgData = orgSnap.data();
        if (orgData.appUpdate && typeof orgData.appUpdate === 'object') {
          return processUpdateData(orgData.appUpdate);
        }
      }
    } catch {
      // Continue to next source
    }

    // 2. Check mobile_app_users/_app_update document (guaranteed readable under organization partition)
    try {
      const mobileAppDocSnap = await getDoc(doc(db, 'organizations', cleanOrg, 'mobile_app_users', '_app_update'));
      if (mobileAppDocSnap.exists()) {
        return processUpdateData(mobileAppDocSnap.data());
      }
    } catch {
      // Continue to next source
    }

    // 3. Check users/_app_update document
    try {
      const userDocSnap = await getDoc(doc(db, 'organizations', cleanOrg, 'users', '_app_update'));
      if (userDocSnap.exists()) {
        return processUpdateData(userDocSnap.data());
      }
    } catch {
      // Continue to next source
    }

    // 4. Check organization-specific settings/app_update document
    try {
      const docSnap = await getDoc(doc(db, 'organizations', cleanOrg, 'settings', 'app_update'));
      if (docSnap.exists()) {
        return processUpdateData(docSnap.data());
      }
    } catch {
      // Subcollection might be restricted by rules
    }

    // 5. Fallback to global app_settings/mobile_update if org-specific doesn't exist
    try {
      const globalSnap = await getDoc(doc(db, 'app_settings', 'mobile_update'));
      if (globalSnap.exists()) {
        return processUpdateData(globalSnap.data());
      }
    } catch {
      // Ignored
    }

    return {
      isUpdateAvailable: false,
      currentVersion: CURRENT_APP_VERSION,
      currentVersionCode: CURRENT_VERSION_CODE,
      updateInfo: null,
    };
  } catch (err: any) {
    console.warn('[updateService] checkForAppUpdate error:', err);
    return {
      isUpdateAvailable: false,
      currentVersion: CURRENT_APP_VERSION,
      currentVersionCode: CURRENT_VERSION_CODE,
      updateInfo: null,
      error: err?.message || 'Unable to check for updates.',
    };
  }
}

/**
 * Publishes an app update metadata document to Cloud Firestore (Managers/Admins).
 */
export async function publishAppUpdate(
  updateData: Omit<AppUpdateInfo, 'updatedAt'>,
  orgId?: string
): Promise<{ success: boolean; error?: string }> {
  const cleanOrg = (orgId || DEFAULT_ORG_ID).trim().toUpperCase();

  if (!isFirebaseConfigured || !db) {
    return { success: false, error: 'Cloud database is not connected.' };
  }

  try {
    const driveInfo = parseGoogleDriveLink(updateData.apkUrl);
    const payload = {
      ...updateData,
      minVersion: updateData.version,
      forceUpdate: true,
      strictLatestOnly: true,
      directDownloadUrl: driveInfo.directDownloadUrl || updateData.apkUrl,
      webPreviewUrl: driveInfo.webPreviewUrl || updateData.apkUrl,
      updatedAt: new Date().toISOString(),
    };

    // 1. Save in organization mobile_app_users subcollection (openly writeable under partition)
    let wroteAny = false;
    try {
      await setDoc(doc(db, 'organizations', cleanOrg, 'mobile_app_users', '_app_update'), payload, {
        merge: true,
      });
      wroteAny = true;
    } catch {
      // Ignored
    }

    // 2. Save in organization users subcollection
    try {
      await setDoc(doc(db, 'organizations', cleanOrg, 'users', '_app_update'), payload, {
        merge: true,
      });
      wroteAny = true;
    } catch {
      // Ignored
    }

    // 3. Mirror directly to organizations/{cleanOrg} document under appUpdate (publicly accessible)
    await setDoc(
      doc(db, 'organizations', cleanOrg),
      { appUpdate: payload, updatedAt: new Date().toISOString() },
      { merge: true }
    ).then(() => {
      wroteAny = true;
    }).catch(() => {});

    // 4. Save in organization settings subcollection
    await setDoc(doc(db, 'organizations', cleanOrg, 'settings', 'app_update'), payload, {
      merge: true,
    }).then(() => {
      wroteAny = true;
    }).catch(() => {});

    // 5. Also mirror to global app_settings for multi-tenant access
    await setDoc(doc(db, 'app_settings', 'mobile_update'), payload, { merge: true }).catch(() => {});

    if (!wroteAny) {
      return { success: false, error: 'Could not write update metadata to Cloud Firestore. Please check permissions.' };
    }

    return { success: true };
  } catch (err: any) {
    console.error('[updateService] publishAppUpdate error:', err);
    return { success: false, error: err?.message || 'Failed to publish update.' };
  }
}

/**
 * Opens the Google Drive link or download link in browser / Drive app.
 */
export async function openGoogleDriveUpdate(url: string, preferDirect = true): Promise<boolean> {
  const cleanUrl = String(url || '').trim();
  if (!cleanUrl) return false;
  if (!isTrustedUpdateUrl(cleanUrl)) {
    console.warn('[updateService] Blocked untrusted update URL.');
    return false;
  }

  const driveInfo = parseGoogleDriveLink(cleanUrl);
  const targetUrl = preferDirect && driveInfo.directDownloadUrl ? driveInfo.directDownloadUrl : driveInfo.webPreviewUrl || cleanUrl;

  try {
    const supported = await Linking.canOpenURL(targetUrl);
    if (supported) {
      await Linking.openURL(targetUrl);
      return true;
    } else {
      // Fallback to web preview
      await Linking.openURL(driveInfo.webPreviewUrl || cleanUrl);
      return true;
    }
  } catch (err) {
    console.warn('[updateService] openGoogleDriveUpdate failed:', err);
    // Final fallback attempt
    try {
      await Linking.openURL(cleanUrl);
      return true;
    } catch {
      return false;
    }
  }
}

/**
 * Resolves the Google Drive "AttendanceApp_Releases" folder URL from Firestore or default.
 */
export async function getReleasesFolderUrl(orgId?: string): Promise<string> {
  const cleanOrg = (orgId || DEFAULT_ORG_ID).trim().toUpperCase();
  if (isFirebaseConfigured && db) {
    try {
      const snap = await getDoc(doc(db, 'organizations', cleanOrg, 'mobile_app_users', '_app_update'));
      if (snap.exists() && snap.data()?.folderUrl) {
        return String(snap.data().folderUrl).trim();
      }
      const orgSnap = await getDoc(doc(db, 'organizations', cleanOrg));
      if (orgSnap.exists() && orgSnap.data()?.appUpdate?.folderUrl) {
        return String(orgSnap.data().appUpdate.folderUrl).trim();
      }
    } catch {
      // Fallback
    }
  }
  return DEFAULT_RELEASES_FOLDER_SEARCH_URL;
}

/**
 * Opens the Google Drive "AttendanceApp_Releases" folder directly in Drive App / Browser.
 */
export async function openReleasesFolder(customFolderUrl?: string): Promise<boolean> {
  const targetUrl = (customFolderUrl || '').trim() || DEFAULT_RELEASES_FOLDER_SEARCH_URL;
  try {
    const supported = await Linking.canOpenURL(targetUrl);
    if (supported) {
      await Linking.openURL(targetUrl);
      return true;
    }
    await Linking.openURL(DEFAULT_RELEASES_FOLDER_SEARCH_URL);
    return true;
  } catch (err) {
    console.warn('[updateService] openReleasesFolder error:', err);
    return false;
  }
}

/**
 * Downloads the APK directly to device storage with real-time progress and
 * immediately launches the Android package installer prompt.
 * Falls back to browser download if non-Android or if intent execution fails.
 */
export async function downloadAndInstallApk(
  apkUrl: string,
  onProgress?: DownloadProgressCallback
): Promise<DownloadAndInstallResult> {
  const cleanUrl = String(apkUrl || '').trim();
  if (!cleanUrl) {
    return {
      success: false,
      error: 'Download URL is empty.',
      actionTaken: 'failed',
    };
  }

  if (!isTrustedUpdateUrl(cleanUrl)) {
    return {
      success: false,
      error: 'Blocked: the update link is not from a trusted host. Contact your administrator.',
      actionTaken: 'failed',
    };
  }

  const driveInfo = parseGoogleDriveLink(cleanUrl);
  const downloadUrl = driveInfo.directDownloadUrl || cleanUrl;

  // On Web or iOS: Directly trigger browser download
  if (Platform.OS !== 'android') {
    const opened = await openGoogleDriveUpdate(downloadUrl, true);
    return {
      success: opened,
      error: opened ? undefined : 'Failed to open download URL.',
      actionTaken: opened ? 'opened_browser' : 'failed',
    };
  }

  try {
    // 1. Choose local directory
    const targetDir = FileSystem.cacheDirectory || FileSystem.documentDirectory;
    if (!targetDir) {
      await openGoogleDriveUpdate(downloadUrl, true);
      return { success: true, actionTaken: 'opened_browser' };
    }

    const localApkPath = `${targetDir}update_${Date.now()}.apk`;

    // 2. Download resumable with real-time progress
    const downloadResumable = FileSystem.createDownloadResumable(
      downloadUrl,
      localApkPath,
      {},
      (downloadProgress) => {
        if (onProgress && downloadProgress.totalBytesExpectedToWrite > 0) {
          const ratio = Math.min(
            1,
            Math.max(0, downloadProgress.totalBytesWritten / downloadProgress.totalBytesExpectedToWrite)
          );
          onProgress(
            ratio,
            downloadProgress.totalBytesWritten,
            downloadProgress.totalBytesExpectedToWrite
          );
        }
      }
    );

    const downloadResult = await downloadResumable.downloadAsync();

    if (!downloadResult || !downloadResult.uri) {
      throw new Error('APK download could not be completed.');
    }

    // 3. Obtain Android FileProvider content:// URI
    const contentUri = await FileSystem.getContentUriAsync(downloadResult.uri);

    // 4. Launch package installer intent
    await IntentLauncher.startActivityAsync('android.intent.action.VIEW', {
      data: contentUri,
      flags: 1, // FLAG_GRANT_READ_URI_PERMISSION
      type: 'application/vnd.android.package-archive',
    });

    return {
      success: true,
      uri: downloadResult.uri,
      actionTaken: 'intent_launched',
    };
  } catch (err: any) {
    console.warn('[updateService] In-app download/install failed, falling back to browser:', err);
    try {
      const fallbackSuccess = await openGoogleDriveUpdate(downloadUrl, true);
      return {
        success: fallbackSuccess,
        error: fallbackSuccess ? undefined : err?.message,
        actionTaken: fallbackSuccess ? 'opened_browser' : 'failed',
      };
    } catch {
      return {
        success: false,
        error: err?.message || 'Could not launch package installer.',
        actionTaken: 'failed',
      };
    }
  }
}

/**
 * One-Click Update:
 * Directly checks for and downloads the latest release from Google Drive AttendanceApp_Releases.
 * If an update is ready, automatically downloads and launches the APK installer.
 * If already up to date, opens the AttendanceApp_Releases folder in Google Drive.
 */
export async function oneClickUpdate(
  orgId?: string,
  onProgress?: DownloadProgressCallback
): Promise<{
  success: boolean;
  action: 'direct_download' | 'opened_folder' | 'intent_launched';
  message: string;
  version?: string;
  url?: string;
}> {
  const check = await checkForAppUpdate(orgId);

  // If a newer version is available in Firestore
  if (check.isUpdateAvailable && check.updateInfo) {
    const targetUrl =
      check.updateInfo.directDownloadUrl ||
      check.updateInfo.apkUrl ||
      check.updateInfo.folderUrl;

    if (targetUrl) {
      const installResult = await downloadAndInstallApk(targetUrl, onProgress);
      return {
        success: installResult.success,
        action: installResult.actionTaken === 'intent_launched' ? 'intent_launched' : 'direct_download',
        message:
          installResult.actionTaken === 'intent_launched'
            ? `Update v${check.updateInfo.version} downloaded! Opening installer...`
            : `Downloading update v${check.updateInfo.version}...`,
        version: check.updateInfo.version,
        url: targetUrl,
      };
    }
  }

  // If already up-to-date or no direct download, open the AttendanceApp_Releases folder
  const folderUrl = check.updateInfo?.folderUrl || (await getReleasesFolderUrl(orgId));
  await openReleasesFolder(folderUrl);

  return {
    success: true,
    action: 'opened_folder',
    message: check.isUpdateAvailable
      ? 'Opened AttendanceApp_Releases folder in Google Drive.'
      : 'You are on the latest version. Opened AttendanceApp_Releases folder.',
    version: check.currentVersion,
    url: folderUrl,
  };
}

/**
 * Live real-time listener enforcing "Latest Version Only" policy.
 * Immediately fires whenever an administrator publishes a newer version in Cloud Firestore.
 */
export function subscribeToVersionGate(
  orgId: string | undefined,
  onGateChange: (result: UpdateCheckResult) => void
): () => void {
  const cleanOrg = (orgId || DEFAULT_ORG_ID).trim().toUpperCase();
  if (!isFirebaseConfigured || !db) {
    onGateChange({
      isUpdateAvailable: false,
      currentVersion: CURRENT_APP_VERSION,
      currentVersionCode: CURRENT_VERSION_CODE,
      updateInfo: null,
    });
    return () => {};
  }

  let cancelled = false;
  const triggerCheck = async () => {
    const res = await checkForAppUpdate(cleanOrg);
    if (!cancelled) {
      onGateChange(res);
    }
  };

  triggerCheck();

  const mobUpdRef = doc(db, 'organizations', cleanOrg, 'mobile_app_users', '_app_update');
  const orgRef = doc(db, 'organizations', cleanOrg);

  const unsubMob = onSnapshot(
    mobUpdRef,
    () => {
      triggerCheck();
    },
    () => {}
  );
  const unsubOrg = onSnapshot(
    orgRef,
    () => {
      triggerCheck();
    },
    () => {}
  );

  return () => {
    cancelled = true;
    unsubMob();
    unsubOrg();
  };
}
