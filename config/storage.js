const fs = require("fs");
const path = require("path");

// Files live here. This folder is NOT served publicly; only the API can read from it.
const UPLOAD_DIR = path.join(__dirname, "..", "uploads");
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

// New files have a random 32-character name with no extension. Older test files may still end in .pdf/.png/.jpg
const STORED_NAME_REGEX = /^[a-f0-9]{32}(\.(pdf|png|jpg|jpeg))?$/;

// Full path of a stored file, or null if the name looks suspicious (blocks "../" tricks)
const filePathFor = (storedName) =>
  typeof storedName === "string" && STORED_NAME_REGEX.test(storedName)
    ? path.join(UPLOAD_DIR, storedName)
    : null;

module.exports = { UPLOAD_DIR, filePathFor };