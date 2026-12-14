$base = "http://localhost:5000/api"
$json = "application/json"
$origin = @{ Origin = "http://localhost:5173" }

function Get-Status([scriptblock]$call) {
  try { & $call | Out-Null; return 200 } catch { return $_.Exception.Response.StatusCode.value__ }
}

$loginBody = @{ email = $adminEmail; password = $adminPass } | ConvertTo-Json

# 1. Login sets a cookie and the cookie is HttpOnly
$session = $null
$r = Invoke-WebRequest -Method Post -Uri "$base/auth/login" -ContentType $json -Body $loginBody -Headers $origin -SessionVariable session -UseBasicParsing
$setCookie = [string]$r.Headers["Set-Cookie"]
"1a. cookie is set (expect True): " + ($setCookie -match "vh_session=")
"1b. cookie is HttpOnly (expect True): " + ($setCookie -match "HttpOnly")
"1c. cookie is SameSite=Lax (expect True): " + ($setCookie -match "SameSite=Lax")
"1d. cookie attributes, value hidden: " + ($setCookie -replace "vh_session=[^;]*", "vh_session=<hidden>")

# 2. The session works without any Authorization header
$me = Invoke-RestMethod -Uri "$base/auth/me" -WebSession $session
"2. /me with the cookie only (expect admin): $($me.user.role)"

# 3. No cookie, no token
"3. /me with no cookie (expect 401): " + (Get-Status { Invoke-RestMethod -Uri "$base/auth/me" })

# 4. A made-up cookie
$code = & curl.exe -s -o NUL -w "%{http_code}" -H "Cookie: vh_session=not-a-real-token" "$base/auth/me"
"4. forged cookie (expect 401): $code"

# 5. In development the body still carries a token for scripts (production never does)
$token = ($r.Content | ConvertFrom-Json).token
"5. development token in the login body (expect True): " + [bool]$token
"6. Authorization header still accepted (expect 200): " + (Get-Status { Invoke-RestMethod -Uri "$base/auth/me" -Headers @{ Authorization = "Bearer $token" } })

# 7. Origin check
"7a. write that claims to come from another website (expect 403): " + (Get-Status { Invoke-RestMethod -Method Post -Uri "$base/auth/login" -ContentType $json -Body $loginBody -Headers @{ Origin = "http://evil.example" } })
"7b. write from our own site (expect 200): " + (Get-Status { Invoke-RestMethod -Method Post -Uri "$base/auth/login" -ContentType $json -Body $loginBody -Headers $origin })

# 8. Logout clears the cookie
$lo = Invoke-WebRequest -Method Post -Uri "$base/auth/logout" -Headers $origin -WebSession $session -UseBasicParsing
"8a. logout (expect 200): $($lo.StatusCode)"
"8b. same session after logout (expect 401): " + (Get-Status { Invoke-RestMethod -Uri "$base/auth/me" -WebSession $session })