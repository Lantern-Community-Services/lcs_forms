BEGIN TRY

BEGIN TRAN;

-- AlterTable
ALTER TABLE [dbo].[Applicant] ADD [caseLeadId] NVARCHAR(64),
[moveInPlanned] DATE,
[waitingOn] NVARCHAR(20),
[waitingSince] DATE;

-- AlterTable
ALTER TABLE [dbo].[ApplicantStep] ADD [detail] NVARCHAR(255),
[kind] NVARCHAR(20) NOT NULL CONSTRAINT [ApplicantStep_kind_df] DEFAULT 'stage';

-- CreateTable
CREATE TABLE [dbo].[ApplicantContact] (
    [id] NVARCHAR(64) NOT NULL,
    [applicantId] NVARCHAR(64) NOT NULL,
    [date] DATE NOT NULL,
    [method] NVARCHAR(40) NOT NULL,
    [result] NVARCHAR(40) NOT NULL,
    [note] NVARCHAR(2000),
    [byId] NVARCHAR(64),
    [byName] NVARCHAR(255) NOT NULL,
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [ApplicantContact_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT [ApplicantContact_pkey] PRIMARY KEY CLUSTERED ([id])
);

-- CreateIndex
CREATE NONCLUSTERED INDEX [ApplicantContact_applicantId_date_idx] ON [dbo].[ApplicantContact]([applicantId], [date]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [Applicant_caseLeadId_idx] ON [dbo].[Applicant]([caseLeadId]);

-- AddForeignKey
ALTER TABLE [dbo].[ApplicantContact] ADD CONSTRAINT [ApplicantContact_applicantId_fkey] FOREIGN KEY ([applicantId]) REFERENCES [dbo].[Applicant]([id]) ON DELETE CASCADE ON UPDATE CASCADE;

COMMIT TRAN;

END TRY
BEGIN CATCH

IF @@TRANCOUNT > 0
BEGIN
    ROLLBACK TRAN;
END;
THROW

END CATCH

