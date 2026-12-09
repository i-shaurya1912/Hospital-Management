$base = "http://localhost:5000/api"
$json = "application/json"
$AH = @{ Authorization = "Bearer $atoken" }
$PH = @{ Authorization = "Bearer $ptoken" }
$uploadDir = Join-Path $PSScriptRoot "uploads"
$tmp = Join-Path ([System.IO.Path]::GetTempPath()) "vh-records-test"
New-Item -ItemType Directory -Force $tmp | Out-Null

function Get-Status([scriptblock]$call) {
  try { & $call | Out-Null; return 200 } catch { return $_.Exception.Response.StatusCode.value__ }
}

# Upload with curl.exe, returns Status and Body
function Upload($token, $path, $fields, $name = "", $type = "application/pdf") {
  $fileArg = "file=@$path;type=$type"
  if ($name) { $fileArg = "file=@$path;filename=$name;type=$type" }
  $curlArgs = @("-s", "-X", "POST", "$base/medical-records", "-H", "Authorization: Bearer $token", "-F", $fileArg)
  foreach ($key in $fields.Keys) { $curlArgs += @("-F", "$key=$($fields[$key])") }
  $lines = @(& curl.exe @curlArgs -w "`n%{http_code}")
  $body = if ($lines.Count -gt 1) { $lines[0..($lines.Count - 2)] -join "`n" } else { "" }
  [pscustomobject]@{ Status = [int]$lines[-1]; Body = $body }
}

# Download with curl.exe, returns "status content-type"
function Get-File($token, $id) {
  $out = Join-Path ([System.IO.Path]::GetTempPath()) "vh-download.bin"
  & curl.exe -s -o $out -w "%{http_code} %{content_type}" -H "Authorization: Bearer $token" "$base/medical-records/$id/file"
}

# Test files
$pdf = Join-Path $tmp "report.pdf"
[System.IO.File]::WriteAllBytes($pdf, [System.Text.Encoding]::ASCII.GetBytes("%PDF-1.4`n1 0 obj<<>>endobj`n%%EOF"))
$png = Join-Path $tmp "scan.png"
[System.IO.File]::WriteAllBytes($png, [byte[]](0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0, 0, 0, 0))
$exe = Join-Path $tmp "virus.exe"
[System.IO.File]::WriteAllBytes($exe, [System.Text.Encoding]::ASCII.GetBytes("MZ fake program"))
$txt = Join-Path $tmp "notes.txt"
Set-Content $txt "just text"
$big = Join-Path $tmp "big.pdf"
$bytes = New-Object byte[] (10MB + 1024)
[Array]::Copy([System.Text.Encoding]::ASCII.GetBytes("%PDF-"), $bytes, 5)
[System.IO.File]::WriteAllBytes($big, $bytes)

$otherPatient = ((Invoke-RestMethod -Uri "$base/patients?limit=50" -Headers $AH).patients | Where-Object { $_._id -ne $patientId } | Select-Object -First 1)._id
if (-not $otherPatient) { Write-Host "Need at least 2 patients in the database" -ForegroundColor Red; return }

$before = @(Get-ChildItem $uploadDir -File | Where-Object { $_.Name -ne ".gitkeep" }).Count
$made = @()

$up = Upload $atoken $pdf @{ patient = $patientId; title = "TEST Blood report"; description = "Routine" } "report.pdf"
"1. admin uploads a PDF (expect 201): $($up.Status)"
if ($up.Status -ne 201) { Write-Host "Upload failed, stopping. Response: $($up.Body)" -ForegroundColor Red; return }
$r1 = $up.Body | ConvertFrom-Json
$made += $r1._id
"2. response hides the disk name (expect False / False): $([bool]$r1.storedName) / $([bool]$r1.filePath)"

"3. .exe renamed to report.pdf (expect 400): " + (Upload $atoken $exe @{ patient = $patientId; title = "TEST disguised" } "report.pdf").Status
"4. .txt file (expect 400): " + (Upload $atoken $txt @{ patient = $patientId; title = "TEST text" } "notes.txt" "text/plain").Status
"5. file over 10 MB (expect 400): " + (Upload $atoken $big @{ patient = $patientId; title = "TEST big" } "big.pdf").Status
"6. missing title (expect 400): " + (Upload $atoken $pdf @{ patient = $patientId } "report.pdf").Status
"7. patient uploads (expect 403): " + (Upload $ptoken $pdf @{ patient = $patientId; title = "TEST patient upload" } "report.pdf").Status
"8. no token (expect 401): " + (Upload "" $pdf @{ patient = $patientId; title = "TEST anon" } "report.pdf").Status

$pl = Invoke-RestMethod -Uri "$base/medical-records" -Headers $PH
"9. patient sees own record (expect True): " + [bool]($pl.records | Where-Object { $_._id -eq $r1._id })
"10. patient opens own file (expect 200 application/pdf): " + (Get-File $ptoken $r1._id)
"11. admin opens it too (expect 200 application/pdf): " + (Get-File $atoken $r1._id)

