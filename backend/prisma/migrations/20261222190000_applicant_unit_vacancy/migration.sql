BEGIN TRY

BEGIN TRAN;

-- AlterTable
ALTER TABLE [dbo].[Applicant] ADD [unitId] NVARCHAR(64);

-- AlterTable
ALTER TABLE [dbo].[Unit] ADD [readyOn] DATE,
[vacancyNotes] NVARCHAR(1000),
[vacancyRemindedAt] DATETIME2,
[vacancyStatus] NVARCHAR(60),
[vacancyUpdatedAt] DATETIME2,
[vacancyUpdatedByName] NVARCHAR(255);

-- CreateIndex
CREATE NONCLUSTERED INDEX [Applicant_unitId_idx] ON [dbo].[Applicant]([unitId]);

-- AddForeignKey
ALTER TABLE [dbo].[Applicant] ADD CONSTRAINT [Applicant_unitId_fkey] FOREIGN KEY ([unitId]) REFERENCES [dbo].[Unit]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- The stages are the referral statuses now. Found eligible: by what they were waiting on,
-- else still trying to reach them. Being reviewed: eligibility isn't decided, so referred.
-- The history (ApplicantStep) keeps the stages as they were.
UPDATE [dbo].[Applicant] SET [stage] = CASE [waitingOn] WHEN 'documents' THEN 'pending_documents' WHEN 'funder' THEN 'pending_funder' ELSE 'contacting' END WHERE [stage] = 'eligible';
UPDATE [dbo].[Applicant] SET [stage] = 'referred' WHERE [stage] = 'eligibility_review';
UPDATE [dbo].[Applicant] SET [waitingOn] = NULL, [waitingSince] = NULL WHERE [waitingOn] IS NOT NULL OR [waitingSince] IS NOT NULL;

COMMIT TRAN;

END TRY
BEGIN CATCH

IF @@TRANCOUNT > 0
BEGIN
    ROLLBACK TRAN;
END;
THROW

END CATCH
