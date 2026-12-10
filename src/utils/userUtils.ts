import { UserProfile, UserRole } from '../types';

/** Returns true when a profile holds a supervisor, manager, or admin designation. */
export function isManagerOrAdminUser(
  user?: Pick<UserProfile, 'role' | 'designation'> | null
): boolean {
  if (!user) return false;
  const role = String(user.role || '').trim().toLowerCase();
  const designation = String(user.designation || '').trim().toLowerCase();
  return (
    role === 'manager' ||
    role === 'admin' ||
    role === 'super_admin' ||
    designation.includes('admin') ||
    designation.includes('manager')
  );
}

/** Resolves the effective runtime role locked cleanly to user permissions. */
export function resolveEffectiveRole(user?: UserProfile | null): UserRole {
  if (!user) return 'employee';
  return isManagerOrAdminUser(user) ? 'manager' : user.role;
}

/** Extracts the employee's canonical numeric/string biometric attendance ID. */
export function getUserBiometricId(
  user?: Pick<UserProfile, 'fingerprintId' | 'fingerprint_id' | 'rawUserId'> | null
): string {
  if (!user) return '';
  return user.fingerprintId || user.fingerprint_id || user.rawUserId || '';
}
