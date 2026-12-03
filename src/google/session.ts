import type { GoogleCloudConfig } from './config';

export interface GoogleSession { config: GoogleCloudConfig; accessToken: string; email: string; expiresAt: number }
let current: GoogleSession | undefined;
const listeners = new Set<() => void>();

export function googleSession() {
  if (current && current.expiresAt <= Date.now()) current = undefined;
  return current;
}
export function setGoogleSession(session: GoogleSession | undefined) {
  current = session;
  listeners.forEach((listener) => listener());
}
export function subscribeGoogleSession(listener: () => void) { listeners.add(listener); return () => listeners.delete(listener); }
