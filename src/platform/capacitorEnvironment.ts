export function isNativeShell(): boolean {
  const runtime = (globalThis as typeof globalThis & {
    Capacitor?: { isNativePlatform?(): boolean };
  }).Capacitor;
  return runtime?.isNativePlatform?.() ?? false;
}

export function isIosShell(): boolean {
  const runtime = (globalThis as typeof globalThis & {
    Capacitor?: { getPlatform?(): string };
  }).Capacitor;
  return runtime?.getPlatform?.() === 'ios';
}

export function isAndroidShell(): boolean {
  const runtime = (globalThis as typeof globalThis & {
    Capacitor?: { getPlatform?(): string };
  }).Capacitor;
  return runtime?.getPlatform?.() === 'android';
}

/** Stylus presence is reported per pointer event rather than inferred from the device. */
export const platformCapabilities = {
  fileImport: () => typeof File !== 'undefined' && typeof document !== 'undefined',
  screenWake: () => isIosShell() || (typeof navigator !== 'undefined' && typeof navigator.wakeLock?.request === 'function'),
  stylus: (event: PointerEvent) => event.pointerType === 'pen',
};

export async function keepScreenAwake(): Promise<Pick<WakeLockSentinel, 'released' | 'release'> | null> {
  if (!platformCapabilities.screenWake() || document.visibilityState !== 'visible') return null;
  try {
    if (isIosShell()) {
      const { acquireNativeWakeLock } = await import('./nativeMidi');
      return await acquireNativeWakeLock();
    }
    return await navigator.wakeLock.request('screen');
  } catch {
    return null;
  }
}
