import { useQuery } from '@tanstack/react-query';
import { Download } from 'lucide-react';
import { api, download } from '../lib/api';
import { Page } from '../components/Layout';
import { ImportPanel } from '../components/ImportPanel';
import { Button, CopyButton, Section, cn, useRun } from '../components/ui';
import { SCHEMA_GUIDE } from '../../shared/prompts';
import { timeAgo } from '../lib/format';

export function ImportPage() {
  const run = useRun();
  const history = useQuery({ queryKey: ['imports'], queryFn: () => api<any[]>('/imports') });

  return (
    <Page title="Import / Export" subtitle="Bring in research from ChatGPT or Claude, and take your data out.">
      <div className="grid grid-cols-1 gap-8 lg:grid-cols-[1fr_300px]">
        <div className="space-y-4">
          <Section title="Import JSON">
            <ImportPanel onApplied={() => history.refetch()} />
          </Section>

          <Section title="Import history">
            <div className="divide-y divide-line rounded-lg border border-line">
              {(history.data ?? []).length === 0 && <div className="p-3 text-xs text-muted">No imports yet.</div>}
              {(history.data ?? []).map((h) => (
                <div key={h.import_id} className="flex items-center gap-2 px-3 py-2 text-[13px]">
                  <code className="min-w-0 flex-1 truncate text-xs">{h.import_id}</code>
                  <span className="text-xs text-muted">{h.summary.map((s: any) => `${s.id} ${s.action}`).join(', ')}</span>
                  <span className="w-16 text-right text-xs text-muted">{timeAgo(h.created_at)}</span>
                </div>
              ))}
            </div>
          </Section>
        </div>

        <div className="space-y-6">
          <Section title="Export">
            <div className="space-y-2 text-[13px] text-muted">
              <p>Everything as one JSON file in the same format as imports, so it can be re-imported or given to an AI assistant.</p>
              <Button onClick={() => run(async () => download(`banky-pipeline-${new Date().toISOString().slice(0, 10)}.json`, await api('/export')), 'Export downloaded')}>
                <Download className="size-4" /> Export all prospects
              </Button>
              <p className="text-xs">Single prospects export from their workspace. For a full database backup see Settings.</p>
            </div>
          </Section>
          <Section title="Format for ChatGPT / Claude">
            <p className="text-[13px] text-muted">Paste this into a chat so the assistant returns files this app can import.</p>
            <CopyButton text={SCHEMA_GUIDE} label="Copy format instructions" variant="secondary" />
            <ul className={cn('list-disc space-y-1 pl-4 text-xs text-muted')}>
              <li>Prospects match by ID (e.g. UK-007), or by website domain if no ID is given.</li>
              <li>Records keep their IDs; missing fields are left alone; nothing is ever deleted.</li>
              <li>Sent messages, completed tasks and do-not-contact flags are protected.</li>
              <li>Moving a deal backwards or overwriting your own edits needs your tick.</li>
              <li>The same import_id twice is ignored.</li>
            </ul>
          </Section>
        </div>
      </div>
    </Page>
  );
}
