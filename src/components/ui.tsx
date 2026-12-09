import { clsx } from 'clsx';
import { twMerge } from 'tailwind-merge';
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode, type ButtonHTMLAttributes, type InputHTMLAttributes, type TextareaHTMLAttributes, type SelectHTMLAttributes } from 'react';
import { Loader2, X, Check, Copy, AlertTriangle, Inbox } from 'lucide-react';
import { copyText } from '../lib/format';

export const cn = (...a: Parameters<typeof clsx>) => twMerge(clsx(...a));

// ---------- primitives ----------

type BtnProps = ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'secondary' | 'ghost' | 'danger'; size?: 'sm' | 'md' | 'icon'; loading?: boolean };
export function Button({ variant = 'secondary', size = 'md', loading, className, children, disabled, ...rest }: BtnProps) {
  return (
    <button
      {...rest}
      disabled={disabled || loading}
      className={cn(
        'inline-flex items-center justify-center gap-1.5 rounded-md font-medium whitespace-nowrap transition-colors disabled:opacity-50 disabled:pointer-events-none focus-visible:outline-2 focus-visible:outline-accent cursor-pointer',
        size === 'sm' && 'h-7 px-2 text-xs',
        size === 'md' && 'h-8 px-3 text-[13px]',
        size === 'icon' && 'h-7 w-7',
        variant === 'primary' && 'bg-accent text-accent-fg hover:brightness-95',
        variant === 'secondary' && 'border border-line bg-bg hover:bg-surface',
        variant === 'ghost' && 'text-muted hover:bg-surface hover:text-fg',
        variant === 'danger' && 'border border-red-300 text-red-600 hover:bg-red-50 dark:border-red-900 dark:hover:bg-red-950',
        className,
      )}
    >
      {loading && <Loader2 className="size-3.5 animate-spin" />}
      {children}
    </button>
  );
}

const TONES = {
  grey: 'bg-surface-2 text-muted',
  green: 'bg-accent-soft text-accent',
  blue: 'bg-blue-50 text-blue-700 dark:bg-blue-950 dark:text-blue-300',
  amber: 'bg-amber-50 text-amber-700 dark:bg-amber-950 dark:text-amber-300',
  red: 'bg-red-50 text-red-700 dark:bg-red-950 dark:text-red-300',
  violet: 'bg-violet-50 text-violet-700 dark:bg-violet-950 dark:text-violet-300',
};
export type Tone = keyof typeof TONES;
export function Badge({ tone = 'grey', className, children, title }: { tone?: Tone; className?: string; children: ReactNode; title?: string }) {
  return <span title={title} className={cn('inline-flex items-center gap-1 rounded px-1.5 py-px text-[11px] font-medium whitespace-nowrap', TONES[tone], className)}>{children}</span>;
}

const field = 'w-full rounded-md border border-line bg-bg px-2.5 text-[13px] placeholder:text-muted/70 focus:outline-none focus:ring-2 focus:ring-accent/30 focus:border-accent';
export const Input = ({ className, ...p }: InputHTMLAttributes<HTMLInputElement>) => <input {...p} className={cn(field, 'h-8', className)} />;
export const Textarea = ({ className, ...p }: TextareaHTMLAttributes<HTMLTextAreaElement>) => <textarea {...p} className={cn(field, 'py-1.5 min-h-20 leading-relaxed', className)} />;
export const Select = ({ className, children, ...p }: SelectHTMLAttributes<HTMLSelectElement>) => (
  <select {...p} className={cn(field, 'h-8 pr-7', className)}>
    {children}
  </select>
);

export function Field({ label, hint, children, className }: { label: string; hint?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <label className={cn('block space-y-1', className)}>
      <span className="text-xs font-medium text-muted">{label}</span>
      {children}
      {hint && <span className="block text-[11px] text-muted">{hint}</span>}
    </label>
  );
}

export function Progress({ value, className }: { value: number; className?: string }) {
  return (
    <div className={cn('h-1.5 w-full rounded-full bg-surface-2 overflow-hidden', className)}>
      <div className="h-full rounded-full bg-accent transition-all" style={{ width: `${Math.max(0, Math.min(100, value))}%` }} />
    </div>
  );
}

export const Spinner = ({ className }: { className?: string }) => <Loader2 className={cn('size-4 animate-spin text-muted', className)} />;

export function Loading({ label = 'Loading…' }: { label?: string }) {
  return (
    <div className="flex items-center gap-2 p-8 text-muted">
      <Spinner /> {label}
    </div>
  );
}

export function ErrorBox({ error, className }: { error: unknown; className?: string }) {
  if (!error) return null;
  const e = error as { message?: string; details?: unknown };
  return (
    <div className={cn('rounded-md border border-red-200 bg-red-50 p-3 text-[13px] text-red-700 dark:border-red-900 dark:bg-red-950 dark:text-red-300', className)}>
      <div className="flex items-center gap-1.5 font-medium">
        <AlertTriangle className="size-4" /> {e.message ?? 'Something went wrong'}
      </div>
      {Array.isArray(e.details) && (
        <ul className="mt-1 list-disc pl-5 text-xs">
          {e.details.slice(0, 20).map((d, i) => <li key={i}>{String(d)}</li>)}
        </ul>
      )}
    </div>
  );
}

