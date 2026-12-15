// A few passwords that pass the length and character rules but are still easy to guess
const COMMON = new Set([
  "password123",
  "password1234",
  "password12345",
  "admin12345",
  "welcome123",
  "qwerty12345",
  "iloveyou123",
  "hospital123",
  "letmein1234",
  "abcd123456",
]);

// Returns a message describing what is wrong with the password, or null if it is fine
const passwordProblem = (password, { email } = {}) => {
  if (typeof password !== "string") return "Password is required";
  if (password.length < 10) return "Password must be at least 10 characters long";
  if (password.length > 72) return "Password must be at most 72 characters long";
  if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) {
    return "Password must include at least one letter and one number";
  }

  const lower = password.toLowerCase();
  if (COMMON.has(lower)) return "This password is too common. Please choose another one";

  const namePart = typeof email === "string" ? email.split("@")[0].toLowerCase() : "";
  if (namePart.length >= 4 && lower.includes(namePart)) {
    return "Password must not contain your email name";
  }

  return null;
};

module.exports = { passwordProblem };