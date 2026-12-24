const nodemailer = require("nodemailer");
const logger = require("../config/logger");

let transporter = null;

const isSmtpConfigured = () =>
  Boolean(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS);

const getTransporter = () => {
  if (!isSmtpConfigured()) return null;
  if (!transporter) {
    transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port: Number(process.env.SMTP_PORT) || 587,
      secure: process.env.SMTP_SECURE === "true",
      auth: {
        user: process.env.SMTP_USER,
        pass: process.env.SMTP_PASS,
      },
    });
  }
  return transporter;
};

// Safely sends email via SMTP when configured, or logs delivery in sandbox/dev mode without throwing fake success
const sendEmail = async ({ to, subject, text, html }) => {
  if (!to) return { delivered: false, mode: "skipped", reason: "No recipient email" };

  const transport = getTransporter();
  if (!transport) {
    logger.info(`[EMAIL:DRY_RUN] to=${to} subject="${subject}"`);
    return { delivered: false, mode: "dry_run", reason: "SMTP credentials not configured" };
  }

  const from = process.env.SMTP_FROM || "Verma Hospital <no-reply@vermahospital.local>";
  const info = await transport.sendMail({ from, to, subject, text, html });
  logger.info(`Email sent to ${to}: ${info.messageId}`);
  return { delivered: true, mode: "smtp", messageId: info.messageId };
};

module.exports = { isSmtpConfigured, sendEmail };
