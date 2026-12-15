// One place for the login cookie and the lockout settings
const COOKIE_NAME = "vh_session";

const MAX_FAILED_LOGINS = 5;
const LOCK_MINUTES = 15;

const isProd = () => process.env.NODE_ENV === "production";

// Hospital staff log in once per shift. After this many hours the login ends.
const sessionHours = () => (Number(process.env.SESSION_HOURS) > 0 ? Number(process.env.SESSION_HOURS) : 8);

const cookieOptions = () => ({
  httpOnly: true, // JavaScript on the page can never read this cookie
  secure: isProd(), // in production the cookie travels only over HTTPS
  sameSite: "lax", // not sent with requests that start on another website
  path: "/",
});

module.exports = {
  COOKIE_NAME,
  MAX_FAILED_LOGINS,
  LOCK_MINUTES,
  isProd,
  sessionHours,
  cookieOptions,
};