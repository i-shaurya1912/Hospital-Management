const crypto = require("crypto");
const jwt = require("jsonwebtoken");
const bcrypt = require("bcryptjs");
const User = require("../models/User");
const Patient = require("../models/Patient");
const RefreshToken = require("../models/RefreshToken");
const logger = require("../config/logger");
const {
  COOKIE_NAME,
  REFRESH_COOKIE_NAME,
  MAX_FAILED_LOGINS,
  LOCK_MINUTES,
  isProd,
  accessTokenMinutes,
  refreshTokenDays,
  sessionHours,
  cookieOptions,
  refreshCookieOptions,
} = require("../config/session");
const { passwordProblem } = require("../utils/password");
const { recordAudit } = require("../services/auditService");
const { enqueueEmail } = require("../services/queueService");

const isText = (value) => typeof value === "string" && value.trim().length > 0;
const hashToken = (raw) => crypto.createHash("sha256").update(raw).digest("hex");

// Same message for a wrong email, a wrong password and a locked account
const LOGIN_FAILED = `Invalid email or password. After ${MAX_FAILED_LOGINS} failed attempts the account is locked for ${LOCK_MINUTES} minutes.`;

// Compared against when the email does not exist, so that case takes as long as a real one
const DUMMY_HASH = bcrypt.hashSync("not-a-real-password", 10);

const signAccessToken = (user) =>
  jwt.sign({ id: user._id, tv: user.tokenVersion || 0, type: "access" }, process.env.JWT_SECRET, {
    algorithm: "HS256",
    expiresIn: `${accessTokenMinutes()}m`,
  });

const publicUser = (user) => ({
  id: user._id,
  name: user.name,
  email: user.email,
  role: user.role,
  mustChangePassword: Boolean(user.mustChangePassword),
  patientProfile: user.patientProfile || null,
  doctorProfile: user.doctorProfile || null,
});

const issueRefreshToken = async (user, req, existingFamily = null) => {
  const raw = crypto.randomBytes(40).toString("hex");
  const tokenHash = hashToken(raw);
  const family = existingFamily || crypto.randomUUID();
  const expiresAt = new Date(Date.now() + refreshTokenDays() * 24 * 60 * 60 * 1000);

  await RefreshToken.create({
    user: user._id,
    tokenHash,
    family,
    expiresAt,
    ip: req?.ip || null,
    userAgent: req?.get ? String(req.get("user-agent") || "").slice(0, 300) : null,
  });

  return { raw, tokenHash, expiresAt };
};

// Sets both httpOnly access token cookie and rotating refresh token cookie
const sendSession = async (res, user, req, status = 200, family = null) => {
  const accessToken = signAccessToken(user);
  const refresh = await issueRefreshToken(user, req, family);

  res.cookie(COOKIE_NAME, accessToken, {
    ...cookieOptions(),
    maxAge: accessTokenMinutes() * 60 * 1000,
  });
  res.cookie(REFRESH_COOKIE_NAME, refresh.raw, {
    ...refreshCookieOptions(),
    maxAge: refreshTokenDays() * 24 * 60 * 60 * 1000,
  });

  const body = { user: publicUser(user) };
  // Development only: lets CLI/PowerShell smoke scripts keep working. Never sent in production.
  if (!isProd()) {
    body.token = jwt.sign(
      { id: user._id, tv: user.tokenVersion || 0, type: "access" },
      process.env.JWT_SECRET,
      { algorithm: "HS256", expiresIn: `${sessionHours()}h` }
    );
  }

  return { status, body, refreshHash: refresh.tokenHash };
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
    await recordAudit({
      req,
      actor: user,
      action: "USER_REGISTERED",
      entityType: "User",
      entityId: user._id,
      metadata: { role: user.role },
    });
    enqueueEmail({
      to: cleanEmail,
      subject: "Welcome to Verma Hospital",
      text: `Hello ${user.name},\n\nYour Verma Hospital patient account is ready. You can now discover doctors, book appointments, and access your medical records securely.\n\nWarm regards,\nVerma Hospital`,
    }).catch(() => {});

    const session = await sendSession(res, user, req, 201);
    res.status(session.status).json(session.body);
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
      await recordAudit({
        req,
        action: "LOGIN_FAILED",
        entityType: "User",
        status: "failure",
        metadata: { email: cleanEmail, reason: "unknown_email" },
      });
      return fail();
    }

    if (user.lockUntil && user.lockUntil.getTime() > Date.now()) {
      logger.warn(`Login refused, account locked: ${cleanEmail}`);
      await recordAudit({
        req,
        actor: user,
        action: "LOGIN_LOCKED",
        entityType: "User",
        entityId: user._id,
        status: "denied",
      });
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
          {
            $set: {
              lockUntil: new Date(Date.now() + LOCK_MINUTES * 60 * 1000),
              failedLoginAttempts: 0,
            },
          }
        );
        logger.warn(`Account LOCKED for ${LOCK_MINUTES} minutes after repeated failures: ${cleanEmail}`);
      }
      await recordAudit({
        req,
        actor: user,
        action: "LOGIN_FAILED",
        entityType: "User",
        entityId: user._id,
        status: "failure",
        metadata: { reason: "invalid_password" },
      });
      return fail();
    }

    if (user.failedLoginAttempts > 0 || user.lockUntil) {
      await User.updateOne(
        { _id: user._id },
        { $set: { failedLoginAttempts: 0 }, $unset: { lockUntil: "" } }
      );
    }

    logger.info(`User logged in: ${user.email}`);
    await recordAudit({
      req,
      actor: user,
      action: "LOGIN_SUCCESS",
      entityType: "User",
      entityId: user._id,
    });
    const session = await sendSession(res, user, req);
    res.status(session.status).json(session.body);
  } catch (err) {
    logger.error(`Login error: ${err.message}`);
    res.status(500).json({ message: "Something went wrong, please try again" });
  }
};