$o = Upload $atoken $png @{ patient = $otherPatient; title = "TEST other patient" } "scan.png" "image/png"
$r2 = $o.Body | ConvertFrom-Json
$made += $r2._id
"12a. admin uploads a PNG for another patient (expect 201): $($o.Status)"
"12b. patient opens another patient's file (expect 403): " + ((Get-File $ptoken $r2._id) -split " ")[0]
"12c. patient asks for another patient's list (expect 403): " + (Get-Status { Invoke-RestMethod -Uri "$base/medical-records?patient=$otherPatient" -Headers $PH })

# A doctor with no appointment with this patient
$stamp = Get-Date -Format "HHmmss"
$tdEmail = "records.$stamp@vermahospital.test"
$tdPass = "DoctorPass2026"
$td = Invoke-RestMethod -Method Post -Uri "$base/doctors" -Headers $AH -ContentType $json -Body (@{ name = "Dr. Temp Records"; email = $tdEmail; password = $tdPass; specialization = "Test"; phone = "9000000000"; consultationFee = 100 } | ConvertTo-Json)
$tdLogin = Invoke-RestMethod -Method Post -Uri "$base/auth/login" -ContentType $json -Body (@{ email = $tdEmail; password = $tdPass } | ConvertTo-Json)
$TH = @{ Authorization = "Bearer $($tdLogin.token)" }

"13a. unrelated doctor lists the patient's records (expect 403): " + (Get-Status { Invoke-RestMethod -Uri "$base/medical-records?patient=$patientId" -Headers $TH })
"13b. unrelated doctor opens the file (expect 403): " + ((Get-File $tdLogin.token $r1._id) -split " ")[0]
"13c. unrelated doctor uploads (expect 403): " + (Upload $tdLogin.token $pdf @{ patient = $patientId; title = "TEST sneaky" } "report.pdf").Status

$date = (Get-Date).AddDays((Get-Random -Minimum 10 -Maximum 80)).ToString("yyyy-MM-dd", [Globalization.CultureInfo]::InvariantCulture)
$apt = Invoke-RestMethod -Method Post -Uri "$base/appointments" -Headers $PH -ContentType $json -Body (@{ doctor = $td._id; date = $date; timeSlot = "09:00 AM"; reason = "Records test" } | ConvertTo-Json)

$dl = Invoke-RestMethod -Uri "$base/medical-records?patient=$patientId" -Headers $TH
"14a. after booking, doctor sees the record (expect True): " + [bool]($dl.records | Where-Object { $_._id -eq $r1._id })
"14b. doctor opens the file (expect 200 application/pdf): " + (Get-File $tdLogin.token $r1._id)
$du = Upload $tdLogin.token $png @{ patient = $patientId; title = "TEST by doctor" } "scan.png" "image/png"
"14c. doctor uploads (expect 201): $($du.Status)"
$r3 = $du.Body | ConvertFrom-Json
$made += $r3._id
"14d. doctor deletes the record someone else uploaded (expect 403): " + (Get-Status { Invoke-RestMethod -Method Delete -Uri "$base/medical-records/$($r1._id)" -Headers $TH })
"14e. doctor deletes his own upload (expect 200): " + (Get-Status { Invoke-RestMethod -Method Delete -Uri "$base/medical-records/$($r3._id)" -Headers $TH })

Invoke-RestMethod -Method Put -Uri "$base/appointments/$($apt._id)" -Headers $PH -ContentType $json -Body '{"status":"cancelled"}' | Out-Null
"15. appointment cancelled, doctor access is gone (expect 403): " + (Get-Status { Invoke-RestMethod -Uri "$base/medical-records?patient=$patientId" -Headers $TH })

$l = Invoke-RestMethod -Uri "$base/medical-records?limit=2" -Headers $AH
"16. admin list: total=$($l.total) rows=$($l.records.Count) pages=$($l.pages)"

$sample = Get-ChildItem $uploadDir -File | Where-Object { $_.Name -ne ".gitkeep" } | Select-Object -First 1
if ($sample) {
  "17. /uploads is no longer public (expect 404): " + (Get-Status { Invoke-WebRequest -Uri "http://localhost:5000/uploads/$($sample.Name)" -UseBasicParsing })
}

# Cleanup
foreach ($id in $made) { try { Invoke-RestMethod -Method Delete -Uri "$base/medical-records/$id" -Headers $AH | Out-Null } catch {} }
try { Invoke-RestMethod -Method Delete -Uri "$base/doctors/$($td._id)" -Headers $AH | Out-Null } catch {}
Start-Sleep -Milliseconds 500
$after = @(Get-ChildItem $uploadDir -File | Where-Object { $_.Name -ne ".gitkeep" }).Count
"18. no files left behind, even from rejected uploads (expect True): $($before -eq $after)  (before=$before, after=$after)"

Remove-Item $tmp -Recurse -Force -ErrorAction SilentlyContinue

"19. audit trail, latest file views:"
Select-String -Path (Join-Path $PSScriptRoot "logs\combined.log") -Pattern "Record FILE VIEWED" | Select-Object -Last 2 | ForEach-Object { "   " + $_.Line.Substring(0, [Math]::Min(170, $_.Line.Length)) }