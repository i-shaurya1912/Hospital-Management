const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand } = require("@aws-sdk/client-s3");
const { getSignedUrl } = require("@aws-sdk/s3-request-presigner");
const { UPLOAD_DIR, filePathFor } = require("../config/storage");
const logger = require("../config/logger");

const s3Configured = () =>
  process.env.STORAGE_DRIVER === "s3" &&
  Boolean(process.env.AWS_S3_BUCKET && process.env.AWS_REGION);

let s3Client = null;
const getS3Client = () => {
  if (!s3Client) {
    const opts = { region: process.env.AWS_REGION };
    if (process.env.AWS_ACCESS_KEY_ID && process.env.AWS_SECRET_ACCESS_KEY) {
      opts.credentials = {
        accessKeyId: process.env.AWS_ACCESS_KEY_ID,
        secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY,
      };
    }
    if (process.env.AWS_S3_ENDPOINT) {
      opts.endpoint = process.env.AWS_S3_ENDPOINT;
      opts.forcePathStyle = true;
    }
    s3Client = new S3Client(opts);
  }
  return s3Client;
};

const activeDriver = () => (s3Configured() ? "s3" : "local");

const sanitizeKey = (key) => String(key).replace(/[^a-zA-Z0-9/_.-]/g, "_");

// Stores an uploaded local temp file either in private AWS S3 or keeps it in backend/uploads/
const storeUploadedFile = async ({ tempPath, storedName, contentType, folder = "records" }) => {
  if (!s3Configured()) {
    return { storage: "local", key: storedName };
  }

  const key = `${sanitizeKey(folder)}/${crypto.randomBytes(16).toString("hex")}`;
  const body = fs.createReadStream(tempPath);

  await getS3Client().send(
    new PutObjectCommand({
      Bucket: process.env.AWS_S3_BUCKET,
      Key: key,
      Body: body,
      ContentType: contentType,
      ServerSideEncryption: "AES256",
    })
  );

  // Remove the local temp file once safely stored in S3
  await fs.promises.unlink(tempPath).catch(() => {});
  logger.info(`Stored object in S3: ${key}`);
  return { storage: "s3", key };
};

// Stores a generated buffer (e.g., PDF report) privately
const storeBuffer = async ({ buffer, contentType, extension = "pdf", folder = "reports" }) => {
  const filename = `${crypto.randomBytes(16).toString("hex")}.${extension}`;
  if (!s3Configured()) {
    const dest = path.join(UPLOAD_DIR, filename);
    await fs.promises.writeFile(dest, buffer);
    return { storage: "local", key: filename };
  }

  const key = `${sanitizeKey(folder)}/${filename}`;
  await getS3Client().send(
    new PutObjectCommand({
      Bucket: process.env.AWS_S3_BUCKET,
      Key: key,
      Body: buffer,
      ContentType: contentType,
      ServerSideEncryption: "AES256",
    })
  );
  return { storage: "s3", key };
};

// Generates a short-lived pre-signed S3 URL (returns null for local storage)
const createPresignedDownloadUrl = async ({ storage, key, fileName, contentType, expiresIn = 300 }) => {
  if (storage !== "s3" || !s3Configured()) return null;

  const safeName = path.basename(String(fileName || "document")).replace(/["\\]/g, "_");
  const command = new GetObjectCommand({
    Bucket: process.env.AWS_S3_BUCKET,
    Key: key,
    ResponseContentType: contentType,
    ResponseContentDisposition: `inline; filename="${safeName}"`,
  });
  return getSignedUrl(getS3Client(), command, { expiresIn });
};

// Reads a stored file stream/buffer for proxied downloads
const getLocalFilePath = (key) => filePathFor(key);

const getS3Stream = async (key) => {
  const res = await getS3Client().send(
    new GetObjectCommand({
      Bucket: process.env.AWS_S3_BUCKET,
      Key: key,
    })
  );
  return res.Body;
};

const deleteStoredFile = async ({ storage, key }) => {
  if (!key) return;
  if (storage === "s3" && s3Configured()) {
    await getS3Client().send(
      new DeleteObjectCommand({
        Bucket: process.env.AWS_S3_BUCKET,
        Key: key,
      })
    );
    return;
  }
  const file = filePathFor(key);
  if (file) {
    await fs.promises.unlink(file).catch((err) => {
      logger.warn(`Local file delete skipped (${key}): ${err.message}`);
    });
  }
};

module.exports = {
  s3Configured,
  activeDriver,
  storeUploadedFile,
  storeBuffer,
  createPresignedDownloadUrl,
  getLocalFilePath,
  getS3Stream,
  deleteStoredFile,
};
