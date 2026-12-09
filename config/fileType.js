const fs = require("fs");

const startsWith = (buffer, bytes) =>
  buffer.length >= bytes.length && bytes.every((byte, i) => buffer[i] === byte);

// The first few bytes of a real PDF, PNG or JPEG are fixed
const SIGNATURES = [
  { mime: "application/pdf", bytes: [0x25, 0x50, 0x44, 0x46, 0x2d] }, // %PDF-
  { mime: "image/png", bytes: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] },
  { mime: "image/jpeg", bytes: [0xff, 0xd8, 0xff] },
];

// Returns the real type of a file from its content, or null if it is not a PDF/PNG/JPEG.
// This proves the file STARTS like that type; it does not prove the file is virus-free.
const detectFileType = async (filePath) => {
  const handle = await fs.promises.open(filePath, "r");
  try {
    const buffer = Buffer.alloc(8);
    const { bytesRead } = await handle.read(buffer, 0, 8, 0);
    const head = buffer.subarray(0, bytesRead);
    const match = SIGNATURES.find((sig) => startsWith(head, sig.bytes));
    return match ? match.mime : null;
  } finally {
    await handle.close();
  }
};

module.exports = { detectFileType };