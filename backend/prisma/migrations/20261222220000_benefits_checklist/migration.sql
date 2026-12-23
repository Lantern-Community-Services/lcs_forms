BEGIN TRY

BEGIN TRAN;

-- The checklist (services/checklist.ts) has no Housing Assessment any more: nobody is owed one.
-- Done ones stay on the resident's record.
UPDATE [dbo].[TenantTask] SET [status] = 'cancelled', [updatedAt] = SYSUTCDATETIME()
WHERE [key] = 'housing_assessment' AND [status] = 'open';

-- Benefits: within 30 days of moving in, then every 90 days. People already living in a unit get the
-- next check due counting from their move-in, so nobody starts with overdue ones (as tasksForStay does).
DECLARE @today DATE = CAST(SYSUTCDATETIME() AT TIME ZONE 'UTC' AT TIME ZONE 'Eastern Standard Time' AS DATE);

WITH [living] AS (
    SELECT s.[id] AS [stayId], s.[tenantId], s.[siteId], s.[moveInDate],
        ROW_NUMBER() OVER (PARTITION BY s.[tenantId] ORDER BY s.[moveInDate] DESC, s.[createdAt] DESC) AS [n]
    FROM [dbo].[Stay] s
    JOIN [dbo].[Tenant] t ON t.[id] = s.[tenantId]
    WHERE s.[endKind] IS NULL AND t.[status] = 'active' AND t.[movedIn] = 1
)
INSERT INTO [dbo].[TenantTask] ([id], [tenantId], [siteId], [stayId], [key], [label], [dueOn], [status], [createdAt], [updatedAt])
SELECT LOWER(REPLACE(CONVERT(NVARCHAR(36), NEWID()), '-', '')), l.[tenantId], l.[siteId], l.[stayId], d.[key], d.[label], d.[dueOn], 'open', SYSUTCDATETIME(), SYSUTCDATETIME()
FROM [living] l
CROSS APPLY (VALUES
    -- Moved in less than 30 days ago: the first Benefits is still ahead.
    ('benefits', 'Benefits', DATEADD(DAY, 30, l.[moveInDate])),
    ('benefits_check', 'Benefits Check', DATEADD(DAY,
        90 * CASE WHEN DATEDIFF(DAY, l.[moveInDate], @today) <= 90 THEN 1 ELSE CEILING(DATEDIFF(DAY, l.[moveInDate], @today) / 90.0) END,
        l.[moveInDate]))
) d ([key], [label], [dueOn])
WHERE l.[n] = 1 AND d.[dueOn] >= @today
    AND NOT EXISTS (SELECT 1 FROM [dbo].[TenantTask] x WHERE x.[tenantId] = l.[tenantId] AND x.[key] = d.[key]);

COMMIT TRAN;

END TRY
BEGIN CATCH

IF @@TRANCOUNT > 0
BEGIN
    ROLLBACK TRAN;
END;
THROW

END CATCH
