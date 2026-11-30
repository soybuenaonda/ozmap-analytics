import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from 'react';
import { AlertTriangle, CheckCircle2, Info } from 'lucide-react';
import { copyText } from '../lib/format';

type Kind = 'success' | 'error' | 'info';
interface ToastItem {
  id: number;
  msg: string;
  sub?: string;
  kind: Kind;
}

interface ToastApi {
  toast: (msg: string, kind?: Kind, sub?: string) => void;
  copy: (text: string, label: string) => Promise<void>;
}

const Ctx = createContext<ToastApi | null>(null);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const seq = useRef(0);

  const toast = useCallback((msg: string, kind: Kind = 'success', sub?: string) => {
    const id = ++seq.current;
    setItems((l) => [...l.slice(-3), { id, msg, kind, sub }]);
    setTimeout(() => setItems((l) => l.filter((t) => t.id !== id)), kind === 'error' ? 5000 : 2400);
  }, []);

  const copy = useCallback(
    async (text: string, label: string) => {
      const ok = await copyText(text);
      if (ok) {
        const preview = text.length > 60 ? text.slice(0, 57).replace(/\s+/g, ' ') + '…' : text.replace(/\s+/g, ' ');
        toast(`Copiado: ${label}`, 'success', preview);
      } else toast('No se pudo copiar al portapapeles', 'error');
    },
    [toast],
  );

  return (
    <Ctx.Provider value={{ toast, copy }}>
      {children}
      <div className="pointer-events-none fixed bottom-5 left-1/2 z-[100] flex -translate-x-1/2 flex-col items-center gap-2">
        {items.map((t) => (
          <div
            key={t.id}
            className="toast-in pointer-events-auto flex max-w-md items-start gap-2.5 rounded-xl border border-white/10 bg-slate-900/95 px-4 py-2.5 text-sm text-slate-100 shadow-2xl backdrop-blur"
          >
            {t.kind === 'success' && <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />}
            {t.kind === 'error' && <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />}
            {t.kind === 'info' && <Info className="mt-0.5 h-4 w-4 shrink-0 text-sky-400" />}
            <div className="min-w-0">
              <div className="font-medium">{t.msg}</div>
              {t.sub && <div className="truncate font-mono text-xs text-slate-400">{t.sub}</div>}
            </div>
          </div>
        ))}
      </div>
    </Ctx.Provider>
  );
}

export function useToast(): ToastApi {
  const c = useContext(Ctx);
  if (!c) throw new Error('useToast fuera de ToastProvider');
  return c;
}
