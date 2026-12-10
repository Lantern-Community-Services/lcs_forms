BEGIN TRY

BEGIN TRAN;

-- Everyone the app may have written quiet copies for gets their Outlook cleaned up once, so the
-- copies left there without the app's tag (Exchange answering 409 after making one, so the app
-- wrote another) come out now that the clean-up knows them (services/outlookSync.ts sweepOutlook).
-- Those with no Microsoft sign-in kept wait for their next one; at most 20 are done a run.
-- Data only: no schema change.
UPDATE u SET u.[calendarSweepAt] = SYSUTCDATETIME()
FROM [dbo].[User] u
WHERE u.[calendarSweepAt] IS NULL
  AND (u.[calendarSyncSetAt] IS NOT NULL OR EXISTS (SELECT 1 FROM [dbo].[CalendarCopy] c WHERE c.[userId] = u.[id]));

COMMIT TRAN;

END TRY
BEGIN CATCH

IF @@TRANCOUNT > 0
BEGIN
    ROLLBACK TRAN;
END;
THROW

END CATCH
