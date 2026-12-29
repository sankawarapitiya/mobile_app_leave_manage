import { Alert, Linking, Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Location from 'expo-location';
import * as TaskManager from 'expo-task-manager';
import { doc, getDoc, onSnapshot, setDoc } from 'firebase/firestore';
import { db, isFirebaseConfigured } from './firebase/config';
import { LocationPermissionStatus, UserLocationSnapshot, UserProfile } from '../types';

export const LOCATION_TRACKING_TASK = 'ATTENDANCE_BACKGROUND_LOCATION_TASK';
const TRACKING_CTX_STORAGE_KEY = '@mobile_location_tracking_ctx_v1';

const MIN_STATUS_WRITE_INTERVAL_MS = 25_000;
const MIN_STATUS_MOVE_METERS = 20;
const MIN_HISTORY_INTERVAL_MS = 5 * 60_000; // 5-minute heartbeat
const MIN_HISTORY_MOVE_METERS = 25;         // 25m movement threshold
const MAX_DAILY_ROUTE_POINTS = 500;

export interface TrackingSessionContext {
  orgId: string;
  docId: string;
  fingerprintId: string;
  fullName: string;
  department: string;
  enabled: boolean;
}

export interface LiveTrackingRuntimeState {
  adminEnabled: boolean;
  isTrackingActive: boolean;
  permissionStatus: LocationPermissionStatus;
  lastLocation: UserLocationSnapshot | null;
  lastSyncAt: string | null;
}

let foregroundSubscription: Location.LocationSubscription | null = null;
let lastStatusFix: { lat: number; lng: number; tsMs: number } | null = null;
let lastHistoryFix: { date: string; lat: number; lng: number; tsMs: number } | null = null;
let backgroundDisclosurePromptedThisSession = false;
let syncInFlightPromise: Promise<void> | null = null;
let runtimeListeners: Set<(state: LiveTrackingRuntimeState) => void> = new Set();

let currentRuntimeState: LiveTrackingRuntimeState = {
  adminEnabled: false,
  isTrackingActive: false,
  permissionStatus: 'unknown',
  lastLocation: null,
  lastSyncAt: null,
};

function emitRuntimeState(patch: Partial<LiveTrackingRuntimeState>) {
  currentRuntimeState = { ...currentRuntimeState, ...patch };
  runtimeListeners.forEach((cb) => {
    try {
      cb(currentRuntimeState);
    } catch {
      // Ignore listener errors
    }
  });
}

export function getLocationTrackingRuntimeState(): LiveTrackingRuntimeState {
  return currentRuntimeState;
}

export function subscribeLocationTrackingState(
  listener: (state: LiveTrackingRuntimeState) => void
): () => void {
  runtimeListeners.add(listener);
  listener(currentRuntimeState);
  return () => {
    runtimeListeners.delete(listener);
  };
}

function toLocalYmd(d = new Date()): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function haversineMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6_371_000;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function roundCoord(n: number): number {
  return Math.round(n * 1_000_000) / 1_000_000;
}

async function readStoredContext(): Promise<TrackingSessionContext | null> {
  try {
    const raw = await AsyncStorage.getItem(TRACKING_CTX_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && parsed.orgId && parsed.docId) return parsed as TrackingSessionContext;
  } catch {
    // Ignore storage read error
  }
  return null;
}

async function writeStoredContext(ctx: TrackingSessionContext | null): Promise<void> {
  try {
    if (!ctx) {
      await AsyncStorage.removeItem(TRACKING_CTX_STORAGE_KEY);
    } else {
      await AsyncStorage.setItem(TRACKING_CTX_STORAGE_KEY, JSON.stringify(ctx));
    }
  } catch {
    // Ignore storage write error
  }
}

async function writePermissionStatusOnly(
  ctx: TrackingSessionContext,
  permissionStatus: LocationPermissionStatus
): Promise<void> {
  emitRuntimeState({ permissionStatus });
  if (!isFirebaseConfigured || !db || !ctx.orgId || !ctx.docId) return;
  try {
    // IMPORTANT: Never include `locationTrackingEnabled` in client updates (protected by Firestore rules).
    await setDoc(
      doc(db, 'organizations', ctx.orgId, 'mobile_app_users', ctx.docId),
      {
        locationPermissionStatus: permissionStatus,
        updatedAt: new Date().toISOString(),
      },
      { merge: true }
    );
  } catch (err) {
    console.warn('[LocationTracking] Permission status write notice:', err);
  }
}

export async function recordLocationFix(
  loc: Location.LocationObject,
  source: 'foreground' | 'background' | 'web',
  explicitCtx?: TrackingSessionContext | null,
  permissionStatusOverride?: LocationPermissionStatus
): Promise<void> {
  if (!isFirebaseConfigured || !db || !loc?.coords) return;
  const ctx = explicitCtx || (await readStoredContext());
  if (!ctx || !ctx.enabled || !ctx.orgId || !ctx.docId) return;

  const lat = roundCoord(loc.coords.latitude);
  const lng = roundCoord(loc.coords.longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;

  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();

  const shouldWriteStatus =
    !lastStatusFix ||
    nowMs - lastStatusFix.tsMs >= MIN_STATUS_WRITE_INTERVAL_MS ||
    haversineMeters(lastStatusFix.lat, lastStatusFix.lng, lat, lng) >= MIN_STATUS_MOVE_METERS;

  const snapshot: UserLocationSnapshot = {
    lat,
    lng,
    accuracy: loc.coords.accuracy !== null && loc.coords.accuracy !== undefined ? Math.round(loc.coords.accuracy) : null,
    speed: loc.coords.speed !== null && loc.coords.speed !== undefined && loc.coords.speed >= 0
      ? Math.round(loc.coords.speed * 10) / 10
      : null,
    heading: loc.coords.heading !== null && loc.coords.heading !== undefined && loc.coords.heading >= 0
      ? Math.round(loc.coords.heading)
      : null,
    altitude: loc.coords.altitude !== null && loc.coords.altitude !== undefined
      ? Math.round(loc.coords.altitude)
      : null,
    source,
    updatedAt: nowIso,
  };

  emitRuntimeState({
    lastLocation: snapshot,
    lastSyncAt: nowIso,
    ...(permissionStatusOverride ? { permissionStatus: permissionStatusOverride } : {}),
  });

  if (shouldWriteStatus) {
    lastStatusFix = { lat, lng, tsMs: nowMs };
    try {
      const mobUpdate: Record<string, any> = {
        lastLocation: snapshot,
        locationUpdatedAt: nowIso,
      };
      if (permissionStatusOverride) {
        mobUpdate.locationPermissionStatus = permissionStatusOverride;
      }
      await setDoc(doc(db, 'organizations', ctx.orgId, 'mobile_app_users', ctx.docId), mobUpdate, {
        merge: true,
      });
    } catch (err) {
      console.warn('[LocationTracking] Failed to update lastLocation:', err);
    }
  }

  // Append to daily history document `{docId}_{YYYY-MM-DD}` when moved >=25m or >=5m elapsed
  const todayStr = toLocalYmd(new Date(nowMs));
  const shouldAppendHistory =
    !lastHistoryFix ||
    lastHistoryFix.date !== todayStr ||
    nowMs - lastHistoryFix.tsMs >= MIN_HISTORY_INTERVAL_MS ||
    haversineMeters(lastHistoryFix.lat, lastHistoryFix.lng, lat, lng) >= MIN_HISTORY_MOVE_METERS;

  if (shouldAppendHistory) {
    lastHistoryFix = { date: todayStr, lat, lng, tsMs: nowMs };
    try {
      const logId = `${ctx.docId}_${todayStr}`;
      const logRef = doc(db, 'organizations', ctx.orgId, 'mobile_location_logs', logId);
      const existingSnap = await getDoc(logRef);
      const existingPoints: any[] = existingSnap.exists() && Array.isArray(existingSnap.data()?.points)
        ? existingSnap.data().points
        : [];

      // Double-check against last persisted point (in case background task woke cold)
      const prev = existingPoints.length > 0 ? existingPoints[existingPoints.length - 1] : null;
      if (prev && typeof prev.lat === 'number' && typeof prev.lng === 'number' && prev.ts) {
        const prevMs = new Date(prev.ts).getTime();
        const dist = haversineMeters(prev.lat, prev.lng, lat, lng);
        if (Number.isFinite(prevMs) && nowMs - prevMs < MIN_HISTORY_INTERVAL_MS && dist < MIN_HISTORY_MOVE_METERS) {
          return;
        }
      }

      const nextPoint = {
        lat,
        lng,
        acc: snapshot.accuracy,
        spd: snapshot.speed,
        hdg: snapshot.heading,
        ts: nowIso,
        src: source,
      };
      const updatedPoints = [...existingPoints, nextPoint].slice(-MAX_DAILY_ROUTE_POINTS);

      await setDoc(
        logRef,
        {
          docId: ctx.docId,
          fingerprintId: ctx.fingerprintId || ctx.docId,
          fullName: ctx.fullName || `User #${ctx.docId}`,
          department: ctx.department || 'General',
          orgId: ctx.orgId,
          date: todayStr,
          firstSeenAt: existingSnap.exists() ? existingSnap.data()?.firstSeenAt || nowIso : nowIso,
          lastSeenAt: nowIso,
          pointsCount: updatedPoints.length,
          points: updatedPoints,
          updatedAt: nowIso,
        },
        { merge: true }
      );
    } catch (err) {
      console.warn('[LocationTracking] Failed to append daily route log:', err);
    }
  }
}

// Register top-level background task on Native platforms
if (Platform.OS !== 'web') {
  try {
    if (!TaskManager.isTaskDefined(LOCATION_TRACKING_TASK)) {
      TaskManager.defineTask(LOCATION_TRACKING_TASK, async ({ data, error }) => {
        if (error) {
          console.warn('[LocationTracking] Background task error:', error.message);
          return;
        }
        const locations = (data as { locations?: Location.LocationObject[] } | undefined)?.locations;
        if (!locations || locations.length === 0) return;
        const latest = locations[locations.length - 1];
        await recordLocationFix(latest, 'background', null, 'granted_background');
      });
    }
  } catch (err) {
    console.warn('[LocationTracking] TaskManager registration notice:', err);
  }
}

async function promptBackgroundDisclosureAndRequest(): Promise<Location.PermissionStatus> {
  const existingBg = await Location.getBackgroundPermissionsAsync();
  if (existingBg.status === 'granted') return existingBg.status;

  if (backgroundDisclosurePromptedThisSession) {
    return existingBg.status;
  }
  backgroundDisclosurePromptedThisSession = true;

  const userProceeded = await new Promise<boolean>((resolve) => {
    Alert.alert(
      'Work Location Tracking Enabled',
      'Your organization administrator has enabled work location tracking for your mobile account.\n\nOn the next screen, please select "Allow all the time" so location updates continue reliably during work hours when the app is in the background.',
      [
        { text: 'Not Now', style: 'cancel', onPress: () => resolve(false) },
        { text: 'Continue', onPress: () => resolve(true) },
      ],
      { cancelable: false }
    );
  });

  if (!userProceeded) return existingBg.status;
  const reqBg = await Location.requestBackgroundPermissionsAsync();
  return reqBg.status;
}

export async function requestBackgroundAccessManually(): Promise<void> {
  if (Platform.OS === 'web') return;
  const ctx = await readStoredContext();
  if (!ctx || !ctx.enabled) return;

  const fg = await Location.requestForegroundPermissionsAsync();
  if (fg.status !== 'granted') {
    await Linking.openSettings().catch(() => {});
    return;
  }
  const bg = await Location.requestBackgroundPermissionsAsync();
  if (bg.status !== 'granted') {
    await Linking.openSettings().catch(() => {});
    return;
  }
  await syncLocationTrackingWithAdminFlag(ctx);
}

export async function stopAllLocationTracking(): Promise<void> {
  if (foregroundSubscription) {
    try {
      foregroundSubscription.remove();
    } catch {
      // Ignore
    }
    foregroundSubscription = null;
  }

  if (Platform.OS !== 'web') {
    try {
      const started = await Location.hasStartedLocationUpdatesAsync(LOCATION_TRACKING_TASK);
      if (started) {
        await Location.stopLocationUpdatesAsync(LOCATION_TRACKING_TASK);
      }
    } catch {
      // Ignore if task was not running
    }
  }

  await writeStoredContext(null);
  lastStatusFix = null;
  emitRuntimeState({
    adminEnabled: false,
    isTrackingActive: false,
  });
}

export async function syncLocationTrackingWithAdminFlag(ctx: TrackingSessionContext): Promise<void> {
  if (syncInFlightPromise) {
    await syncInFlightPromise.catch(() => {});
  }

  syncInFlightPromise = (async () => {
    if (!ctx.enabled) {
      await stopAllLocationTracking();
      return;
    }

    await writeStoredContext(ctx);
    emitRuntimeState({ adminEnabled: true });

    // Web Browser fallback
    if (Platform.OS === 'web') {
      try {
        const perm = await Location.requestForegroundPermissionsAsync();
        if (perm.status !== 'granted') {
          await writePermissionStatusOnly(ctx, 'denied');
          emitRuntimeState({ isTrackingActive: false });
          return;
        }
        if (!foregroundSubscription) {
          foregroundSubscription = await Location.watchPositionAsync(
            { accuracy: Location.Accuracy.Balanced, timeInterval: 45_000, distanceInterval: 25 },
            (loc) => {
              recordLocationFix(loc, 'web', ctx, 'granted_foreground').catch(() => {});
            }
          );
        }
        const initial = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }).catch(
          () => null
        );
        if (initial) {
          await recordLocationFix(initial, 'web', ctx, 'granted_foreground');
        } else {
          await writePermissionStatusOnly(ctx, 'granted_foreground');
        }
        emitRuntimeState({ isTrackingActive: true });
      } catch {
        await writePermissionStatusOnly(ctx, 'denied');
        emitRuntimeState({ isTrackingActive: false });
      }
      return;
    }

    // Native (Android / iOS)
    const servicesOn = await Location.hasServicesEnabledAsync().catch(() => true);
    if (!servicesOn) {
      await writePermissionStatusOnly(ctx, 'services_disabled');
      emitRuntimeState({ isTrackingActive: false });
      return;
    }

    let fgPerm = await Location.getForegroundPermissionsAsync();
    if (fgPerm.status !== 'granted') {
      fgPerm = await Location.requestForegroundPermissionsAsync();
    }
    if (fgPerm.status !== 'granted') {
      await writePermissionStatusOnly(ctx, 'denied');
      emitRuntimeState({ isTrackingActive: false });
      return;
    }

    // Request background permission (Android 11+ step-by-step disclosure)
    let bgStatus: Location.PermissionStatus = 'undetermined' as Location.PermissionStatus;
    try {
      bgStatus = await promptBackgroundDisclosureAndRequest();
    } catch (bgErr) {
      console.warn('[LocationTracking] Background permission notice (Expo Go or restricted):', bgErr);
    }

    const effectivePermStatus: LocationPermissionStatus =
      bgStatus === 'granted' ? 'granted_background' : 'granted_foreground';

    // 1. Start foreground watcher while app is open
    if (!foregroundSubscription) {
      try {
        foregroundSubscription = await Location.watchPositionAsync(
          {
            accuracy: Location.Accuracy.Balanced,
            timeInterval: 45_000,
            distanceInterval: 25,
          },
          (loc) => {
            recordLocationFix(loc, 'foreground', ctx, effectivePermStatus).catch(() => {});
          }
        );
      } catch (watchErr) {
        console.warn('[LocationTracking] Foreground watch notice:', watchErr);
      }
    }

    // 2. Capture immediate GPS fix so Admin table updates within seconds
    const immediateFix = await Location.getCurrentPositionAsync({
      accuracy: Location.Accuracy.Balanced,
    }).catch(() => null);
    if (immediateFix) {
      await recordLocationFix(immediateFix, 'foreground', ctx, effectivePermStatus);
    } else {
      await writePermissionStatusOnly(ctx, effectivePermStatus);
    }

    // 3. Start background TaskManager updates with Android 14+ foreground service notification
    if (bgStatus === 'granted') {
      try {
        const alreadyStarted = await Location.hasStartedLocationUpdatesAsync(LOCATION_TRACKING_TASK);
        if (!alreadyStarted) {
          await Location.startLocationUpdatesAsync(LOCATION_TRACKING_TASK, {
            accuracy: Location.Accuracy.Balanced,
            timeInterval: 60_000,
            distanceInterval: 30,
            deferredUpdatesInterval: 60_000,
            deferredUpdatesDistance: 30,
            pausesUpdatesAutomatically: false,
            showsBackgroundLocationIndicator: true,
            foregroundService: {
              notificationTitle: 'Attendance & Leave — Location Active',
              notificationBody: 'Work location tracking is enabled by your organization.',
              notificationColor: '#0F766E',
              killServiceOnDestroy: false,
            },
          });
        }
      } catch (startErr) {
        console.warn('[LocationTracking] Background service start notice:', startErr);
      }
    } else {
      // Ensure background service is stopped if background permission was revoked
      try {
        const started = await Location.hasStartedLocationUpdatesAsync(LOCATION_TRACKING_TASK);
        if (started) await Location.stopLocationUpdatesAsync(LOCATION_TRACKING_TASK);
      } catch {
        // Ignore
      }
    }

    emitRuntimeState({
      adminEnabled: true,
      isTrackingActive: true,
      permissionStatus: effectivePermStatus,
    });
  })();

  await syncInFlightPromise;
}

