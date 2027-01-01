export function isNativeShell(): boolean {
  const runtime = (globalThis as typeof globalThis & {
    Capacitor?: { isNativePlatform?(): boolean };
  }).Capacitor;
  return runtime?.isNativePlatform?.() ?? false;
}

/** Stylus presence is reported per pointer event rather than inferred from the device. */
export const platformCapabilities = {
  fileImport: () => typeof File !== 'undefined' && typeof document !== 'undefined',
  screenWake: () => typeof navigator !== 'undefined' && typeof navigator.wakeLock?.request === 'function',
  stylus: (event: PointerEvent) => event.pointerType === 'pen',
};

export async function keepScreenAwake(): Promise<WakeLockSentinel | null> {
  if (!platformCapabilities.screenWake() || document.visibilityState !== 'visible') return null;
  try {
    return await navigator.wakeLock.request('screen');
  } catch {
    return null;
  }
}
