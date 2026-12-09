// Shapes returned by the API (JSON columns already parsed).

export type Prospect = {
  id: string;
  company_name: string;
  website: string | null;
  domain: string | null;
  industry: string | null;
  city: string | null;
  area: string | null;
  country: string | null;
  address: string | null;
  phone: string | null;
  general_email: string | null;
  priority: 'high' | 'medium' | 'low';
  qualification_score: number | null;
  stage: string;
  estimated_setup_fee: number | null;
  estimated_monthly_fee: number | null;
  contracted_setup_fee: number | null;
  contracted_monthly_fee: number | null;
  currency: string;
  next_action_note: string | null;
  tags: string[];
  discovery_questions: string[];
  follow_up_policy: Record<string, unknown> | null;
  extra: Record<string, unknown>;
  edited_fields: string[];
  opted_out: number;
  archived: number;
  created_at: string;
  updated_at: string;
  last_activity_at: string | null;
  last_opened_at: string | null;
};

export type Stage = {
  id: string;
  prospect_id: string;
  title: string;
  position: number;
  status: string;
  edited_fields: string[];
};

export type Task = {
  id: string;
  prospect_id: string;
  stage_id: string | null;
  title: string;
  description: string | null;
  status: string;
  priority: string;
  due_date: string | null;
  completed_at: string | null;
  dependencies: string[];
  conditional: number;
  kind: string | null;
  message_id: string | null;
  notes: string | null;
  position: number;
  extra: Record<string, unknown>;
  edited_fields: string[];
  created_at: string;
  updated_at: string;
};

export type Message = {
  id: string;
  prospect_id: string;
  type: string | null;
  channel: string;
  direction: 'outbound' | 'inbound' | 'internal';
  sender: string | null;
  recipient: string | null;
  contact_id: string | null;
  subject: string | null;
  body: string;
  status: string;
  classification: string | null;
  stage_id: string | null;
  condition_text: string | null;
  reply_to_message_id: string | null;
  scheduled_date: string | null;
  sent_at: string | null;
  extra: Record<string, unknown>;
  edited_fields: string[];
  created_at: string;
  updated_at: string;
};

export type Contact = {
  id: string;
  prospect_id: string;
  name: string;
  job_title: string | null;
  email: string | null;
  email_confidence: string | null;
  phone: string | null;
  linkedin_url: string | null;
  source_url: string | null;
  verification_date: string | null;
  is_primary: number;
  do_not_contact: number;
  notes: string | null;
  extra: Record<string, unknown>;
  edited_fields: string[];
};

export type Rec = {
  id: string;
  prospect_id: string;
  kind: string;
  title: string | null;
  data: Record<string, any>;
  position: number;
  edited_fields: string[];
  created_at: string;
  updated_at: string;
};

export type Activity = {
  id: number;
  prospect_id: string | null;
  type: string;
  summary: string;
  data: unknown;
  created_at: string;
  company_name?: string;
};

export type Workspace = {
  prospect: Prospect;
  stages: Stage[];
  tasks: Task[];
  messages: Message[];
  contacts: Contact[];
  records: Rec[];
  activity: Activity[];
  computed: { progress: number; done: number; applicable: number; next_task: Task | null };
};

export type ProspectRow = Prospect & {
  progress: number;
  next_task_id: string | null;
  next_task_title: string | null;
  next_task_due: string | null;
  overdue_count: number;
  has_reply: number;
  primary_contact: string | null;
  last_interaction_at: string | null;
};
