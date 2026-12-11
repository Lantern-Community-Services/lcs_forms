BEGIN TRY

BEGIN TRAN;

-- AlterTable
ALTER TABLE [dbo].[Applicant] ADD [documentStatus] NVARCHAR(max);

-- CreateTable
CREATE TABLE [dbo].[ApplicantDocument] (
    [id] NVARCHAR(64) NOT NULL,
    [applicantId] NVARCHAR(64) NOT NULL,
    [item] NVARCHAR(40) NOT NULL,
    [name] NVARCHAR(255) NOT NULL,
    [mime] NVARCHAR(255) NOT NULL,
    [size] INT NOT NULL,
    [data] VARBINARY(max),
    [storageKey] NVARCHAR(512),
    [createdById] NVARCHAR(64),
    [createdByName] NVARCHAR(255) NOT NULL,
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [ApplicantDocument_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    [removedAt] DATETIME2,
    [removedById] NVARCHAR(64),
    [removedByName] NVARCHAR(255),
    CONSTRAINT [ApplicantDocument_pkey] PRIMARY KEY CLUSTERED ([id])
);

-- CreateIndex
CREATE NONCLUSTERED INDEX [ApplicantDocument_applicantId_removedAt_idx] ON [dbo].[ApplicantDocument]([applicantId], [removedAt]);

-- AddForeignKey
ALTER TABLE [dbo].[ApplicantDocument] ADD CONSTRAINT [ApplicantDocument_applicantId_fkey] FOREIGN KEY ([applicantId]) REFERENCES [dbo].[Applicant]([id]) ON DELETE CASCADE ON UPDATE CASCADE;

COMMIT TRAN;

END TRY
BEGIN CATCH

IF @@TRANCOUNT > 0
BEGIN
    ROLLBACK TRAN;
END;
THROW

END CATCH

