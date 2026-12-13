'use client';

import { AnimatePresence, motion } from 'motion/react';
import { CheckCircle2, Info, XCircle } from 'lucide-react';
import { createContext, useCallback, useContext, useRef, useState } from 'react';

type Toast = { id: number; text: string; kind: 'success' | 'error' | 'info' };
const ToastContext = createContext<(text: string, kind?: Toast['kind']) => void>(() => {});

export function useToast() {
  return useContext(ToastContext);
}

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const next = useRef(0);
  const show = useCallback((text: string, kind: Toast['kind'] = 'success') => {
    const id = ++next.current;
    setToasts((list) => [...list, { id, text, kind }]);
    setTimeout(() => setToasts((list) => list.filter((x) => x.id !== id)), 2600);
  }, []);
  return (
    <ToastContext.Provider value={show}>
      {children}
      <div className="pointer-events-none fixed inset-x-0 top-[max(env(safe-area-inset-top),0.75rem)] z-[60] mx-auto flex max-w-md flex-col items-center gap-2 px-5" aria-live="polite">
        <AnimatePresence>
          {toasts.map((toast) => (
            <motion.div
              key={toast.id}
              initial={{ opacity: 0, y: -16, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -12 }}
              role="status"
              className="flex items-center gap-2 rounded-2xl bg-foreground px-4 py-3 text-sm font-medium text-background shadow-xl"
            >
              {toast.kind === 'success' ? <CheckCircle2 className="size-4 text-success" /> : toast.kind === 'info' ? <Info className="size-4 text-info" /> : <XCircle className="size-4 text-danger" />}
              {toast.text}
            </motion.div>
          ))}
        </AnimatePresence>
      </div>
    </ToastContext.Provider>
  );
}
