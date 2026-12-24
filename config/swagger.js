const swaggerSpec = {
  openapi: "3.0.3",
  info: {
    title: "Verma Hospital HMS API",
    version: "2.0.0",
    description:
      "Enterprise Hospital Management & Cloud Healthcare Platform REST API. Supports JWT access + rotating refresh tokens (httpOnly cookies or Bearer), RBAC (admin, doctor, patient), Redis cache-aside, BullMQ background jobs, Socket.IO real-time updates, and private S3/local medical document storage.",
  },
  servers: [
    { url: "/api", description: "Current host API prefix" },
    { url: "http://localhost:5000/api", description: "Local development server" },
  ],
  components: {
    securitySchemes: {
      cookieAuth: { type: "apiKey", in: "cookie", name: "vh_session" },
      bearerAuth: { type: "http", scheme: "bearer", bearerFormat: "JWT" },
    },
  },
  security: [{ cookieAuth: [] }, { bearerAuth: [] }],
  tags: [
    { name: "Health" },
    { name: "Auth" },
    { name: "Patients" },
    { name: "Doctors" },
    { name: "Departments" },
    { name: "Staff" },
    { name: "Appointments" },
    { name: "Billing" },
    { name: "Medical Records" },
    { name: "Prescriptions" },
    { name: "Notifications" },
    { name: "Reports" },
    { name: "Audit Logs" },
  ],
  paths: {
    "/health": {
      get: {
        tags: ["Health"],
        security: [],
        summary: "Liveness & instance metadata",
        responses: { 200: { description: "Service alive" } },
      },
    },
    "/health/ready": {
      get: {
        tags: ["Health"],
        security: [],
        summary: "Readiness probe (MongoDB, Redis, Storage, Queue)",
        responses: { 200: { description: "Ready" }, 503: { description: "Not ready" } },
      },
    },
    "/auth/register": {
      post: { tags: ["Auth"], security: [], summary: "Register patient account", responses: { 201: { description: "Registered" } } },
    },
    "/auth/login": {
      post: { tags: ["Auth"], security: [], summary: "Login & issue access + refresh cookies", responses: { 200: { description: "Authenticated" } } },
    },
    "/auth/refresh": {
      post: { tags: ["Auth"], security: [], summary: "Rotate refresh token & issue new access token", responses: { 200: { description: "Rotated" }, 401: { description: "Invalid refresh token" } } },
    },
    "/auth/logout": {
      post: { tags: ["Auth"], security: [], summary: "Revoke refresh token & clear session cookies", responses: { 200: { description: "Logged out" } } },
    },
    "/auth/me": {
      get: { tags: ["Auth"], summary: "Get current authenticated user", responses: { 200: { description: "User profile" } } },
    },
    "/auth/change-password": {
      post: { tags: ["Auth"], summary: "Change password & revoke older sessions", responses: { 200: { description: "Updated" } } },
    },
    "/patients": {
      get: { tags: ["Patients"], summary: "List patients (admin/doctor)", responses: { 200: { description: "Paginated patients" } } },
      post: { tags: ["Patients"], summary: "Create walk-in patient (admin/doctor)", responses: { 201: { description: "Created" } } },
    },
    "/patients/me": {
      get: { tags: ["Patients"], summary: "Get own patient profile & timeline (patient)", responses: { 200: { description: "Own profile" } } },
      put: { tags: ["Patients"], summary: "Update own patient profile (patient)", responses: { 200: { description: "Updated" } } },
    },
    "/doctors": {
      get: { tags: ["Doctors"], summary: "List doctors (Redis cached)", responses: { 200: { description: "Paginated doctors" } } },
      post: { tags: ["Doctors"], summary: "Create doctor + login account (admin)", responses: { 201: { description: "Created" } } },
    },
    "/doctors/me": {
      get: { tags: ["Doctors"], summary: "Get logged-in doctor's own profile", responses: { 200: { description: "Doctor profile" } } },
    },
    "/doctors/{id}/slots": {
      get: {
        tags: ["Doctors"],
        summary: "Available slots for date (Redis cached)",
        parameters: [
          { name: "id", in: "path", required: true, schema: { type: "string" } },
          { name: "date", in: "query", required: true, schema: { type: "string", example: "2026-12-26" } },
        ],
        responses: { 200: { description: "Slot availability" } },
      },
    },
    "/departments": {
      get: { tags: ["Departments"], summary: "List hospital departments (Redis cached)", responses: { 200: { description: "Departments list" } } },
      post: { tags: ["Departments"], summary: "Create department (admin)", responses: { 201: { description: "Created" } } },
    },
    "/staff": {
      get: { tags: ["Staff"], summary: "List non-doctor hospital staff (admin)", responses: { 200: { description: "Staff list" } } },
      post: { tags: ["Staff"], summary: "Create staff member (admin)", responses: { 201: { description: "Created" } } },
    },
    "/appointments": {
      get: { tags: ["Appointments"], summary: "Role-scoped appointment list", responses: { 200: { description: "Appointments" } } },
      post: { tags: ["Appointments"], summary: "Book appointment (admin/patient)", responses: { 201: { description: "Booked" } } },
    },
    "/bills": {
      get: { tags: ["Billing"], summary: "List bills & summary (admin/patient)", responses: { 200: { description: "Bills" } } },
      post: { tags: ["Billing"], summary: "Create itemized bill (admin)", responses: { 201: { description: "Created" } } },
    },
    "/bills/{id}/pdf": {
      get: { tags: ["Billing"], summary: "Download invoice PDF", responses: { 200: { description: "PDF binary" } } },
    },
    "/medical-records": {
      get: { tags: ["Medical Records"], summary: "List authorized medical records", responses: { 200: { description: "Records" } } },
      post: { tags: ["Medical Records"], summary: "Upload medical record (PDF/PNG/JPG, magic-byte verified)", responses: { 201: { description: "Uploaded" } } },
    },
    "/medical-records/{id}/file": {
      get: { tags: ["Medical Records"], summary: "Stream private medical record file", responses: { 200: { description: "File binary" } } },
    },
    "/medical-records/{id}/signed-url": {
      get: { tags: ["Medical Records"], summary: "Get short-lived pre-signed download URL (S3 mode)", responses: { 200: { description: "Signed URL or proxy path" } } },
    },
    "/prescriptions": {
      get: { tags: ["Prescriptions"], summary: "List prescriptions", responses: { 200: { description: "Prescriptions" } } },
      post: { tags: ["Prescriptions"], summary: "Create prescription (doctor)", responses: { 201: { description: "Created" } } },
    },
    "/prescriptions/{id}/pdf": {
      get: { tags: ["Prescriptions"], summary: "Download prescription PDF", responses: { 200: { description: "PDF binary" } } },
    },
    "/notifications": {
      get: { tags: ["Notifications"], summary: "List user notifications", responses: { 200: { description: "Notifications" } } },
    },
    "/reports/summary": {
      get: { tags: ["Reports"], summary: "Role-scoped dashboard analytics (Redis cached)", responses: { 200: { description: "Analytics summary" } } },
    },
    "/reports/jobs": {
      get: { tags: ["Reports"], summary: "List async PDF report jobs (admin)", responses: { 200: { description: "Report jobs" } } },
      post: { tags: ["Reports"], summary: "Enqueue PDF report generation job (admin)", responses: { 202: { description: "Job queued" } } },
    },
    "/reports/jobs/{id}/download": {
      get: { tags: ["Reports"], summary: "Download completed report PDF (admin)", responses: { 200: { description: "PDF binary" } } },
    },
    "/audit-logs": {
      get: { tags: ["Audit Logs"], summary: "Query system & security audit logs (admin)", responses: { 200: { description: "Audit log entries" } } },
    },
  },
};

module.exports = swaggerSpec;
