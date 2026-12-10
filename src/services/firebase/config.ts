import { initializeApp, getApps, getApp, FirebaseApp } from 'firebase/app';
import * as firebaseAuth from 'firebase/auth';
import type { Auth } from 'firebase/auth';
import {
  getFirestore,
  initializeFirestore,
  Firestore,
} from 'firebase/firestore';
import { getStorage, FirebaseStorage } from 'firebase/storage';
import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';

const firebaseConfig = {
  apiKey: process.env.EXPO_PUBLIC_FIREBASE_API_KEY,
  authDomain: process.env.EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN,
  projectId: process.env.EXPO_PUBLIC_FIREBASE_PROJECT_ID,
  storageBucket: process.env.EXPO_PUBLIC_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: process.env.EXPO_PUBLIC_FIREBASE_MESSAGING_SENDER_ID,
  appId: process.env.EXPO_PUBLIC_FIREBASE_APP_ID,
};

export const isFirebaseConfigured = Boolean(
  firebaseConfig.apiKey &&
  firebaseConfig.apiKey !== 'AIzaSyExampleKey1234567890' &&
  firebaseConfig.projectId &&
  firebaseConfig.projectId !== 'leave-mgmt-demo' &&
  process.env.EXPO_PUBLIC_DEMO_MODE !== 'true'
);

let app: FirebaseApp | null = null;
let auth: Auth | null = null;
let db: Firestore | null = null;
let storage: FirebaseStorage | null = null;
let firebaseInitError: string | null = null;

if (isFirebaseConfigured) {
  try {
    const isNewApp = getApps().length === 0;
    app = isNewApp ? initializeApp(firebaseConfig) : getApp();

    if (Platform.OS !== 'web') {
      const getRNPersistence = (firebaseAuth as any).getReactNativePersistence;
      if (isNewApp && typeof getRNPersistence === 'function') {
        try {
          auth = firebaseAuth.initializeAuth(app, {
            persistence: getRNPersistence(AsyncStorage),
          });
        } catch {
          auth = firebaseAuth.getAuth(app);
        }
      } else {
        auth = firebaseAuth.getAuth(app);
      }

      // Force HTTP long-polling on native Android/iOS so OkHttp doesn't stall WebChannel streams
      try {
        db = initializeFirestore(app, {
          experimentalForceLongPolling: true,
        });
      } catch {
        db = getFirestore(app);
      }
    } else {
      auth = firebaseAuth.getAuth(app);
      db = getFirestore(app);
    }

    storage = getStorage(app);
    console.log('[Firebase] Initialized successfully with project:', firebaseConfig.projectId);
  } catch (err: any) {
    firebaseInitError = err?.message || 'Firebase initialization failed';
    console.warn('[Firebase] Initialization error, falling back to mock services:', err);
    app = null;
    auth = null;
    db = null;
    storage = null;
  }
} else {
  console.log('[Firebase] Running in Mock/Demo Mode (keys not supplied or DEMO_MODE=true)');
}

export { app, auth, db, storage, firebaseInitError };
