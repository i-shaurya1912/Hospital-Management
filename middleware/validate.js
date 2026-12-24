const { ZodError } = require("zod");

const OBJECT_ID_REGEX = /^[a-f\d]{24}$/i;

const validateBody = (schema) => (req, res, next) => {
  try {
    req.body = schema.parse(req.body);
    return next();
  } catch (err) {
    if (err instanceof ZodError) {
      const first = err.issues?.[0] || err.errors?.[0];
      return res.status(400).json({
        message: first?.message || "Invalid request data",
        errors: (err.issues || err.errors || []).map((i) => ({
          field: i.path.join("."),
          message: i.message,
        })),
      });
    }
    return next(err);
  }
};

const validateObjectId = (paramName = "id") => (req, res, next) => {
  const value = req.params[paramName];
  if (typeof value !== "string" || !OBJECT_ID_REGEX.test(value)) {
    return res.status(400).json({ message: `Invalid ${paramName} format` });
  }
  return next();
};

const isObjectId = (value) => typeof value === "string" && OBJECT_ID_REGEX.test(value);

module.exports = { validateBody, validateObjectId, isObjectId };
