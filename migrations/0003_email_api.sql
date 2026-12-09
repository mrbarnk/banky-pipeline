-- One-click sending through the cf-mail API, and automatic reply capture.
ALTER TABLE messages ADD COLUMN provider_id TEXT;          -- cf-mail "id" (sent) or inbound message id (received)
ALTER TABLE messages ADD COLUMN provider_message_id TEXT;  -- RFC Message-ID, used for threading follow-ups
CREATE UNIQUE INDEX messages_provider_id ON messages(provider_id) WHERE provider_id IS NOT NULL;
CREATE INDEX messages_provider_message_id ON messages(provider_message_id) WHERE provider_message_id IS NOT NULL;