export function Empty({ icon: Icon = Inbox, title, hint, action }: { icon?: typeof Inbox; title: string; hint?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-line px-6 py-10 text-center">
      <Icon className="size-5 text-muted" />
      <div className="font-medium">{title}</div>
      {hint && <div className="max-w-sm text-xs text-muted">{hint}</div>}
      {action}
    </div>
  );
}

export function Section({ title, actions, children, className, count }: { title: ReactNode; actions?: ReactNode; children: ReactNode; className?: string; count?: number }) {
  return (
    <section className={cn('space-y-2', className)}>
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-[13px] font-semibold">
          {title}
          {count !== undefined && <span className="ml-1.5 font-normal text-muted">{count}</span>}
        </h3>
        {actions && <div className="flex items-center gap-1">{actions}</div>}
      </div>
      {children}
    </section>
  );
}

export function Modal({ open, onClose, title, children, footer, wide }: { open: boolean; onClose: () => void; title: ReactNode; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  useEffect(() => {
    if (!open) return;
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/30 p-4 pt-[8vh] backdrop-blur-[1px]" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={cn('w-full rounded-xl border border-line bg-bg shadow-xl', wide ? 'max-w-3xl' : 'max-w-lg')}>
        <div className="flex items-center justify-between border-b border-line px-4 py-3">
          <div className="font-semibold">{title}</div>
          <Button variant="ghost" size="icon" onClick={onClose} aria-label="Close">
            <X className="size-4" />
          </Button>
        </div>
        <div className="max-h-[70vh] overflow-y-auto p-4">{children}</div>
        {footer && <div className="flex justify-end gap-2 border-t border-line px-4 py-3">{footer}</div>}
      </div>
    </div>
  );
}

export function CopyButton({ text, label = 'Copy', size = 'sm', variant = 'ghost' }: { text: string | (() => string); label?: string; size?: BtnProps['size']; variant?: BtnProps['variant'] }) {
  const [done, setDone] = useState(false);
  const toast = useToast();
  return (
    <Button
      size={size}
      variant={variant}
      title={label}
      onClick={async (e) => {
        e.stopPropagation();
        try {
          await copyText(typeof text === 'function' ? text() : text);
          setDone(true);
          setTimeout(() => setDone(false), 1500);
        } catch {
          toast('Could not copy to clipboard', 'error');
        }
      }}
    >
      {done ? <Check className="size-3.5 text-accent" /> : <Copy className="size-3.5" />}
      {size !== 'icon' && (done ? 'Copied' : label)}
    </Button>
  );
}

// ---------- toasts & confirm ----------

type ToastItem = { id: number; text: string; tone: 'ok' | 'error' };
const ToastCtx = createContext<(text: string, tone?: 'ok' | 'error') => void>(() => {});
const ConfirmCtx = createContext<(o: { title: string; body?: ReactNode; confirm?: string; danger?: boolean }) => Promise<boolean>>(async () => false);
export const useToast = () => useContext(ToastCtx);
export const useConfirm = () => useContext(ConfirmCtx);

export function FeedbackProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [confirmState, setConfirm] = useState<null | { title: string; body?: ReactNode; confirm?: string; danger?: boolean }>(null);
  const resolver = useRef<(v: boolean) => void>(undefined);
  const toast = useCallback((text: string, tone: 'ok' | 'error' = 'ok') => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t, { id, text, tone }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), tone === 'error' ? 6000 : 3000);
  }, []);
  const confirm = useCallback((o: { title: string; body?: ReactNode; confirm?: string; danger?: boolean }) => {
    setConfirm(o);
    return new Promise<boolean>((r) => (resolver.current = r));
  }, []);
  const close = (v: boolean) => {
    resolver.current?.(v);
    setConfirm(null);
  };
  return (
    <ToastCtx.Provider value={toast}>
      <ConfirmCtx.Provider value={confirm}>
        {children}
        <div className="pointer-events-none fixed bottom-4 right-4 z-[60] flex flex-col gap-2">
          {toasts.map((t) => (
            <div key={t.id} className={cn('pointer-events-auto max-w-sm rounded-lg border px-3 py-2 text-[13px] shadow-lg', t.tone === 'ok' ? 'border-line bg-bg' : 'border-red-200 bg-red-50 text-red-700 dark:border-red-900 dark:bg-red-950 dark:text-red-300')}>
              {t.tone === 'ok' && <Check className="mr-1.5 inline size-3.5 text-accent" />}
              {t.text}
            </div>
          ))}
        </div>
        <Modal
          open={!!confirmState}
          onClose={() => close(false)}
          title={confirmState?.title}
          footer={
            <>
              <Button onClick={() => close(false)}>Cancel</Button>
              <Button variant={confirmState?.danger ? 'danger' : 'primary'} onClick={() => close(true)} autoFocus>
                {confirmState?.confirm ?? 'Confirm'}
              </Button>
            </>
          }
        >
          <div className="text-[13px] text-muted">{confirmState?.body}</div>
        </Modal>
      </ConfirmCtx.Provider>
    </ToastCtx.Provider>
  );
}

/** Run an async action with success/error toasts. */
export function useRun() {
  const toast = useToast();
  return useCallback(
    async <T,>(fn: () => Promise<T>, ok?: string): Promise<T | undefined> => {
      try {
        const r = await fn();
        if (ok) toast(ok);
        return r;
      } catch (e: any) {
        toast(e?.message ?? 'Something went wrong', 'error');
        return undefined;
      }
    },
    [toast],
  );
}
