const jwt = require("jsonwebtoken");
const User = require("../models/User");
const Patient = require("../models/Patient");
const logger = require("../config/logger");
const { COOKIE_NAME, isProd, sessionHours, cookieOptions } = require("../config/session");

const isText = (value) => typeof value === "string" && value.trim().length > 0;

const signToken = (id) =>
  jwt.sign({ id }, process.env.JWT_SECRET, { expiresIn: `${sessionHours()}h` });

const publicUser = (user) => ({ id: user._id, name: user.name, email: user.email, role: user.role });

// Puts the login in an httpOnly cookie and answers with the user's basic details
const sendSession = (res, user, status = 200) => {
  const token = signToken(user._id);
  res.cookie(COOKIE_NAME, token, { ...cookieOptions(), maxAge: sessionHours() * 60 * 60 * 1000 });

  const body = { user: publicUser(user) };
  // Development only: lets the PowerShell test scripts keep working. Never sent in production.
  if (!isProd()) body.token = token;

  res.status(status).json(body);
};

// POST /api/auth/register - public signup is only for patients
exports.register = async (req, res) => {
  try {
    const { name, email, password, phone, age, gender } = req.body;

    if (![name, email, password, phone].every(isText)) {
      return res.status(400).json({ message: "Name, email, phone and password are required" });
    }
    if (password.length < 8) {
      return res.status(400).json({ message: "Password must be at least 8 characters" });
    }
    const ageNum = Number(age);
    if (!Number.isInteger(ageNum) || ageNum < 0 || ageNum > 150) {
      return res.status(400).json({ message: "Please enter a valid age" });
    }
    if (!["male", "female", "other"].includes(gender)) {
      return res.status(400).json({ message: "Please select a gender" });
    }

    const cleanEmail = email.trim().toLowerCase();
    if (await User.findOne({ email: cleanEmail })) {
      return res.status(400).json({ message: "Email already registered" });
    }

    // The role never comes from the request: public signup is always a patient
    const user = await User.create({
      name: name.trim(),
      email: cleanEmail,
      password,
      role: "patient",
    });

    try {
      const patient = await Patient.create({
        user: user._id,
        name: user.name,
        age: ageNum,
        gender,
        phone: phone.trim(),
      });
      user.patientProfile = patient._id;
      await user.save();
    } catch (profileErr) {
      await user.deleteOne(); // no half-made account if the profile fails
      throw profileErr;
    }

    logger.info(`New patient registered: ${cleanEmail}`);
    sendSession(res, user, 201);
  } catch (err) {
    logger.error(`Register error: ${err.message}`);
    res.status(500).json({ message: "Something went wrong, please try again" });
  }
};

// POST /api/auth/login
exports.login = async (req, res) => {
  try {
    const { email, password } = req.body;

    if (!isText(email) || !isText(password)) {
      return res.status(400).json({ message: "Email and password are required" });
    }

    const user = await User.findOne({ email: email.trim().toLowerCase() });

    // Always the same message, so nobody can learn which emails are registered
    if (!user || !(await user.comparePassword(password))) {
      logger.warn(`Failed login attempt for: ${email}`);
      return res.status(401).json({ message: "Invalid email or password" });
    }

    logger.info(`User logged in: ${user.email}`);
    sendSession(res, user);
  } catch (err) {
    logger.error(`Login error: ${err.message}`);
    res.status(500).json({ message: "Something went wrong, please try again" });
  }
};

// POST /api/auth/logout - clears the cookie. Anyone may call it.
exports.logout = (req, res) => {
  res.clearCookie(COOKIE_NAME, cookieOptions());
  res.json({ message: "Logged out" });
};

// GET /api/auth/me - the frontend asks this on every page load to learn who is logged in
exports.getMe = (req, res) => {
  res.json({ user: publicUser(req.user) });
};