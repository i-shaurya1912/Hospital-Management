const jwt = require("jsonwebtoken");
const bcrypt = require("bcryptjs");
const User = require("../models/User");
const Patient = require("../models/Patient");
const logger = require("../config/logger");
const {
  COOKIE_NAME,
  MAX_FAILED_LOGINS,
  LOCK_MINUTES,
  isProd,
  sessionHours,
  cookieOptions,
} = require("../config/session");
const { passwordProblem } = require("../utils/password");

const isText = (value) => typeof value === "string" && value.trim().length > 0;

// Same message for a wrong email, a wrong password and a locked account
const LOGIN_FAILED = `Invalid email or password. After ${MAX_FAILED_LOGINS} failed attempts the account is locked for ${LOCK_MINUTES} minutes.`;

// Compared against when the email does not exist, so that case takes as long as a real one
const DUMMY_HASH = bcrypt.hashSync("not-a-real-password", 10);

const signToken = (user) =>
  jwt.sign({ id: user._id, tv: user.tokenVersion || 0 }, process.env.JWT_SECRET, {
    algorithm: "HS256",
    expiresIn: `${sessionHours()}h`,
  });

const publicUser = (user) => ({
  id: user._id,
  name: user.name,
  email: user.email,
  role: user.role,
  mustChangePassword: Boolean(user.mustChangePassword),
});

// Puts the login in an httpOnly cookie and answers with the user's basic details
const sendSession = (res, user, status = 200) => {
  const token = signToken(user);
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
    const ageNum = Number(age);
    if (!Number.isInteger(ageNum) || ageNum < 0 || ageNum > 150) {
      return res.status(400).json({ message: "Please enter a valid age" });
    }
    if (!["male", "female", "other"].includes(gender)) {
      return res.status(400).json({ message: "Please select a gender" });
    }

    const cleanEmail = email.trim().toLowerCase();
    const problem = passwordProblem(password, { email: cleanEmail });
    if (problem) return res.status(400).json({ message: problem });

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

    const cleanEmail = email.trim().toLowerCase();
    const fail = () => res.status(401).json({ message: LOGIN_FAILED });

    const user = await User.findOne({ email: cleanEmail });

    if (!user) {
      await bcrypt.compare(password, DUMMY_HASH);
      logger.warn(`Failed login attempt for unknown email: ${cleanEmail}`);
      return fail();
    }

    // A locked account is refused before the password is even checked
    if (user.lockUntil && user.lockUntil.getTime() > Date.now()) {
      logger.warn(`Login refused, account locked: ${cleanEmail}`);
      return fail();
    }

    if (!(await user.comparePassword(password))) {
      logger.warn(`Failed login attempt for: ${cleanEmail}`);

      const updated = await User.findByIdAndUpdate(
        user._id,
        { $inc: { failedLoginAttempts: 1 } },
        { new: true, select: "failedLoginAttempts" }
      );
      if (updated && updated.failedLoginAttempts >= MAX_FAILED_LOGINS) {
        await User.updateOne(
          { _id: user._id },
          { $set: { lockUntil: new Date(Date.now() + LOCK_MINUTES * 60 * 1000), failedLoginAttempts: 0 } }
        );
        logger.warn(`Account LOCKED for ${LOCK_MINUTES} minutes after repeated failures: ${cleanEmail}`);
      }
      return fail();
    }

    // Success: forget the earlier failed attempts
    if (user.failedLoginAttempts > 0 || user.lockUntil) {
      await User.updateOne({ _id: user._id }, { $set: { failedLoginAttempts: 0 }, $unset: { lockUntil: "" } });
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
  res.json({
    user: {
      ...publicUser(req.user),
      patientProfile: req.user.patientProfile,
      doctorProfile: req.user.doctorProfile,
    },
  });
};

// POST /api/auth/change-password - needs the current password
exports.changePassword = async (req, res) => {
  try {
    const { currentPassword, newPassword } = req.body;

    if (!isText(currentPassword) || typeof newPassword !== "string") {
      return res.status(400).json({ message: "Current password and new password are required" });
    }

    const user = await User.findById(req.user._id);

    // 400, not 401: a wrong current password must not look like "your session ended"
    if (!(await user.comparePassword(currentPassword))) {
      logger.warn(`Wrong current password while changing password: ${user.email}`);
      return res.status(400).json({ message: "The current password is incorrect" });
    }

    const problem = passwordProblem(newPassword, { email: user.email });
    if (problem) return res.status(400).json({ message: problem });

    if (newPassword === currentPassword) {
      return res.status(400).json({ message: "The new password must be different from the current one" });
    }

    user.password = newPassword;
    user.mustChangePassword = false;
    user.passwordChangedAt = new Date();
    user.tokenVersion = (user.tokenVersion || 0) + 1; // ends every older session on every device
    await user.save();

    logger.info(`Password changed: ${user.email}`);
    sendSession(res, user); // this device gets a fresh login straight away
  } catch (err) {
    logger.error(`Change password error: ${err.message}`);
    res.status(500).json({ message: "Something went wrong, please try again" });
  }
};