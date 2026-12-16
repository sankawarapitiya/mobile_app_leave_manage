import { UserProfile, UserRole } from '../types';

/** Returns true when a profile holds an exact admin or manager role/designation (excluding "Administrative Officer"). */
export function isAdminDesignationOrRole(value?: string | null): boolean {
  const s = String(value || '').trim().toLowerCase();
  if (!s) return false;
  return (
    s === 'admin' ||
    s === 'super_admin' ||
    s === 'administrator' ||
    s === 'system admin' ||
    s === 'system administrator' ||
    /\b(admin|administrator|super[\s_-]?admin)\b/i.test(s)
  );
}

/** Returns true when a profile holds a manager or admin designation. */
export function isManagerOrAdminUser(
  user?: Pick<UserProfile, 'role' | 'designation'> | null
): boolean {
  if (!user) return false;
  const role = String(user.role || '').trim().toLowerCase();
  const designation = String(user.designation || '').trim().toLowerCase();
  return (
    role === 'manager' ||
    isAdminDesignationOrRole(role) ||
    isAdminDesignationOrRole(designation) ||
    /\bmanager\b/i.test(designation)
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

/** Parses single or multiple comma-separated/array approver IDs into normalized unique IDs. */
export function parseApproverIds(raw?: string | number | (string | number)[] | null): string[] {
  if (!raw) return [];
  const arr = Array.isArray(raw) ? raw : String(raw).split(',');
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of arr) {
    const clean = String(item ?? '').replace(/^emp_/, '').trim();
    if (clean && !seen.has(clean)) {
      seen.add(clean);
      out.push(clean);
    }
  }
  return out;
}

/** Parses single or multiple comma-separated/array approver names into clean trimmed strings. */
export function parseApproverNames(raw?: string | string[] | null): string[] {
  if (!raw) return [];
  const arr = Array.isArray(raw) ? raw : String(raw).split(',');
  return arr.map((s) => String(s ?? '').trim()).filter(Boolean);
}
