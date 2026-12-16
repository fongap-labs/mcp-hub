-- Bind a manual write approval to the exact tool call, authorization version
-- and policy version that produced it. An approval is only executable while
-- every binding still matches; permission changes invalidate it.
ALTER TABLE approval_requests ADD COLUMN tool_id TEXT NOT NULL DEFAULT '';
ALTER TABLE approval_requests ADD COLUMN arguments_digest TEXT NOT NULL DEFAULT '';
ALTER TABLE approval_requests ADD COLUMN policy_version INTEGER NOT NULL DEFAULT 0;
ALTER TABLE approval_requests ADD COLUMN client_auth_version INTEGER NOT NULL DEFAULT 0;
ALTER TABLE approval_requests ADD COLUMN reviewed_at INTEGER;

CREATE INDEX IF NOT EXISTS idx_approval_client_status ON approval_requests(client_id,status);

-- Legacy pending requests carry no binding and can never be verified: fail
-- closed instead of leaving an unverifiable write executable forever.
UPDATE approval_requests
SET status='denied', result_json='{"reason":"unbound_legacy_request"}'
WHERE status='pending' AND arguments_digest='';
