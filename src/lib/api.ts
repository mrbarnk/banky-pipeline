import { QueryClient, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { Workspace, ProspectRow } from '../../shared/types';

export class ApiError extends Error {
  constructor(message: string, public status: number, public details?: unknown) {
    super(message);
  }
}

export const UNAUTH_EVENT = 'banky:unauthorised';

export async function api<T = any>(path: string, opts: { method?: string; body?: unknown } = {}): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method: opts.method ?? (opts.body !== undefined ? 'POST' : 'GET'),
    headers: opts.body !== undefined ? { 'content-type': 'application/json' } : undefined,
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    credentials: 'same-origin',
  });
  const text = await res.text();
  let json: any = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    /* non-JSON (e.g. Access login page) */
  }
  if (res.status === 401) {
    window.dispatchEvent(new Event(UNAUTH_EVENT));
    throw new ApiError('You have been signed out. Sign in again to continue.', 401);
  }
  if (!res.ok) throw new ApiError(json?.error ?? `Request failed (${res.status})`, res.status, json?.details);
  return json as T;
}

export const queryClient = new QueryClient({
  defaultOptions: { queries: { staleTime: 15_000, retry: (n, e) => !(e instanceof ApiError && e.status < 500) && n < 2 } },
});

export const useWorkspace = (id: string) => useQuery({ queryKey: ['ws', id], queryFn: () => api<Workspace>(`/prospects/${id}`) });
export const useProspects = (archived = false) =>
  useQuery({ queryKey: ['prospects', archived], queryFn: () => api<ProspectRow[]>(`/prospects${archived ? '?archived=1' : ''}`) });
export const useDashboard = () => useQuery({ queryKey: ['dashboard'], queryFn: () => api<any>('/dashboard') });
export const useTaskViews = () => useQuery({ queryKey: ['tasks'], queryFn: () => api<any>('/tasks') });
export const useMailStatus = () =>
  useQuery({ queryKey: ['mail-status'], queryFn: () => api<{ enabled: boolean; from?: string; webhook?: boolean; last_checked?: string | null }>('/mail/status'), staleTime: 60_000 });
export const useSettings = () => useQuery({ queryKey: ['settings'], queryFn: () => api<any>('/settings') });

/** Mutation that refreshes everything afterwards (single-user app: simple beats clever). */
export function useAction<V = any, R = any>(fn: (v: V) => Promise<R>) {
  const qc = useQueryClient();
  return useMutation({ mutationFn: fn, onSettled: () => qc.invalidateQueries() });
}

export function download(filename: string, data: unknown) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement('a'), { href: url, download: filename });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