// POST /api/auth/refresh - rotates refresh token and detects token reuse attacks
exports.refresh = async (req, res) => {
  try {
    const raw = req.cookies?.[REFRESH_COOKIE_NAME];
    if (!raw) {
      return res.status(401).json({ message: "No refresh token" });
    }

    const tokenHash = hashToken(raw);
    const stored = await RefreshToken.findOne({ tokenHash });

    if (!stored) {
      res.clearCookie(COOKIE_NAME, cookieOptions());
      res.clearCookie(REFRESH_COOKIE_NAME, refreshCookieOptions());
      return res.status(401).json({ message: "Session expired. Please log in again." });
    }

    // Reuse detection: if an already-revoked token is presented, revoke the entire token family!
    if (stored.revokedAt) {
      await RefreshToken.updateMany(
        { family: stored.family, revokedAt: null },
        { $set: { revokedAt: new Date() } }
      );
      logger.warn(`Refresh token reuse detected for user ${stored.user} (family ${stored.family})`);
      await recordAudit({
        req,
        action: "REFRESH_TOKEN_REUSE_DETECTED",
        entityType: "RefreshToken",
        entityId: stored._id,
        status: "denied",
        metadata: { userId: String(stored.user) },
      });
      res.clearCookie(COOKIE_NAME, cookieOptions());
      res.clearCookie(REFRESH_COOKIE_NAME, refreshCookieOptions());
      return res.status(401).json({ message: "Security event detected. Please log in again." });
    }

    if (stored.expiresAt.getTime() < Date.now()) {
      res.clearCookie(COOKIE_NAME, cookieOptions());
      res.clearCookie(REFRESH_COOKIE_NAME, refreshCookieOptions());
      return res.status(401).json({ message: "Refresh token expired. Please log in again." });
    }

    const user = await User.findById(stored.user).select("-password");
    if (!user) {
      return res.status(401).json({ message: "User no longer exists" });
    }

    const session = await sendSession(res, user, req, 200, stored.family);
    stored.revokedAt = new Date();
    stored.replacedByHash = session.refreshHash;
    await stored.save();

    res.status(session.status).json(session.body);
  } catch (err) {
    logger.error(`Refresh token error: ${err.message}`);
    res.status(500).json({ message: "Could not refresh session" });
  }
};

// POST /api/auth/logout - revokes refresh token & clears cookies
exports.logout = async (req, res) => {
  try {
    const raw = req.cookies?.[REFRESH_COOKIE_NAME];
    if (raw) {
      const tokenHash = hashToken(raw);
      await RefreshToken.updateOne({ tokenHash }, { $set: { revokedAt: new Date() } });
    }
  } catch (err) {
    logger.warn(`Logout revoke warning: ${err.message}`);
  }
  res.clearCookie(COOKIE_NAME, cookieOptions());
  res.clearCookie(REFRESH_COOKIE_NAME, refreshCookieOptions());
  res.json({ message: "Logged out" });
};

// GET /api/auth/me
exports.getMe = (req, res) => {
  res.json({ user: publicUser(req.user) });
};

// POST /api/auth/change-password - revokes all older sessions and refresh token families
exports.changePassword = async (req, res) => {
  try {
    const { currentPassword, newPassword } = req.body;

    if (!isText(currentPassword) || typeof newPassword !== "string") {
      return res.status(400).json({ message: "Current password and new password are required" });
    }

    const user = await User.findById(req.user._id);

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
    user.tokenVersion = (user.tokenVersion || 0) + 1;
    await user.save();

    // Revoke every existing refresh token for this user
    await RefreshToken.updateMany(
      { user: user._id, revokedAt: null },
      { $set: { revokedAt: new Date() } }
    );

    logger.info(`Password changed: ${user.email}`);
    await recordAudit({
      req,
      actor: user,
      action: "PASSWORD_CHANGED",
      entityType: "User",
      entityId: user._id,
    });
    const session = await sendSession(res, user, req);
    res.status(session.status).json(session.body);
  } catch (err) {
    logger.error(`Change password error: ${err.message}`);
    res.status(500).json({ message: "Something went wrong, please try again" });
  }
};
