import { useCallback, useEffect, useRef, useState } from 'react';

function makeOutsideInert(element: HTMLElement) {
  const hidden: HTMLElement[] = [];
  for (let node = element; node !== document.body && node.parentElement; node = node.parentElement) {
    for (const sibling of node.parentElement.children) {
      if (sibling !== node && sibling instanceof HTMLElement && !sibling.inert
        && sibling.getAttribute('aria-label') !== 'Notifications') {
        sibling.inert = true;
        hidden.push(sibling);
      }
    }
  }
  return () => hidden.forEach((element) => { element.inert = false; });
}

export function usePerformanceMode() {
  const surface = useRef<HTMLElement>(null);
  const entry = useRef<HTMLButtonElement>(null);
  const exitButton = useRef<HTMLButtonElement>(null);
  const [mode, setMode] = useState<'native' | 'expanded' | null>(null);

  const enter = useCallback(async () => {
    const element = surface.current;
    if (!element) return;
    try {
      if (element.requestFullscreen && document.fullscreenEnabled) {
        await element.requestFullscreen();
        setMode('native');
        return;
      }
    } catch {
      if (!element.isConnected) return;
    }
    setMode('expanded');
  }, []);

  const exit = useCallback(() => {
    if (document.fullscreenElement === surface.current) {
      void document.exitFullscreen().catch(() => {});
    } else {
      setMode(null);
    }
  }, []);

  useEffect(() => {
    const onChange = () => {
      setMode((current) => document.fullscreenElement === surface.current ? 'native' : current === 'native' ? null : current);
    };
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);

  useEffect(() => {
    if (!mode || !surface.current) return;
    const restoreOutside = makeOutsideInert(surface.current);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    exitButton.current?.focus({ preventScroll: true });
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && mode === 'expanded') {
        event.preventDefault();
        exit();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = overflow;
      restoreOutside();
      entry.current?.focus({ preventScroll: true });
    };
  }, [exit, mode]);

  return { surface, entry, exitButton, mode, enter, exit };
}
