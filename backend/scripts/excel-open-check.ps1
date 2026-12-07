# Opens every .xlsx in a folder in Excel (hidden) and reports any that Excel
# had to repair. Pairs with scripts/excel-export-check.ts; needs Excel installed.
#
#   powershell -NoProfile -File scripts/excel-open-check.ps1 <folder>
#
# A file Excel can't open cleanly either fails to open or opens as a repaired
# copy ("<name> [Repaired]" in its window caption, or a different name).
param([Parameter(Mandatory = $true)][string]$Folder)

$excel = New-Object -ComObject Excel.Application
$excel.Visible = $false
$excel.DisplayAlerts = $false
$bad = 0
try {
  foreach ($f in Get-ChildItem -Path $Folder -Filter *.xlsx) {
    try {
      # UpdateLinks 0, ReadOnly, ... CorruptLoad 0 (normal: no repair attempted unless needed).
      $wb = $excel.Workbooks.Open($f.FullName, 0, $true)
      $caption = $wb.Windows.Item(1).Caption
      $sheets = @($wb.Worksheets | ForEach-Object { $_.Name }) -join ", "
      $tables = @($wb.Worksheets | ForEach-Object { $_.ListObjects | ForEach-Object { $_.Name } }) -join ", "
      if ($caption -match "Repaired" -or $wb.Name -ne $f.Name) {
        $bad++
        Write-Output "REPAIRED  $($f.Name)  (opened as '$($wb.Name)', caption '$caption')"
      } else {
        Write-Output "OK        $($f.Name)  sheets: $sheets  tables: $tables"
      }
      $wb.Close($false)
    } catch {
      $bad++
      Write-Output "FAILED    $($f.Name)  $($_.Exception.Message)"
    }
  }
} finally {
  $excel.Quit()
  [void][System.Runtime.InteropServices.Marshal]::ReleaseComObject($excel)
}
if ($bad) { Write-Output "$bad file(s) needed repair or wouldn't open."; exit 1 }
Write-Output "Every file opened cleanly."
