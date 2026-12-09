# Import format (schema_version 1.0)

This is the format ChatGPT/Claude should return, and the format the app exports. It matches the files in `seed/`. In the app, **Import / Export → Copy format instructions** gives a short version to paste into a chat.

## Envelope

One prospect:

```json
{ "schema_version": "1.0", "import_id": "uk-007-reply-20261212", "operation": "upsert_prospect",
  "prospect": { ... }, "research": [], "sources": [], "contacts": [], "opportunities": [], "stages": [],
  "tasks": [], "messages": [], "demos": [], "meetings": [], "proposals": [], "notes": [],
  "discovery_questions": [], "follow_up_policy": { ... }, "suggested_next_actions": [] }
```

Many prospects: `{ "schema_version": "1.0", "import_id": "...", "operation": "import_multiple_prospects", "prospects": [ <one-prospect objects> ] }`.

`import_id` is required and must be unique per file. Re-importing the same file does nothing. Reusing an `import_id` with different content is rejected.

## Matching and merge rules

- A prospect matches by `prospect.external_id` (e.g. `UK-007`). With no ID it matches by website domain; if nothing matches, it gets the next free ID.
- A **new** ID whose website already belongs to another prospect is blocked as a likely duplicate.
- Nested records match by their `id`. Always include ids; new records use the prospect ID as a prefix (`UK-007-T18`).
- Omitted fields are left unchanged. Empty arrays mean "nothing new". Nothing is ever deleted by an import.
- Protected (silently kept): sent/received messages, completed tasks and stages, do-not-contact flags, contracted revenue, opt-out and archive state.
- Needs your approval in the preview: moving the pipeline stage backwards, overwriting a field you edited by hand, marking a draft message as sent.
- Unknown fields are stored, not dropped (shown under "Other imported fields").
- The whole file is applied in one transaction.

## Objects

**prospect**: `external_id`, `company_name` (required when new), `website`, `industry`, `city`, `area`, `country`, `address`, `phone`, `general_email`, `priority` (high|medium|low), `qualification_score`, `stage`, `primary_contact_id`, `estimated_setup_fee`, `estimated_monthly_fee`, `currency`, `next_action`, `tags[]`.

`stage` is one of: discovered, researching, qualified, preparing_pitch, ready_for_outreach, contacted, replied, demo_requested, discovery_meeting, proposal_sent, negotiating, won, lost, on_hold.

**research**: `id`, `title`, `description`, `source_url`, `source_id`, `date_researched`, `source_published_date`, `verification_status` (verified | company_reported | supplier_reported | third_party_reported | indexed_listing | inferred | unverified), `confidence` (high|medium|low), `category`.

**sources**: `id`, `title`, `url`, `date_researched`.

**contacts**: `id`, `name`, `job_title`, `business_email` (published addresses only, never guessed), `email_confidence` (published | found_elsewhere | unconfirmed), `business_phone`, `linkedin_profile`, `source_url`, `verification_date`, `primary`, `do_not_contact`, `contact_notes`.

**opportunities**: `id`, `title`, `proposed_solution`, `supporting_evidence`, `current_process`, `current_problem`, `expected_benefit`, `required_integrations[]`, `required_data`, `complexity`, `impact`, `estimated_cost`, `estimated_monthly_fee`, `priority`, `status` (hypothesis|validated|proposed|rejected), `discovery_questions[]`, `risks[]`, `existing_solution`, and optional scores `score_value`, `score_evidence`, `score_budget`, `score_feasibility`, `score_access` (each 1–5).

**stages**: `id`, `title`, `position`, `status` (not_started|in_progress|waiting|completed|skipped).

**tasks**: `id`, `stage_id`, `title`, `description`, `status` (not_started|ready|in_progress|waiting|blocked|paused|completed|skipped|cancelled), `priority`, `due_date` (YYYY-MM-DD), `completed_date`, `dependencies[]` (task ids), `conditional` (true for steps that only apply later), `kind` (send_initial | follow_up_1 | follow_up_2 | follow_up_3 | record_reply), `message_id`, `notes`. If `kind` is missing it is inferred from titles like "First follow-up".

**messages**: `id`, `type` (initial_email, linkedin_introduction, follow_up_1, follow_up_2_final, reply, reply_response, …), `channel` (email|linkedin|phone|whatsapp|meeting|other), `direction` (outbound|inbound|internal), `sender`, `recipient`, `contact_id`, `subject`, `body`, `status` (draft|ready|sent|received|paused|cancelled|superseded), `classification`, `created_date`, `scheduled_date`, `sent_date`, `stage_id`, `condition`, `reply_to_message_id`.

**demos**: `id`, `name`, `status`, `purpose`, `scenario`, `workflow_steps[]`, `capabilities[]`, `tools[]`, `integrations[]`, `architecture`, `mermaid`, `system_prompt`, `test_cases[]`, `development_checklist[]`, `success_metrics`, `demo_url`, `repository_url`, `video_url`.

**meetings**: `id`, `title`, `date`, `attendees`, `agenda`, `questions[]`, `pain_points`, `current_process`, `requirements`, `objections`, `budget`, `decision_process`, `timeline`, `summary`, `next_steps[]`, `transcript`.

**proposals**: `id`, `title`, `version`, `status` (draft|submitted|revised|accepted|rejected), `currency`, `setup_fee`, `monthly_fee`, `solution`, `scope`, `deliverables[]`, `phases`, `usage_costs`, `payment_terms`, `expected_value`, `assumptions`, `exclusions`, `acceptance_criteria`.

**notes**: `id`, `title` (optional), `body`.

**follow_up_policy** (optional, per prospect): `initial_offset_business_days`, `second_offset_business_days`, `third_offset_business_days`, `max_followups`, `pause_on_reply`, `cancel_on_optout`.

## How the follow-up automation reads your data

- Marking a message with `type` starting `initial` as sent completes the `send_initial` task. It then dates the `follow_up_1` task and any `follow_up_1…` draft N UK business days after the actual send date.
- Sending follow-up 1 does the same for follow-up 2, up to `max_followups`.
- Recording a reply pauses open follow-up tasks and drafts, completes `record_reply`, adds a "Respond to …" task and moves the deal to Replied (never backwards).
