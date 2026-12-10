BEGIN TRY

BEGIN TRAN;

-- AlterTable
ALTER TABLE [dbo].[Tenant] ADD [caresId] NVARCHAR(20);

-- AlterTable
ALTER TABLE [dbo].[TenantProfile] ADD [intake] NVARCHAR(max),
[intakeSensitive] NVARCHAR(max);

-- AlterTable
ALTER TABLE [dbo].[User] ADD [sensitiveInfoAccess] BIT NOT NULL CONSTRAINT [User_sensitiveInfoAccess_df] DEFAULT 0;

-- CreateIndex
CREATE NONCLUSTERED INDEX [Tenant_caresId_idx] ON [dbo].[Tenant]([caresId]);

COMMIT TRAN;

END TRY
BEGIN CATCH

IF @@TRANCOUNT > 0
BEGIN
    ROLLBACK TRAN;
END;
THROW

END CATCH

