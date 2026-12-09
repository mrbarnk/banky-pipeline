// Enumerations and templates shared by the worker and the UI.

export const PIPELINE_STAGES = [
  ['discovered', 'Discovered'],
  ['researching', 'Researching'],
  ['qualified', 'Qualified'],
  ['preparing_pitch', 'Preparing pitch'],
  ['ready_for_outreach', 'Ready for outreach'],
  ['contacted', 'Contacted'],
  ['replied', 'Replied'],
  ['demo_requested', 'Demo requested'],
  ['discovery_meeting', 'Discovery meeting'],
  ['proposal_sent', 'Proposal sent'],
  ['negotiating', 'Negotiating'],
  ['won', 'Won'],
  ['lost', 'Lost'],
  ['on_hold', 'On hold'],
] as const;
export type PipelineStage = (typeof PIPELINE_STAGES)[number][0];
export const PIPELINE_KEYS = PIPELINE_STAGES.map(([k]) => k) as PipelineStage[];
export const stageLabel = (s: string) => PIPELINE_STAGES.find(([k]) => k === s)?.[1] ?? s;
/** Ordinal for "forward progress"; terminal/side columns are not ordered. */
export const stageRank = (s: string) => {
  const i = PIPELINE_KEYS.indexOf(s as PipelineStage);
  return i < 0 || i > 10 ? null : i;
};

export const TASK_STATUSES = [
  ['not_started', 'Not started'],
  ['ready', 'Ready'],
  ['in_progress', 'In progress'],
  ['waiting', 'Waiting'],
  ['blocked', 'Blocked'],
  ['paused', 'Paused'],
  ['completed', 'Completed'],
  ['skipped', 'Skipped'],
  ['cancelled', 'Cancelled'],
] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number][0];
export const TASK_STATUS_KEYS = TASK_STATUSES.map(([k]) => k) as TaskStatus[];
export const taskStatusLabel = (s: string) => TASK_STATUSES.find(([k]) => k === s)?.[1] ?? s;
export const OPEN_TASK_STATUSES: TaskStatus[] = ['not_started', 'ready', 'in_progress', 'waiting', 'blocked'];
export const DONE_TASK_STATUSES: TaskStatus[] = ['completed', 'skipped', 'cancelled'];

export const MESSAGE_STATUSES = ['draft', 'ready', 'sent', 'received', 'paused', 'cancelled', 'superseded'] as const;
export type MessageStatus = (typeof MESSAGE_STATUSES)[number];

export const CHANNELS = ['email', 'linkedin', 'phone', 'whatsapp', 'meeting', 'other'] as const;

export const REPLY_CLASSES = [
  ['interested', 'Interested'],
  ['information_request', 'Wants more information'],
  ['objection', 'Objection'],
  ['referral', 'Referral to someone else'],
  ['not_interested', 'Not interested'],
  ['other', 'Other'],
] as const;

export const PRIORITIES = ['high', 'medium', 'low'] as const;

export const EVIDENCE_LEVELS: Record<string, { label: string; tone: 'green' | 'blue' | 'amber' | 'grey' }> = {
  verified: { label: 'Verified', tone: 'green' },
  company_reported: { label: 'Company says', tone: 'blue' },
  supplier_reported: { label: 'Supplier says', tone: 'blue' },
  third_party_reported: { label: 'Third party', tone: 'blue' },
  indexed_listing: { label: 'Indexed listing', tone: 'amber' },
  inferred: { label: 'Inferred', tone: 'amber' },
  unverified: { label: 'Unverified', tone: 'grey' },
};

export const RECORD_KINDS = ['research', 'source', 'opportunity', 'demo', 'proposal', 'meeting', 'note'] as const;
export type RecordKind = (typeof RECORD_KINDS)[number];

export type FollowUpPolicy = {
  timezone: string;
  offsets: number[]; // business days: [after initial, after FU1, after FU2]
  max_followups: number;
  pause_on_reply: boolean;
  cancel_on_optout: boolean;
};
export const DEFAULT_POLICY: FollowUpPolicy = {
  timezone: 'Europe/London',
  offsets: [4, 7, 10],
  max_followups: 2,
  pause_on_reply: true,
  cancel_on_optout: true,
};

