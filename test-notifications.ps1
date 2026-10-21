$base = "http://localhost:5000/api"
$json = "application/json"
$PH = @{ Authorization = "Bearer $ptoken" }
$DH = @{ Authorization = "Bearer $doctoken" }

function Get-Status([scriptblock]$call) {
  try { & $call | Out-Null; return 200 } catch { return $_.Exception.Response.StatusCode.value__ }
}

# A booking creates a fresh notification for both the patient and the doctor
$date = (Get-Date).AddDays((Get-Random -Minimum 60 -Maximum 300)).ToString("yyyy-MM-dd", [Globalization.CultureInfo]::InvariantCulture)
$bookBody = @{ doctor = $ownDoctorId; date = $date; timeSlot = "09:00 AM"; reason = "Notification test" } | ConvertTo-Json
$ap = Invoke-RestMethod -Method Post -Uri "$base/appointments" -Headers $PH -ContentType $json -Body $bookBody

$r = Invoke-RestMethod -Uri "$base/notifications?limit=5" -Headers $PH
"1. list: total=$($r.total) unread=$($r.unreadCount) page=$($r.page) pages=$($r.pages) rows=$($r.notifications.Count)"

$count = (Invoke-RestMethod -Uri "$base/notifications/unread-count" -Headers $PH).count
"2. unread-count matches list (expect True): " + ($count -eq $r.unreadCount)

$mine = $r.notifications[0]
"3. no token (expect 401): " + (Get-Status { Invoke-RestMethod -Uri "$base/notifications/unread-count" })
"4. doctor reads patient's notification (expect 404): " + (Get-Status { Invoke-RestMethod -Method Put -Uri "$base/notifications/$($mine._id)/read" -Headers $DH })
"5. doctor deletes patient's notification (expect 404): " + (Get-Status { Invoke-RestMethod -Method Delete -Uri "$base/notifications/$($mine._id)" -Headers $DH })
"6. bad id (expect 400): " + (Get-Status { Invoke-RestMethod -Method Put -Uri "$base/notifications/not-an-id/read" -Headers $PH })

$m = Invoke-RestMethod -Method Put -Uri "$base/notifications/$($mine._id)/read" -Headers $PH
$after = (Invoke-RestMethod -Uri "$base/notifications/unread-count" -Headers $PH).count
"7. patient marks own as read: read=$($m.read), unread $count -> $after"

$u = Invoke-RestMethod -Uri "$base/notifications?unread=true&limit=50" -Headers $PH
"8. unread filter returns only unread (expect True): " + (@($u.notifications | Where-Object { $_.read }).Count -eq 0)

Invoke-RestMethod -Method Put -Uri "$base/notifications/read-all" -Headers $PH | Out-Null
"9. unread after read-all (expect 0): " + (Invoke-RestMethod -Uri "$base/notifications/unread-count" -Headers $PH).count

$total = (Invoke-RestMethod -Uri "$base/notifications?limit=1" -Headers $PH).total
Invoke-RestMethod -Method Delete -Uri "$base/notifications/$($mine._id)" -Headers $PH | Out-Null
$total2 = (Invoke-RestMethod -Uri "$base/notifications?limit=1" -Headers $PH).total
"10. patient deletes own notification: total $total -> $total2"

try { Invoke-RestMethod -Method Put -Uri "$base/appointments/$($ap._id)" -Headers $PH -ContentType $json -Body '{"status":"cancelled"}' | Out-Null } catch {}
"Cleanup done"