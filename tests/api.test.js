const fs = require("fs");
const os = require("os");
const path = require("path");
const request = require("supertest");

process.env.NODE_ENV = "test";
process.env.JWT_SECRET = "test-secret-minimum-32-characters-long-123456";
process.env.CLIENT_URL = "http://localhost:5173";

const { createApp } = require("../app");
const { passwordProblem } = require("../utils/password");
const { parseDate } = require("../utils/schedule");
const { detectFileType } = require("../utils/fileType");
const { departmentSchema, staffSchema, reportJobCreateSchema } = require("../validators/schemas");
const { generatePrescriptionPdf, generateInvoicePdf, generateHospitalReportPdf } = require("../services/pdfService");
const { getOrSet } = require("../services/cacheService");

const app = createApp();

describe("Health, OpenAPI & Security Middleware", () => {
  test("GET / returns service metadata and X-Instance-Id header", async () => {
    const res = await request(app).get("/");
    expect(res.status).toBe(200);
    expect(res.body.service).toBe("Verma Hospital HMS API");
    expect(res.headers["x-instance-id"]).toBeTruthy();
  });

  test("GET /api/health returns liveness ok", async () => {
    const res = await request(app).get("/api/health");
    expect(res.status).toBe(200);
    expect(res.body.status).toBe("ok");
    expect(res.body.instance).toBeTruthy();
  });

  test("GET /api/docs.json serves valid OpenAPI 3.0 spec", async () => {
    const res = await request(app).get("/api/docs.json");
    expect(res.status).toBe(200);
    expect(res.body.openapi).toBe("3.0.3");
    expect(res.body.paths["/departments"]).toBeDefined();
    expect(res.body.paths["/staff"]).toBeDefined();
    expect(res.body.paths["/audit-logs"]).toBeDefined();
    expect(res.body.paths["/auth/refresh"]).toBeDefined();
  });

  test("Protected routes reject unauthenticated requests with 401", async () => {
    const endpoints = [
      "/api/patients",
      "/api/doctors",
      "/api/departments",
      "/api/staff",
      "/api/appointments",
      "/api/bills",
      "/api/medical-records",
      "/api/prescriptions",
      "/api/audit-logs",
      "/api/reports/summary",
    ];
    for (const url of endpoints) {
      const res = await request(app).get(url);
      expect(res.status).toBe(401);
    }
  });

  test("CSRF origin check blocks cross-origin state-changing requests", async () => {
    const res = await request(app)
      .post("/api/auth/login")
      .set("Origin", "https://evil.example.com")
      .send({ email: "a@b.com", password: "Password123!" });
    expect(res.status).toBe(403);
  });

  test("Unknown routes return clean JSON 404 without stack trace", async () => {
    const res = await request(app).get("/api/does-not-exist");
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ message: "Route not found" });
  });
});

describe("Security & Domain Utilities", () => {
  test("passwordProblem rejects weak/common/email-derived passwords and accepts strong ones", () => {
    expect(passwordProblem("short1")).toBeTruthy();
    expect(passwordProblem("password123")).toBeTruthy();
    expect(passwordProblem("rahul1234567", { email: "rahul@example.com" })).toBeTruthy();
    expect(passwordProblem("ClinicSecure2026!", { email: "rahul@example.com" })).toBeNull();
  });

  test("parseDate validates strict YYYY-MM-DD dates", () => {
    expect(parseDate("2026-12-25")).toBeInstanceOf(Date);
    expect(parseDate("2026-02-31")).toBeNull();
    expect(parseDate("25-12-2026")).toBeNull();
  });

  test("detectFileType checks magic bytes, not filename extension", async () => {
    const tmpDir = os.tmpdir();
    const fakePdf = path.join(tmpDir, `vh-fake-${Date.now()}.pdf`);
    const realPdf = path.join(tmpDir, `vh-real-${Date.now()}.bin`);
    await fs.promises.writeFile(fakePdf, "MZ-not-a-pdf");
    await fs.promises.writeFile(realPdf, Buffer.from([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34]));

    expect(await detectFileType(fakePdf)).toBeNull();
    expect(await detectFileType(realPdf)).toBe("application/pdf");

    await fs.promises.unlink(fakePdf).catch(() => {});
    await fs.promises.unlink(realPdf).catch(() => {});
  });
});

describe("Zod Validation Schemas", () => {
  test("departmentSchema normalizes code to uppercase", () => {
    const parsed = departmentSchema.parse({ name: "Cardiology", code: "card" });
    expect(parsed.code).toBe("CARD");
  });

  test("staffSchema rejects invalid role", () => {
    expect(() =>
      staffSchema.parse({
        employeeId: "emp-1",
        name: "Test User",
        email: "test@verma.in",
        phone: "9999999999",
        role: "hacker",
      })
    ).toThrow();
  });

  test("reportJobCreateSchema accepts only allowed report types", () => {
    expect(reportJobCreateSchema.parse({ type: "revenue" })).toEqual({ type: "revenue" });
    expect(() => reportJobCreateSchema.parse({ type: "secrets" })).toThrow();
  });
});

describe("PDF Generation & Cache Graceful Fallback", () => {
  test("generatePrescriptionPdf returns valid PDF buffer", async () => {
    const buf = await generatePrescriptionPdf({
      _id: "65a1b2c3d4e5f60718293a4b",
      createdAt: new Date(),
      patient: { name: "Rohan Sharma", age: 34, gender: "male" },
      doctor: { name: "Dr. Priya Verma", specialization: "Cardiologist" },
      diagnosis: "Seasonal Fever",
      medicines: [{ name: "Paracetamol", dosage: "500mg", frequency: "Twice daily", duration: "5 days" }],
      notes: "Drink plenty of fluids.",
    });
    expect(buf.subarray(0, 5).toString()).toBe("%PDF-");
  });

  test("generateInvoicePdf returns valid PDF buffer", async () => {
    const buf = await generateInvoicePdf({
      _id: "65a1b2c3d4e5f60718293a4c",
      status: "paid",
      issuedDate: new Date(),
      patient: { name: "Rohan Sharma", phone: "9876543210" },
      items: [{ description: "Consultation Fee", amount: 500 }],
      totalAmount: 500,
      amountPaid: 500,
      payments: [{ amount: 500, method: "upi", paidAt: new Date() }],
    });
    expect(buf.subarray(0, 5).toString()).toBe("%PDF-");
  });

  test("generateHospitalReportPdf returns valid PDF buffer", async () => {
    const buf = await generateHospitalReportPdf({
      type: "summary",
      summary: { "Total Patients": 120, "Total Doctors": 14 },
      revenueByMonth: [{ month: "Dec", revenue: 85000 }],
      rows: ["2026-12-25 | 09:00 AM | Rohan with Dr. Priya [scheduled]"],
    });
    expect(buf.subarray(0, 5).toString()).toBe("%PDF-");
  });

  test("cacheService.getOrSet gracefully computes when Redis is offline", async () => {
    const result = await getOrSet("vh:test:key", 60, async () => ({ ok: true }));
    expect(result.data).toEqual({ ok: true });
    expect(result.cacheStatus).toBe("MISS");
  });
});
