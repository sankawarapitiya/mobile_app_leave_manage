export type ToastKind = 'success' | 'error' | 'info';

export interface ToastMessage {
  id: number;
  kind: ToastKind;
  title: string;
  message?: string;
  durationMs: number;
}

type Listener = (toast: ToastMessage) => void;

const listeners = new Set<Listener>();
let counter = 0;

export function subscribeToToasts(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function emit(kind: ToastKind, title: string, message?: string, durationMs = 3600) {
  counter += 1;
  const toast: ToastMessage = { id: counter, kind, title, message, durationMs };
  listeners.forEach((l) => l(toast));
}

/** Cross-platform (Android / iOS / Web) non-blocking message. Replaces Alert.alert, which is a no-op on web. */
export const toast = {
  success: (title: string, message?: string, durationMs?: number) =>
    emit('success', title, message, durationMs),
  error: (title: string, message?: string, durationMs = 5200) =>
    emit('error', title, message, durationMs),
  info: (title: string, message?: string, durationMs?: number) =>
    emit('info', title, message, durationMs),
};
