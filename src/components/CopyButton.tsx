import { useState, type ReactNode } from 'react';
import { Check, Copy } from 'lucide-react';
import { useToast } from './Toast';

interface Props {
  text: string | (() => string);
  label: string;
  title?: string;
  className?: string;
  children?: ReactNode;
  size?: 'xs' | 'sm';
}

/** Botón de copiado con feedback visual (check) + toast. */
export default function CopyButton({ text, label, title, className = '', children, size = 'xs' }: Props) {
  const { copy } = useToast();
  const [done, setDone] = useState(false);
  const icon = size === 'xs' ? 'h-3.5 w-3.5' : 'h-4 w-4';
  return (
    <button
      type="button"
      title={title ?? `Copiar ${label}`}
      onClick={async (e) => {
        e.stopPropagation();
        await copy(typeof text === 'function' ? text() : text, label);
        setDone(true);
        setTimeout(() => setDone(false), 1200);
      }}
      className={`inline-flex items-center justify-center gap-1.5 rounded-md transition active:scale-95 ${
        children ? '' : 'p-1 text-slate-400 hover:bg-white/10 hover:text-white'
      } ${className}`}
    >
      {done ? <Check className={`${icon} text-emerald-400`} /> : <Copy className={icon} />}
      {children}
    </button>
  );
}
