'use strict';

/**
 * File upload middleware with magic-byte verification and PDF metadata stripping.
 * Validates actual file content (magic bytes), not just extension/MIME.
 * Strips embedded metadata from PDFs (author, title, subject, keywords, etc.)
 * to prevent info leakage and fingerprinting.
 */

const multer = require('multer');
const { PDFDocument } = require('pdf-lib');
const { sendError } = require('../utils/apiResponse');
const virusScanner = require('../utils/virusScanner');

// ─── Allowed MIME types ───────────────────────────────────────────────────────
const ALLOWED_MIME_TYPES = new Set([
  'application/pdf',
  'application/msword',                                                        // .doc
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',  // .docx
]);

const ALLOWED_EXTENSIONS = /\.(pdf|doc|docx)$/i;
const MAX_FILE_SIZE = 20 * 1024 * 1024; // 20 MB

// ─── Magic byte signatures (first bytes of file) ──────────────────────────────
// Reject if magic bytes don't match claimed MIME type.
// Reference: PDF=%PDF, DOCX=PK (ZIP-based), DOC=OLE Compound
const FILE_SIGNATURES = {
  'application/pdf': [
    [0x25, 0x50, 0x44, 0x46],  // %PDF
  ],
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': [
    [0x50, 0x4b, 0x03, 0x04],  // PK (ZIP local file header)
    [0x50, 0x4b, 0x05, 0x06],  // PK (empty archive)
  ],
  'application/msword': [
    [0xd0, 0xcf, 0x11, 0xe0],  // OLE Compound Document
  ],
};

function verifyMagicBytes(buffer, mimeType) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 4) return false;
  const signatures = FILE_SIGNATURES[mimeType];
  if (!signatures) return false;
  return signatures.some((sig) => sig.every((byte, i) => buffer[i] === byte));
}

// ─── Multer config ────────────────────────────────────────────────────────────
const storage = multer.memoryStorage();

function fileFilter(_req, file, cb) {
  const mimeAllowed = ALLOWED_MIME_TYPES.has(file.mimetype);
  const extAllowed = ALLOWED_EXTENSIONS.test(file.originalname);

  if (mimeAllowed && extAllowed) {
    cb(null, true);
  } else {
    const err = new Error('Only PDF, DOC, and DOCX files are allowed.');
    err.status = 400;
    cb(err, false);
  }
}

const upload = multer({
  storage,
  fileFilter,
  limits: {
    fileSize: MAX_FILE_SIZE,
    files: 1,
    fields: 10,
  },
});

// ─── PDF metadata stripping ───────────────────────────────────────────────────
/**
 * Strips all embedded metadata from a PDF buffer using pdf-lib.
 * Clears: Title, Author, Subject, Keywords, Creator, Producer, dates.
 * Returns a new buffer with metadata removed.
 * On any error, returns the original buffer unchanged (graceful fallback).
 */
async function stripPdfMetadata(buffer) {
  try {
    const pdfDoc = await PDFDocument.load(buffer, { ignoreEncryption: true });
    pdfDoc.setTitle('');
    pdfDoc.setAuthor('');
    pdfDoc.setSubject('');
    pdfDoc.setKeywords([]);
    pdfDoc.setCreator('');
    pdfDoc.setProducer('');
    pdfDoc.setCreationDate(new Date(0));
    pdfDoc.setModificationDate(new Date(0));
    const cleaned = await pdfDoc.save();
    return Buffer.from(cleaned);
  } catch (err) {
    console.warn('[uploadMiddleware] PDF metadata strip failed (using original):', err.message);
    return buffer;
  }
}

// ─── Single-file upload middleware ────────────────────────────────────────────
/**
 * Wraps multer + magic-byte verification + PDF metadata stripping.
 * Rejects if file content doesn't match claimed type.
 * Storage paths: userId/uuid.ext (no original filename ever stored — handled by storageService).
 */
function uploadSingle(req, res, next) {
  upload.single('file')(req, res, async (err) => {
    if (!err) {
      // Post-parse: verify magic bytes match claimed MIME
      if (req.file && !verifyMagicBytes(req.file.buffer, req.file.mimetype)) {
        return sendError(
          res,
          'File content does not match its declared type. Only genuine PDF, DOC, and DOCX files are accepted.',
          400
        );
      }
      // Strip metadata from PDF uploads
      if (req.file && req.file.mimetype === 'application/pdf') {
        req.file.buffer = await stripPdfMetadata(req.file.buffer);
        req.file.size = req.file.buffer.length;
      }
      // Virus scan (runs after metadata strip so the cleaned buffer is scanned)
      if (req.file) {
        try {
          const scan = await virusScanner.scanBuffer(req.file.buffer, req.file.originalname);
          if (!scan.clean) {
            return sendError(res, 'Uploaded file was flagged as malicious and has been rejected.', 422);
          }
        } catch (scanErr) {
          return sendError(res, scanErr.message, scanErr.status || 503);
        }
      }
      return next();
    }

    if (err instanceof multer.MulterError) {
      switch (err.code) {
        case 'LIMIT_FILE_SIZE':
          return sendError(res, `File too large. Maximum allowed size is ${MAX_FILE_SIZE / (1024 * 1024)} MB.`, 413);
        case 'LIMIT_FILE_COUNT':
          return sendError(res, 'Only one file may be uploaded at a time.', 400);
        case 'LIMIT_UNEXPECTED_FILE':
          return sendError(res, 'Unexpected field name. Use "file" as the form-data key.', 400);
        default:
          return sendError(res, `Upload error: ${err.message}`, 400);
      }
    }

    return sendError(res, err.message || 'File upload failed.', err.status || 400);
  });
}

module.exports = { uploadSingle, verifyMagicBytes };
