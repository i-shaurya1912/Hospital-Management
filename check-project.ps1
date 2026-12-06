$root = "D:\verma hospital\verma-hospital"

function Test-Set($label, $base, $files) {
  $bad = @()
  foreach ($f in $files) {
    $p = Join-Path $base $f
    if (-not (Test-Path $p)) { $bad += "missing: $f" }
    elseif ((Get-Item $p).Length -eq 0) { $bad += "empty:   $f" }
  }
  if ($bad.Count -eq 0) { Write-Host "[OK]   $label ($($files.Count) files)" -ForegroundColor Green }
  else {
    Write-Host "[FIX]  $label" -ForegroundColor Yellow
    $bad | ForEach-Object { Write-Host "         $_" }
  }
}

Write-Host "`n=== Backend files ===" -ForegroundColor Cyan
$b = Join-Path $root "backend"
Test-Set "config and middleware" $b @("config\db.js","config\logger.js","middleware\auth.js","middleware\upload.js")
Test-Set "models" $b @("models\User.js","models\Patient.js","models\Doctor.js","models\Appointment.js","models\Bill.js","models\MedicalRecord.js","models\Prescription.js","models\Notification.js")
Test-Set "controllers" $b @("controllers\authController.js","controllers\patientController.js","controllers\doctorController.js","controllers\appointmentController.js","controllers\billController.js","controllers\medicalRecordController.js","controllers\prescriptionController.js","controllers\notificationController.js","controllers\reportController.js")
Test-Set "routes" $b @("routes\authRoutes.js","routes\patientRoutes.js","routes\doctorRoutes.js","routes\appointmentRoutes.js","routes\billRoutes.js","routes\medicalRecordRoutes.js","routes\prescriptionRoutes.js","routes\notificationRoutes.js","routes\reportRoutes.js")
Test-Set "utils, scripts, server" $b @("utils\schedule.js","scripts\createAdmin.js","scripts\fixAppointmentIndex.js","scripts\migrateBills.js","scripts\cleanupTestBills.js","server.js","test-setup.ps1")

Write-Host "`n=== Frontend files ===" -ForegroundColor Cyan
$f = Join-Path $root "frontend"
Test-Set "core (api, context, hooks, routes)" $f @("src\api\axios.js","src\context\authContext.js","src\context\AuthProvider.jsx","src\context\notificationContext.js","src\context\NotificationProvider.jsx","src\hooks\useAuth.js","src\hooks\useDebounce.js","src\hooks\useNotifications.js","src\routes\ProtectedRoute.jsx","src\routes\AppRoutes.jsx","src\utils\format.js","src\styles\global.css")
Test-Set "components" $f @("src\components\layout\Layout.jsx","src\components\layout\Sidebar.jsx","src\components\layout\Topbar.jsx","src\components\common\Loader.jsx","src\components\common\StatCard.jsx","src\components\common\StatusBadge.jsx","src\components\common\Modal.jsx","src\components\common\ConfirmDialog.jsx")
Test-Set "pages" $f @("src\pages\auth\LoginPage.jsx","src\pages\auth\RegisterPage.jsx","src\pages\dashboard\DashboardPage.jsx","src\pages\patients\PatientsPage.jsx","src\pages\patients\PatientFormModal.jsx","src\pages\doctors\DoctorsPage.jsx","src\pages\doctors\DoctorFormModal.jsx","src\pages\appointments\AppointmentsPage.jsx","src\pages\appointments\BookAppointmentModal.jsx","src\pages\appointments\PatientPicker.jsx","src\pages\notifications\NotificationsPage.jsx","src\pages\billing\BillingPage.jsx","src\pages\billing\BillFormModal.jsx","src\pages\billing\PaymentModal.jsx","src\pages\billing\BillDetailModal.jsx")

Write-Host "`n=== Pages still 'coming soon' ===" -ForegroundColor Cyan
Select-String -Path (Join-Path $f "src\routes\AppRoutes.jsx") -Pattern 'ComingSoonPage title="([^"]+)"' |
  ForEach-Object { "  - " + $_.Matches[0].Groups[1].Value }

Write-Host "`n=== Environment safety (values are never printed) ===" -ForegroundColor Cyan
$envFile = Join-Path $b ".env"
if (-not (Test-Path $envFile)) { Write-Host "[FIX]  backend\.env is missing" -ForegroundColor Yellow }
else {
  foreach ($k in "MONGO_URI","JWT_SECRET","CLIENT_URL") {
    if (Select-String -Path $envFile -Pattern "^$k=" -Quiet) { Write-Host "[OK]   $k is set" -ForegroundColor Green }
    else { Write-Host "[FIX]  $k is missing in .env" -ForegroundColor Yellow }
  }
}
$gi = Join-Path $b ".gitignore"
if ((Test-Path $gi) -and (Select-String -Path $gi -Pattern '^\.env' -Quiet)) { Write-Host "[OK]   .env is ignored by git" -ForegroundColor Green }
else { Write-Host "[FIX]  backend\.gitignore does not ignore .env (dangerous)" -ForegroundColor Red }

Write-Host "`n=== Git ===" -ForegroundColor Cyan
foreach ($d in "backend","frontend") {
  $dir = Join-Path $root $d
  if (Test-Path (Join-Path $dir ".git")) {
    $changes = @(git -C $dir status --short).Count
    $last = git -C $dir log -1 --format="%h %s (%cr)"
    Write-Host "$d : $changes uncommitted change(s). Last commit: $last"
  } else { Write-Host "$d : no git repository yet" -ForegroundColor Yellow }
}

Write-Host "`n=== Servers ===" -ForegroundColor Cyan
foreach ($s in @(@("Backend","http://localhost:5000/"), @("Frontend","http://localhost:5173/"))) {
  try { Invoke-WebRequest -Uri $s[1] -UseBasicParsing -TimeoutSec 3 | Out-Null; Write-Host "[UP]   $($s[0])" -ForegroundColor Green }
  catch { Write-Host "[DOWN] $($s[0]) is not running" -ForegroundColor Yellow }
}