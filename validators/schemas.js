const { z } = require("zod");

const objectId = z.string().regex(/^[a-f\d]{24}$/i, "Invalid identifier");

const departmentSchema = z.object({
  name: z.string().trim().min(2, "Department name is required").max(80),
  code: z
    .string()
    .trim()
    .min(2, "Code must be 2–12 characters")
    .max(12)
    .transform((v) => v.toUpperCase()),
  description: z.string().trim().max(400).optional().or(z.literal("")),
  headDoctor: objectId.nullable().optional().or(z.literal("")),
  floor: z.string().trim().max(40).optional().or(z.literal("")),
  phone: z.string().trim().max(20).optional().or(z.literal("")),
  status: z.enum(["active", "inactive"]).optional(),
});

const departmentUpdateSchema = departmentSchema.partial();

const staffSchema = z.object({
  employeeId: z
    .string()
    .trim()
    .min(2, "Employee ID is required")
    .max(20)
    .transform((v) => v.toUpperCase()),
  name: z.string().trim().min(2, "Name is required").max(100),
  email: z.string().trim().email("Valid email is required").max(120).toLowerCase(),
  phone: z.string().trim().min(5, "Phone number is required").max(20),
  role: z.enum(["nurse", "receptionist", "pharmacist", "lab_tech", "technician", "accountant", "support"]),
  department: objectId.nullable().optional().or(z.literal("")),
  shift: z.enum(["morning", "evening", "night", "rotational"]).optional(),
  status: z.enum(["active", "on_leave", "inactive"]).optional(),
  notes: z.string().trim().max(400).optional().or(z.literal("")),
});

const staffUpdateSchema = staffSchema.partial();

const patientProfileUpdateSchema = z.object({
  name: z.string().trim().min(2).max(100).optional(),
  phone: z.string().trim().min(5).max(20).optional(),
  address: z.string().trim().max(300).optional().or(z.literal("")),
  bloodGroup: z.enum(["", "A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"]).optional(),
  allergies: z.array(z.string().trim().min(1).max(80)).max(20).optional(),
  emergencyContact: z
    .object({
      name: z.string().trim().max(100).optional().or(z.literal("")),
      phone: z.string().trim().max(20).optional().or(z.literal("")),
      relation: z.string().trim().max(50).optional().or(z.literal("")),
    })
    .optional(),
});

const reportJobCreateSchema = z.object({
  type: z.enum(["summary", "revenue", "appointments"]),
});

module.exports = {
  departmentSchema,
  departmentUpdateSchema,
  staffSchema,
  staffUpdateSchema,
  patientProfileUpdateSchema,
  reportJobCreateSchema,
};
