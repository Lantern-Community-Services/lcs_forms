BEGIN TRY

BEGIN TRAN;

-- CreateTable
CREATE TABLE [dbo].[FormEntryResident] (
    [entryId] NVARCHAR(64) NOT NULL,
    [tenantId] NVARCHAR(64) NOT NULL,
    CONSTRAINT [FormEntryResident_pkey] PRIMARY KEY CLUSTERED ([entryId],[tenantId])
);

-- CreateIndex
CREATE NONCLUSTERED INDEX [FormEntryResident_tenantId_idx] ON [dbo].[FormEntryResident]([tenantId]);

-- AddForeignKey
ALTER TABLE [dbo].[FormEntryResident] ADD CONSTRAINT [FormEntryResident_entryId_fkey] FOREIGN KEY ([entryId]) REFERENCES [dbo].[FormEntry]([id]) ON DELETE CASCADE ON UPDATE CASCADE;

COMMIT TRAN;

END TRY
BEGIN CATCH

IF @@TRANCOUNT > 0
BEGIN
    ROLLBACK TRAN;
END;
THROW

END CATCH