/**
 * Resolves the authoritative `organizations/{orgId}/mobile_app_users/{docId}` ID for a logged-in user
 * and subscribes in real time so admin toggles in the Web Console start/stop tracking immediately.
 */
export function subscribeToUserLocationDirective(
  orgId: string,
  user: UserProfile,
  onDocUpdate?: (data: {
    locationTrackingEnabled: boolean;
    isMobileEnabled: boolean;
    lastLocation: UserLocationSnapshot | null;
    locationPermissionStatus: LocationPermissionStatus;
  }) => void
): () => void {
  if (!isFirebaseConfigured || !db || !orgId || !user) {
    return () => {};
  }

  let cancelled = false;
  let unsubSnapshot: (() => void) | null = null;

  const cleanOrg = String(orgId).trim().toUpperCase();
  const fpCandidate = String(user.rawUserId || user.fingerprintId || user.fingerprint_id || user.uid || '')
    .replace(/^emp_/, '')
    .trim();
  const uidCandidate = String(user.uid || '').trim();

  (async () => {
    let resolvedDocId = fpCandidate || uidCandidate;
    try {
      if (uidCandidate && !uidCandidate.startsWith('emp_') && uidCandidate !== fpCandidate) {
        const uidSnap = await getDoc(doc(db, 'organizations', cleanOrg, 'mobile_app_users', uidCandidate));
        if (uidSnap.exists()) {
          resolvedDocId = uidCandidate;
        }
      }
    } catch {
      // Fall back to fpCandidate
    }

    if (cancelled || !resolvedDocId) return;

    const targetRef = doc(db, 'organizations', cleanOrg, 'mobile_app_users', resolvedDocId);
    unsubSnapshot = onSnapshot(
      targetRef,
      (snap) => {
        if (cancelled) return;
        const d = snap.exists() ? snap.data() || {} : {};
        const isMobileEnabled =
          d.isMobileEnabled !== undefined
            ? Boolean(d.isMobileEnabled)
            : String(d.status || 'active').toLowerCase() !== 'disabled';
        // Default is strictly FALSE unless Admin explicitly set locationTrackingEnabled === true
        const trackingEnabled = Boolean(isMobileEnabled && d.locationTrackingEnabled === true);
        const permStatus = (d.locationPermissionStatus as LocationPermissionStatus) || 'unknown';
        const lastLoc = (d.lastLocation as UserLocationSnapshot) || null;

        if (lastLoc) {
          emitRuntimeState({
            lastLocation: lastLoc,
            lastSyncAt: lastLoc.updatedAt || d.locationUpdatedAt || null,
          });
        }

        onDocUpdate?.({
          locationTrackingEnabled: trackingEnabled,
          isMobileEnabled,
          lastLocation: lastLoc,
          locationPermissionStatus: permStatus,
        });

        syncLocationTrackingWithAdminFlag({
          orgId: cleanOrg,
          docId: resolvedDocId,
          fingerprintId: fpCandidate || resolvedDocId,
          fullName: d.fullName || user.fullName || `User #${resolvedDocId}`,
          department: d.department || user.department || 'General',
          enabled: trackingEnabled,
        }).catch((err) => {
          console.warn('[LocationTracking] Directive sync error:', err);
        });
      },
      (err) => {
        console.warn('[LocationTracking] Snapshot listener error:', err);
      }
    );
  })();

  return () => {
    cancelled = true;
    if (unsubSnapshot) {
      unsubSnapshot();
      unsubSnapshot = null;
    }
  };
}
