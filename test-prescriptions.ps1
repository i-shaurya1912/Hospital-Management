$base = "http://localhost:5000/api"
$json = "application/json"
$AH = @{ Authorization = "Bearer $atoken" }
$PH = @{ Authorization = "Bearer $ptoken" }
$DH = @{ Authorization = "Bearer $doctoken" }

function Get-Status([scriptblock]$call) {
  try { & $call | Out-Null; return 200 } catch { return $_.Exception.Response.StatusCode.value__ }
}

function New-Rx($headers, $who, $meds, $extra = @{}) {
  $b = @{ patient = $who; diagnosis = "TEST Viral fever"; medicines = $meds } + $extra
  Invoke-RestMethod -Method Post -Uri "$base/prescriptions" -Headers $headers -ContentType $json -Body ($b | ConvertTo-Json -Depth 6)
}

$med = @{ name = "TEST Paracetamol"; dosage = "500 mg"; frequency = "Twice a day"; duration = "5 days" }
$one = @(, $med)

# A temporary doctor who has no appointment with the patient yet
$stamp = Get-Date -Format "HHmmss"
$tdEmail = "rx.$stamp@vermahospital.test"
$tdPass = "DoctorPass2026"
$td = Invoke-RestMethod -Method Post -Uri "$base/doctors" -Headers $AH -ContentType $json -Body (@{ name = "Dr. Temp Rx"; email = $tdEmail; password = $tdPass; specialization = "Test"; phone = "9000000001"; consultationFee = 100 } | ConvertTo-Json)
$tdLogin = Invoke-RestMethod -Method Post -Uri "$base/auth/login" -ContentType $json -Body (@{ email = $tdEmail; password = $tdPass } | ConvertTo-Json)
$TH = @{ Authorization = "Bearer $($tdLogin.token)" }

"1. doctor with no appointment writes one (expect 403): " + (Get-Status { New-Rx $TH $patientId $one })

$date = (Get-Date).AddDays((Get-Random -Minimum 10 -Maximum 80)).ToString("yyyy-MM-dd", [Globalization.CultureInfo]::InvariantCulture)
$apt = Invoke-RestMethod -Method Post -Uri "$base/appointments" -Headers $PH -ContentType $json -Body (@{ doctor = $td._id; date = $date; timeSlot = "09:00 AM"; reason = "Prescription test" } | ConvertTo-Json)

$rx = New-Rx $TH $patientId $one @{ doctor = $doctorId }
"2. after booking, doctor writes one (expect a new id): " + [bool]$rx._id
"3. forged doctor in the body ignored (expect True): " + ($rx.doctor -eq $td._id)

"4a. patient writes one (expect 403): " + (Get-Status { New-Rx $PH $patientId $one })
"4b. admin writes one (expect 403): " + (Get-Status { New-Rx $AH $patientId $one })
"5a. empty medicines (expect 400): " + (Get-Status { New-Rx $TH $patientId @() })
"5b. medicine without dosage (expect 400): " + (Get-Status { New-Rx $TH $patientId @(, @{ name = "TEST X"; frequency = "Daily"; duration = "3 days" }) })
"5c. 21 medicines (expect 400): " + (Get-Status { New-Rx $TH $patientId (1..21 | ForEach-Object { $med }) })
"5d. very long medicine name (expect 400): " + (Get-Status { New-Rx $TH $patientId @(, @{ name = ("x" * 101); dosage = "1"; frequency = "1"; duration = "1" }) })
"5e. bad appointment id (expect 400): " + (Get-Status { New-Rx $TH $patientId $one @{ appointment = "not-an-id" } })

$pl = Invoke-RestMethod -Uri "$base/prescriptions?limit=50" -Headers $PH
"6a. patient sees it with the doctor name (expect Dr. Temp Rx): " + (($pl.prescriptions | Where-Object { $_._id -eq $rx._id }).doctor.name)
"6b. patient sees only own prescriptions (expect 0): " + @($pl.prescriptions | Where-Object { $_.patient._id -ne $patientId }).Count

$ol = Invoke-RestMethod -Uri "$base/prescriptions?limit=50" -Headers $DH
"7a. another doctor does not see it (expect False): " + [bool]($ol.prescriptions | Where-Object { $_._id -eq $rx._id })
"7b. another doctor deletes it (expect 403): " + (Get-Status { Invoke-RestMethod -Method Delete -Uri "$base/prescriptions/$($rx._id)" -Headers $DH })
"7c. patient deletes it (expect 403): " + (Get-Status { Invoke-RestMethod -Method Delete -Uri "$base/prescriptions/$($rx._id)" -Headers $PH })

$n = Invoke-RestMethod -Uri "$base/notifications?limit=50" -Headers $PH
"8. patient notified (expect True): " + [bool]($n.notifications | Where-Object { $_.relatedId -eq $rx._id })

$rx2 = New-Rx $TH $patientId $one
$pg = Invoke-RestMethod -Uri "$base/prescriptions?limit=1" -Headers $AH
"9. admin pagination: total>=2 is $($pg.total -ge 2), rows=$($pg.prescriptions.Count), pages>=2 is $($pg.pages -ge 2)"

"10a. doctor deletes own within 24h (expect 200): " + (Get-Status { Invoke-RestMethod -Method Delete -Uri "$base/prescriptions/$($rx2._id)" -Headers $TH })
"10b. admin deletes another (expect 200): " + (Get-Status { Invoke-RestMethod -Method Delete -Uri "$base/prescriptions/$($rx._id)" -Headers $AH })

$n2 = Invoke-RestMethod -Uri "$base/notifications?limit=50" -Headers $PH
"11. its notification is gone too (expect True): " + (-not [bool]($n2.notifications | Where-Object { $_.relatedId -eq $rx._id }))

Invoke-RestMethod -Method Put -Uri "$base/appointments/$($apt._id)" -Headers $PH -ContentType $json -Body '{"status":"cancelled"}' | Out-Null
try { Invoke-RestMethod -Method Delete -Uri "$base/doctors/$($td._id)" -Headers $AH | Out-Null } catch {}
"Cleanup done"