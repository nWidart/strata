import { useCallback, useEffect, useRef, useState } from 'react';

/** Something the toast offers to do ("Show in Finder"). */
export interface ToastAction {
  label: string;
  run(): void;
}

export interface Toast {
  message: string;
  action?: ToastAction;
}

/** A short message shown for a few seconds (rendered by the caller as `.toast`), with an
 *  action when one is given. */
export function useToast(): [Toast | null, (message: string, action?: ToastAction) => void] {
  const [toast, setToast] = useState<Toast | null>(null);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const show = useCallback((message: string, action?: ToastAction) => {
    setToast({ message, action });
    clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setToast(null), action ? 6000 : 4000);
  }, []);
  return [toast, show];
}
