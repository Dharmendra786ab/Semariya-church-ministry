// Local-device-only helper to auto-fill a returning Mobile OTP user's saved Name & Place.
// Private to the user's own browser; never shared publicly or exposed in publicProfiles.

const STORAGE_KEY = 'semariya_phone_profiles_v1';

export interface PhoneProfileHint {
  fullName: string;
  mobile: string;
  address: string;
  updatedAt: string;
}

function normalizePhoneKey(raw: string): string {
  const digits = (raw || '').replace(/\D/g, '');
  if (digits.length >= 10) return digits.slice(-10);
  return digits;
}

function readAllHints(): Record<string, PhoneProfileHint> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, PhoneProfileHint>) : {};
  } catch {
    return {};
  }
}

export function savePhoneProfileHint(params: {
  mobile?: string | null;
  fullName?: string | null;
  address?: string | null;
}): void {
  if (typeof window === 'undefined') return;
  const mobile = (params.mobile || '').trim();
  const fullName = (params.fullName || '').trim();
  const address = (params.address || '').trim();
  const key = normalizePhoneKey(mobile);
  if (key.length < 10) return;
  if (!fullName || fullName.toLowerCase() === 'member') return;
  if (!address) return;
  try {
    const map = readAllHints();
    map[key] = {
      fullName: fullName.slice(0, 120),
      mobile: mobile.slice(0, 25),
      address: address.slice(0, 300),
      updatedAt: new Date().toISOString(),
    };
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(map));
  } catch {
    // ignore storage errors
  }
}

export function getPhoneProfileHint(rawMobile: string): PhoneProfileHint | null {
  const key = normalizePhoneKey(rawMobile);
  if (key.length < 10) return null;
  const map = readAllHints();
  return map[key] || null;
}
