import { useEffect, useSyncExternalStore } from 'react';
import { googleSync } from '../services/googleSync/controller';

export function useGoogleSync() {
  useEffect(googleSync.start, []);
  return useSyncExternalStore(googleSync.subscribe, googleSync.getSnapshot);
}
