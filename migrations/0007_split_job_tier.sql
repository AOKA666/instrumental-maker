-- The entitlement actually reserved when a cloud job was created (tierFor,
-- which reads the account's real subscription; pack purchases would extend
-- tierFor and this store sells none). trial_task settlement records access
-- free/paid from this, never inferred from the lane or the page.
ALTER TABLE shipsite_split_jobs ADD COLUMN tier TEXT;
