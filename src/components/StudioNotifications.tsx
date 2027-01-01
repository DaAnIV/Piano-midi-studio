import { useCallback, useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';

export function useStudioNotifications() {
  const [message, setMessage] = useState<string | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const popover = useRef<HTMLDivElement>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  const hovered = useRef(false);

  const clearTimer = useCallback(() => {
    window.clearTimeout(timer.current);
    timer.current = undefined;
  }, []);

  const scheduleDismiss = useCallback(() => {
    clearTimer();
    if (hovered.current || popover.current?.contains(document.activeElement)) return;
    timer.current = window.setTimeout(() => setMessage(null), 3200);
  }, [clearTimer]);

  const notify = useCallback((message: string) => {
    const active = document.activeElement;
    if (active instanceof HTMLElement && !popover.current?.contains(active)) returnFocus.current = active;
    setMessage(message);
    scheduleDismiss();
  }, [scheduleDismiss]);

  const dismiss = useCallback(() => {
    const restoreFocus = popover.current?.contains(document.activeElement);
    clearTimer();
    hovered.current = false;
    setMessage(null);
    if (restoreFocus && returnFocus.current?.isConnected) returnFocus.current.focus();
  }, [clearTimer]);

  useEffect(() => {
    const element = popover.current;
    if (!element?.showPopover) return;
    if (!message) {
      if (element.matches(':popover-open')) element.hidePopover();
      return;
    }
    const promote = () => {
      const active = document.activeElement;
      try {
        if (element.matches(':popover-open')) element.hidePopover();
        element.showPopover();
        if (active instanceof HTMLElement && element.contains(active)) active.focus({ preventScroll: true });
      } catch {
        // The CSS notification remains available when the document cannot open a popover.
      }
    };
    promote();
    document.addEventListener('fullscreenchange', promote);
    return () => document.removeEventListener('fullscreenchange', promote);
  }, [message]);

  useEffect(() => clearTimer, [clearTimer]);

  const setHovered = (value: boolean) => {
    hovered.current = value;
    if (value) clearTimer();
    else if (message) scheduleDismiss();
  };

  return { message, notify, popover, dismiss, setHovered, scheduleDismiss, clearTimer };
}

export function StudioNotifications({
  message, popover, dismiss, setHovered, scheduleDismiss, clearTimer,
}: ReturnType<typeof useStudioNotifications>) {
  return (
    <div role="region" aria-label="Notifications">
      <div role="status" aria-live="polite" aria-atomic="true" className="sr-only">{message ?? ''}</div>
      <div
        ref={popover}
        popover="manual"
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
        onFocusCapture={clearTimer}
        onBlurCapture={(event) => {
          if (message && !event.currentTarget.contains(event.relatedTarget)) {
            queueMicrotask(scheduleDismiss);
          }
        }}
        className={`fixed top-auto right-auto bottom-5 left-1/2 z-50 m-0 max-w-[min(92vw,32rem)] -translate-x-1/2 items-center gap-2.5 rounded-xl border border-slate-300 bg-slate-900 px-4 py-2.5 text-xs font-medium text-white shadow-lg motion-safe:transition-opacity dark:border-[#2c364d] dark:bg-[#151b28] ${message ? 'flex' : 'hidden'}`}
      >
        <span className="min-w-0 break-words">{message}</span>
        <button
          type="button"
          onClick={dismiss}
          aria-label="Dismiss notification"
          className="inline-flex size-11 shrink-0 items-center justify-center rounded-lg text-slate-300 hover:bg-white/10 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
