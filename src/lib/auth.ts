import { db } from "./db";
import { discardPendingSaves } from "./autosave";
import { stopReminder } from "./notifications";
import { clearBadge } from "./badge";

/**
 * Optional app password, stored as a PBKDF2 hash (never plaintext).
 * This only gates the UI — app data in IndexedDB remains stored as-is.
 * Forgotten passwords can only be cleared by wiping local data ("Reset app").
 */

const AUTH_KEY = "authHash";
const THROTTLE_KEY = "authThrottle";
const ITERATIONS = 100_000;

interface StoredHash {
  salt: number[];
  hash: number[];
}

export interface LockThrottle {
  attempts: number;
  lockedUntil: number;
}

async function derive(
  password: string,
  salt: Uint8Array,
): Promise<ArrayBuffer> {
  const enc = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey(
    "raw",
    enc.encode(password),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  return crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      salt: salt as BufferSource,
      iterations: ITERATIONS,
      hash: "SHA-256",
    },
    keyMaterial,
    256,
  );
}

export async function isPasswordSet(): Promise<boolean> {
  const row = await db.meta.where("key").equals(AUTH_KEY).first();
  return !!row;
}

export async function setPassword(password: string): Promise<void> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const bits = await derive(password, salt);
  const value: StoredHash = {
    salt: Array.from(salt),
    hash: Array.from(new Uint8Array(bits)),
  };
  await db.transaction("rw", db.meta, async () => {
    const existing = await db.meta.where("key").equals(AUTH_KEY).first();
    await db.meta.put({ ...existing, key: AUTH_KEY, value });
    await db.meta.where("key").equals(THROTTLE_KEY).delete();
  });
}

export async function verifyPassword(password: string): Promise<boolean> {
  const row = await db.meta.where("key").equals(AUTH_KEY).first();
  if (!row) return false;
  const { salt, hash } = row.value as StoredHash;
  const bits = await derive(password, Uint8Array.from(salt));
  const given = Array.from(new Uint8Array(bits));
  if (given.length !== hash.length) return false;
  let diff = 0;
  for (let i = 0; i < given.length; i++) diff |= given[i] ^ hash[i];
  return diff === 0;
}

export async function clearPassword(): Promise<void> {
  await db.transaction("rw", db.meta, async () => {
    await db.meta.where("key").equals(AUTH_KEY).delete();
    await db.meta.where("key").equals(THROTTLE_KEY).delete();
  });
}

export async function getLockThrottle(): Promise<LockThrottle> {
  const row = await db.meta.where("key").equals(THROTTLE_KEY).first();
  if (!row || typeof row.value !== "object" || !row.value)
    return { attempts: 0, lockedUntil: 0 };
  const val = row.value as Partial<LockThrottle>;
  return {
    attempts: typeof val.attempts === "number" ? val.attempts : 0,
    lockedUntil: typeof val.lockedUntil === "number" ? val.lockedUntil : 0,
  };
}

export async function saveLockThrottle(throttle: LockThrottle): Promise<void> {
  await db.transaction("rw", db.meta, async () => {
    const existing = await db.meta.where("key").equals(THROTTLE_KEY).first();
    await db.meta.put({ ...existing, key: THROTTLE_KEY, value: throttle });
  });
}

export async function clearLockThrottle(): Promise<void> {
  await db.meta.where("key").equals(THROTTLE_KEY).delete();
}

/** Wipe all local data (last resort for a forgotten password). */
export async function resetAllData(): Promise<void> {
  await discardPendingSaves();
  stopReminder();
  await db.transaction("rw", db.tables, async () => {
    await Promise.all(db.tables.map((table) => table.clear()));
  });
  await clearBadge();
  try {
    localStorage.removeItem("commonplace:theme");
  } catch {
    /* ignore */
  }
}
