$base = "http://localhost:5000/api"
$json = "application/json"
$AH = @{ Authorization = "Bearer $atoken" }

# Runs a call and returns its status, plus the message and code of an error answer
function Try-Call([scriptblock]$call) {
  try { $r = & $call; return [pscustomobject]@{ Status = 200; Body = $r; Message = ""; Code = "" } }
  catch {
    $msg = ""; $code = ""
    try { $e = $_.ErrorDetails.Message | ConvertFrom-Json; $msg = $e.message; $code = $e.code } catch {}
    return [pscustomobject]@{ Status = $_.Exception.Response.StatusCode.value__; Body = $null; Message = $msg; Code = $code }
  }
}

function Login($email, $pw) {
  Invoke-RestMethod -Method Post -Uri "$base/auth/login" -ContentType $json -Body (@{ email = $email; password = $pw } | ConvertTo-Json)
}
function New-Doc($email, $pw) {
  $b = @{ name = "Dr. Temp Password"; email = $email; password = $pw; specialization = "Test"; phone = "9000000002"; consultationFee = 100 } | ConvertTo-Json
  Invoke-RestMethod -Method Post -Uri "$base/doctors" -Headers $AH -ContentType $json -Body $b
}
function Change($headers, $cur, $new) {
  Invoke-RestMethod -Method Post -Uri "$base/auth/change-password" -Headers $headers -ContentType $json -Body (@{ currentPassword = $cur; newPassword = $new } | ConvertTo-Json)
}

$stamp = Get-Date -Format "HHmmss"
$email = "pw.$stamp@vermahospital.test"
$temp = "TempPass2026x"
$mine = "MyNewSecret2026"

"1a. too short (expect 400): " + (Try-Call { New-Doc $email "Ab1" }).Status
"1b. no number (expect 400): " + (Try-Call { New-Doc $email "OnlyLettersHere" }).Status
"1c. common password (expect 400): " + (Try-Call { New-Doc $email "Password123" }).Status
$bad = "xx" + $email.Split("@")[0] + "99"
"1d. password contains the email name (expect 400): " + (Try-Call { New-Doc $email $bad }).Status

$nd = New-Doc $email $temp
"2. doctor created with a temporary password (expect True): " + [bool]$nd._id

$first = Login $email $temp
"3. first login says a change is required (expect True): " + $first.user.mustChangePassword
$T1 = @{ Authorization = "Bearer $($first.token)" }

$blocked = Try-Call { Invoke-RestMethod -Uri "$base/patients?limit=1" -Headers $T1 }
"4. other APIs blocked until the password changes (expect 403 PASSWORD_CHANGE_REQUIRED): $($blocked.Status) $($blocked.Code)"
"5. /me still works (expect 200): " + (Try-Call { Invoke-RestMethod -Uri "$base/auth/me" -Headers $T1 }).Status

"6a. wrong current password (expect 400): " + (Try-Call { Change $T1 "WrongCurrent123" $mine }).Status
"6b. new password too weak (expect 400): " + (Try-Call { Change $T1 $temp "short1" }).Status
"6c. new password same as current (expect 400): " + (Try-Call { Change $T1 $temp $temp }).Status

$done = Change $T1 $temp $mine
"7. password changed, flag cleared (expect False): " + $done.user.mustChangePassword
$T2 = @{ Authorization = "Bearer $($done.token)" }

"8a. the old session has ended (expect 401): " + (Try-Call { Invoke-RestMethod -Uri "$base/auth/me" -Headers $T1 }).Status
"8b. the new session works and the block is gone (expect 200): " + (Try-Call { Invoke-RestMethod -Uri "$base/patients?limit=1" -Headers $T2 }).Status
"9a. login with the old password (expect 401): " + (Try-Call { Login $email $temp }).Status
"9b. login with the new password (expect 200): " + (Try-Call { Login $email $mine }).Status

# Lockout. Four wrong attempts, then the right password still works and resets the counter
for ($i = 1; $i -le 4; $i++) { $pw = "WrongPass$($i)x1"; $null = Try-Call { Login $email $pw } }
"10. four wrong attempts, then the right password (expect 200): " + (Try-Call { Login $email $mine }).Status

$unknown = Try-Call { Login "nobody.$stamp@vermahospital.test" "WrongPass0x1" }
$wrong1 = Try-Call { Login $email "WrongPass0x1" }

for ($i = 1; $i -le 5; $i++) { $pw = "WrongPass$($i)x2"; $null = Try-Call { Login $email $pw } }
$locked = Try-Call { Login $email $mine }
"11. after repeated wrong attempts even the right password is refused (expect 401): $($locked.Status)"
$same = ($unknown.Message -eq $wrong1.Message) -and ($wrong1.Message -eq $locked.Message)
"12. unknown email, wrong password and locked account give the same message (expect True): $same"

try { Invoke-RestMethod -Method Delete -Uri "$base/doctors/$($nd._id)" -Headers $AH | Out-Null } catch {}
"Cleanup done"