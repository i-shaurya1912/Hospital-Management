const jwt = require("jsonwebtoken");
const User = require("../models/User");
const logger = require("../config/logger");
const { COOKIE_NAME } = require("../config/session");

// The cookie is the normal way in. The Authorization header stays for scripts and API tools.
const readToken = (req) => {
  if (req.cookies && req.cookies[COOKIE_NAME]) return req.cookies[COOKIE_NAME];
  const header = req.headers.authorization;
  if (header && header.startsWith("Bearer ")) return header.split(" ")[1];
  return null;
};

// allowTempPassword: true is used only on the few routes a user may reach
// before replacing a temporary password (me, change-password)
const makeProtect = (allowTempPassword) => async (req, res, next) => {
  try {
    const token = readToken(req);
    if (!token) {
      logger.warn("Auth failed: no token");
      return res.status(401).json({ message: "Not authorized, no token" });
    }

    // Only HS256 is accepted, so a token cannot choose a weaker way to be verified
    const decoded = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ["HS256"] });

    const user = await User.findById(decoded.id).select("-password");
    if (!user) {
      logger.warn(`Auth failed: user ${decoded.id} no longer exists`);
      return res.status(401).json({ message: "User no longer exists" });
    }

    // Tokens made before the last password change are no longer valid
    if ((decoded.tv ?? 0) !== (user.tokenVersion ?? 0)) {
      logger.warn(`Auth failed: old session of ${user.email}`);
      return res.status(401).json({ message: "Your session has ended. Please log in again." });
    }

    if (user.mustChangePassword && !allowTempPassword) {
      return res.status(403).json({
        message: "Please set a new password before continuing",
        code: "PASSWORD_CHANGE_REQUIRED",
      });
    }

    req.user = user;
    next();
  } catch (err) {
    logger.warn(`Auth failed: ${err.message}`);
    return res.status(401).json({ message: "Not authorized, token invalid or expired" });
  }
};

exports.protect = makeProtect(false);
exports.protectAllowTempPassword = makeProtect(true);

// Restrict a route to some roles: authorize("admin", "doctor")
exports.authorize = (...roles) => {
  return (req, res, next) => {
    if (!roles.includes(req.user.role)) {
      return res.status(403).json({ message: "Access denied for this role" });
    }
    next();
  };
};