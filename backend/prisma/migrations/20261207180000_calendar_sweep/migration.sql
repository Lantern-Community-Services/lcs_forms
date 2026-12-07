BEGIN TRY

BEGIN TRAN;

-- AlterTable
ALTER TABLE [dbo].[User] ADD [calendarSweepAt] DATETIME2;

-- Everyone who has already turned "Add to my Outlook" off ("None for me") gets their Outlook
-- cleaned up once, for what was left there when they did (services/outlookSync.ts sweepOutlook).
-- EXEC, so the batch compiles before the new column exists.
EXEC('UPDATE u SET u.[calendarSweepAt] = SYSUTCDATETIME() FROM [dbo].[User] u WHERE u.[calendarSyncSetAt] IS NOT NULL AND u.[calendarSyncEverySite] = 0 AND NOT EXISTS (SELECT 1 FROM [dbo].[CalendarFollow] f WHERE f.[userId] = u.[id])');

COMMIT TRAN;

END TRY
BEGIN CATCH

IF @@TRANCOUNT > 0
BEGIN
    ROLLBACK TRAN;
END;
THROW

END CATCH
