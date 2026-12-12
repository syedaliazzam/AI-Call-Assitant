-- ADR-0188: web searches each user's live answers ran each day, for the per-user daily search cap. Additive only
-- (ADR-0050): one column with default 0, so every existing row reads 0 and older code keeps working.
ALTER TABLE "usage_day" ADD COLUMN "search_requests" integer DEFAULT 0 NOT NULL;
