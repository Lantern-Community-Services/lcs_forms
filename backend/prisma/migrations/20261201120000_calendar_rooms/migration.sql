BEGIN TRY

BEGIN TRAN;

-- AlterTable
ALTER TABLE [dbo].[CalendarEvent] ADD [roomId] NVARCHAR(64);

-- CreateTable
CREATE TABLE [dbo].[CalendarRoom] (
    [id] NVARCHAR(64) NOT NULL,
    [siteId] NVARCHAR(64) NOT NULL,
    [name] NVARCHAR(120) NOT NULL,
    [sortOrder] INT NOT NULL CONSTRAINT [CalendarRoom_sortOrder_df] DEFAULT 0,
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [CalendarRoom_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    [updatedAt] DATETIME2 NOT NULL,
    CONSTRAINT [CalendarRoom_pkey] PRIMARY KEY CLUSTERED ([id])
);

-- CreateIndex
CREATE NONCLUSTERED INDEX [CalendarRoom_siteId_idx] ON [dbo].[CalendarRoom]([siteId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [CalendarEvent_roomId_idx] ON [dbo].[CalendarEvent]([roomId]);

-- AddForeignKey
ALTER TABLE [dbo].[CalendarEvent] ADD CONSTRAINT [CalendarEvent_roomId_fkey] FOREIGN KEY ([roomId]) REFERENCES [dbo].[CalendarRoom]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[CalendarRoom] ADD CONSTRAINT [CalendarRoom_siteId_fkey] FOREIGN KEY ([siteId]) REFERENCES [dbo].[Site]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- Seed: the Main Office's two conference rooms (when the Main Office exists).
INSERT INTO [dbo].[CalendarRoom] ([id], [siteId], [name], [sortOrder], [updatedAt])
SELECT LOWER(REPLACE(CONVERT(NVARCHAR(36), NEWID()), '-', '')), s.[id], r.[name], r.[sortOrder], CURRENT_TIMESTAMP
FROM [dbo].[Site] s
CROSS JOIN (VALUES (N'Small conference room', 0), (N'Large conference room', 1)) AS r([name], [sortOrder])
WHERE s.[code] = N'main-office';

COMMIT TRAN;

END TRY
BEGIN CATCH

IF @@TRANCOUNT > 0
BEGIN
    ROLLBACK TRAN;
END;
THROW

END CATCH

