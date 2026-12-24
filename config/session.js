// Centralized cookie, token TTL, and account lockout settings
const COOKIE_NAME = "vh_session";
const REFRESH_COOKIE_NAME = "vh_refresh";

const MAX_FAILED_LOGINS = 5;
const LOCK_MINUTES = 15;

const isProd = () => process.env.NODE_ENV === "production";

// Short-lived access token when refresh flow is active (default 15m; falls back safely)
const accessTokenMinutes = () => {
  const value = Number(process.env.ACCESS_TOKEN_MINUTES);
  return value > 0 ? value : 15;
};

// Long-lived rotating refresh token
const refreshTokenDays = () => {
  const value = Number(process.env.REFRESH_TOKEN_DAYS);
  return value > 0 ? value : 7;
};

// Retained for backwards compatibility with scripts expecting SESSION_HOURS
const sessionHours = () =>
  Number(process.env.SESSION_HOURS) > 0 ? Number(process.env.SESSION_HOURS) : 8;

const cookieOptions = () => {
  const secure = isProd() && process.env.COOKIE_SECURE !== "false";
  const rawSameSite = (process.env.COOKIE_SAME_SITE || "lax").toLowerCase();
  const sameSite = ["lax", "strict", "none"].includes(rawSameSite) ? rawSameSite : "lax";
  return {
    httpOnly: true, // JavaScript on the page can never read this cookie
    secure: sameSite === "none" ? true : secure, // browsers require Secure when SameSite=None
    sameSite,
    path: "/",
  };
};

const refreshCookieOptions = () => ({
  ...cookieOptions(),
  path: "/api/auth", // Restrict refresh cookie transmission strictly to auth endpoints
});

module.exports = {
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
};
