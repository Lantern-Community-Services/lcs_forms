BEGIN TRY

BEGIN TRAN;

-- CreateTable
CREATE TABLE [dbo].[ApplicantMember] (
    [id] NVARCHAR(64) NOT NULL,
    [applicantId] NVARCHAR(64) NOT NULL,
    [firstName] NVARCHAR(255) NOT NULL,
    [lastName] NVARCHAR(255) NOT NULL CONSTRAINT [ApplicantMember_lastName_df] DEFAULT '',
    [dateOfBirth] DATE,
    [relation] NVARCHAR(80) NOT NULL,
    [tenantId] NVARCHAR(64),
    [sortOrder] INT NOT NULL CONSTRAINT [ApplicantMember_sortOrder_df] DEFAULT 0,
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [ApplicantMember_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT [ApplicantMember_pkey] PRIMARY KEY CLUSTERED ([id])
);

-- CreateIndex
CREATE NONCLUSTERED INDEX [ApplicantMember_applicantId_idx] ON [dbo].[ApplicantMember]([applicantId]);

-- AddForeignKey
ALTER TABLE [dbo].[ApplicantMember] ADD CONSTRAINT [ApplicantMember_applicantId_fkey] FOREIGN KEY ([applicantId]) REFERENCES [dbo].[Applicant]([id]) ON DELETE CASCADE ON UPDATE CASCADE;

COMMIT TRAN;

END TRY
BEGIN CATCH

IF @@TRANCOUNT > 0
BEGIN
    ROLLBACK TRAN;
END;
THROW

END CATCH

