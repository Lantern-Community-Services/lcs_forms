BEGIN TRY

BEGIN TRAN;

-- AlterTable
ALTER TABLE [dbo].[CalendarEvent] ADD [privateToId] NVARCHAR(64),
[sourceField] NVARCHAR(160);

-- CreateIndex
CREATE NONCLUSTERED INDEX [CalendarEvent_privateToId_startDate_idx] ON [dbo].[CalendarEvent]([privateToId], [startDate]);

COMMIT TRAN;

END TRY
BEGIN CATCH

IF @@TRANCOUNT > 0
BEGIN
    ROLLBACK TRAN;
END;
THROW

END CATCH
