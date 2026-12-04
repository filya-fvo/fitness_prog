ALTER TABLE programs ADD COLUMN IF NOT EXISTS share_token uuid;
CREATE UNIQUE INDEX IF NOT EXISTS uq_programs_share_token ON programs (share_token) WHERE share_token IS NOT NULL;
