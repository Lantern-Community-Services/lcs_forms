-- No schema change.
--
-- 2026-12-15: the Dependabot patch bumps went to prod on their own, built from prod's code
-- with the shelter, intake and applicant work held back. The deploy waits for the database's
-- newest migration (by name) to equal the newest in the commit, and Azure dev already had
-- 20261212150000_applicant_ssn, so a release from prod's code could never pass there. This
-- marker is newer than all of them and ships in both the release and dev.
DECLARE @noop INT;
