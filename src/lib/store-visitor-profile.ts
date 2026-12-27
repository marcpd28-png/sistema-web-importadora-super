export type StoreVisitorProfile = {
  name: string;
  phone: string;
  location: string;
};

export const STORE_VISITOR_PROFILE_KEY = "importaciones-super-visitor-profile-v1";
export const STORE_VISITOR_PROFILE_EVENT = "store-visitor-profile-change";

function asProfile(value: unknown): StoreVisitorProfile | null {
  if (!value || typeof value !== "object") return null;
  const candidate = value as Partial<StoreVisitorProfile>;
  const name = typeof candidate.name === "string" ? candidate.name.trim() : "";
  if (name.length < 2) return null;

  return {
    name,
    phone: typeof candidate.phone === "string" ? candidate.phone.trim() : "",
    location: typeof candidate.location === "string" ? candidate.location.trim() : "",
  };
}

export function readStoreVisitorProfile(): StoreVisitorProfile | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(STORE_VISITOR_PROFILE_KEY);
    return raw ? asProfile(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}

export function saveStoreVisitorProfile(profile: StoreVisitorProfile) {
  const normalized = asProfile(profile);
  if (!normalized || typeof window === "undefined") return null;

  try {
    window.localStorage.setItem(STORE_VISITOR_PROFILE_KEY, JSON.stringify(normalized));
    window.dispatchEvent(new CustomEvent(STORE_VISITOR_PROFILE_EVENT, { detail: normalized }));
  } catch {
    // The profile still applies for this page when browser storage is unavailable.
  }

  return normalized;
}