/** Journey used for prospects created inside the app. Mirrors the structure of the ChatGPT exports. */
export const JOURNEY_TEMPLATE: {
  title: string;
  tasks: { title: string; description: string; conditional?: boolean; kind?: string; priority?: string }[];
}[] = [
  { title: 'Discovery', tasks: [{ title: 'Capture prospect and source', description: 'Record where the business was found.' }] },
  { title: 'Company research', tasks: [{ title: 'Research services and signals', description: 'Collect evidence with source URLs; label how certain each finding is.' }] },
  { title: 'Opportunity identification', tasks: [{ title: 'Identify automation opportunities', description: 'Document hypotheses, evidence and risks.' }] },
  { title: 'Decision-maker identification', tasks: [{ title: 'Identify decision-makers', description: 'Named roles and public business contact routes, with sources. Never guess emails.' }] },
  { title: 'Pitch preparation', tasks: [{ title: 'Draft outreach sequence', description: 'Drafts only; nothing is sent from the app.' }] },
  {
    title: 'Demonstration preparation',
    tasks: [
      { title: 'Reconfirm contact and outreach eligibility', description: 'Check corporate subscriber status, contact role, suppression and current evidence.', priority: 'high' },
      { title: 'Build personalised demo', description: 'Synthetic data only. Record a short video.', priority: 'high' },
    ],
  },
  { title: 'Initial outreach', tasks: [{ title: 'Review and send introduction', description: 'Mark sent only after the message has actually been sent.', kind: 'send_initial', priority: 'high' }] },
  {
    title: 'Follow-up',
    tasks: [
      { title: 'First follow-up', description: 'Business days after the actual initial send, if no reply and no opt-out.', conditional: true, kind: 'follow_up_1' },
      { title: 'Second and final follow-up', description: 'Business days after the actual first follow-up, if no reply and no opt-out.', conditional: true, kind: 'follow_up_2' },
    ],
  },
  { title: 'Reply received', tasks: [{ title: 'Record and classify reply', description: 'Pauses pending follow-ups; preserves the original text.', conditional: true, kind: 'record_reply' }] },
  { title: 'Discovery meeting', tasks: [{ title: 'Discovery call', description: 'Confirm problems, volumes, current stack and success metric.', conditional: true }] },
  { title: 'Technical assessment', tasks: [{ title: 'Confirm technical scope', description: 'Permissions, API access, data retention, approval rules and baseline.', conditional: true }] },
  { title: 'Proposal', tasks: [{ title: 'Prepare proposal', description: 'Tailor fees and scope after discovery.', conditional: true }] },
  { title: 'Negotiation', tasks: [{ title: 'Negotiate and approve contract', description: 'Scope, payment, data processing and acceptance criteria.', conditional: true }] },
  { title: 'Deal outcome', tasks: [{ title: 'Record outcome', description: 'Won / lost / on hold, with reason. Contracted revenue only if agreed.', conditional: true }] },
  { title: 'Onboarding', tasks: [{ title: 'Onboard and deliver', description: 'Kick-off after a signed agreement.', conditional: true }] },
];

/** Infer a task's automation role from its title when an import doesn't say. */
export function inferTaskKind(title: string): string | null {
  const t = title.toLowerCase();
  if (/(second|final|2nd).*follow-?\s?up/.test(t)) return 'follow_up_2';
  if (/(third|3rd).*follow-?\s?up/.test(t)) return 'follow_up_3';
  if (/(first|1st).*follow-?\s?up/.test(t)) return 'follow_up_1';
  if (/(send|review and send).*(intro|initial)/.test(t)) return 'send_initial';
  if (/record.*reply/.test(t)) return 'record_reply';
  return null;
}

/** Map imported message types to a step in the outreach sequence. */
export function messageStep(type: string | null | undefined): 'initial' | 1 | 2 | 3 | null {
  if (!type) return null;
  if (/^initial/.test(type)) return 'initial';
  const m = /^follow_up_(\d)/.exec(type);
  return m ? (Number(m[1]) as 1 | 2 | 3) : null;
}
