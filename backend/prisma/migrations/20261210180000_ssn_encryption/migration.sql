BEGIN TRY

BEGIN TRAN;

-- AlterTable
ALTER TABLE [dbo].[TenantProfile] ALTER COLUMN [ssn] NVARCHAR(200) NULL;
ALTER TABLE [dbo].[TenantProfile] ADD [ssnLast4] NVARCHAR(4);

-- The last four of the numbers already on file, for the masked "•••-••-1234". The numbers
-- themselves are encrypted when the API starts with SSN_ENCRYPTION_KEY (services/ssnCrypto.ts).
-- EXEC, so the batch compiles before the new column exists.
EXEC('UPDATE [dbo].[TenantProfile] SET [ssnLast4] = RIGHT([ssn], 4) WHERE [ssn] IS NOT NULL');

COMMIT TRAN;

END TRY
BEGIN CATCH

IF @@TRANCOUNT > 0
BEGIN
    ROLLBACK TRAN;
END;
THROW

END CATCH
