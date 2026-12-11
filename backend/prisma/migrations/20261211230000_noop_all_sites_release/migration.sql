-- No schema change.
--
-- 2026-12-11: the All my sites toggle went to prod on its own, built from prod's code
-- with the applicant work held back. The deploy waits for the database's newest migration
-- (by name) to equal the newest in the commit, and Azure dev already had the newer-named
-- applicant migrations, so that release could never pass there. This marker is newer than
-- all of them and ships in both the release and dev, so every deploy agrees on it.
DECLARE @noop INT;
