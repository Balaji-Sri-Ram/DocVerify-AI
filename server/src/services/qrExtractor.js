const jsQR = require('jsqr');
const sharp = require('sharp');
const zlib = require('zlib');
const { extractPanFields, extractDrivingLicenseFields } = require('./fieldExtractor');

/**
 * Runs jsQR on a sharp pipeline buffer.
 */
async function tryDecodeSharpPipeline(pipeline) {
  const { data, info } = await pipeline
    .toColorspace('srgb')
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const decoded = jsQR(new Uint8ClampedArray(data), info.width, info.height, {
    inversionAttempts: 'attemptBoth'
  });
  return decoded ? decoded.data : null;
}

/**
 * Attempts to locate and decode a QR code from an uploaded document image buffer.
 * Uses multi-pass Sharp preprocessing for dense or low-contrast QR codes.
 */
async function decodeQrFromImage(imageBuffer) {
  try {
    const base = sharp(imageBuffer).rotate();
    const meta = await base.metadata();
    const maxDim = Math.max(meta.width || 0, meta.height || 0);

    // Pass 1: Standard clean resolution (up to 1400px)
    const p1 = sharp(imageBuffer).rotate();
    if (maxDim > 1400) {
      p1.resize({ width: 1400, height: 1400, fit: 'inside', withoutEnlargement: true });
    }
    let qrData = await tryDecodeSharpPipeline(p1);
    if (qrData) return qrData;

    // Pass 2: High-contrast normalized grayscale (helps with glare/shadows)
    const p2 = sharp(imageBuffer).rotate();
    if (maxDim > 1400) {
      p2.resize({ width: 1400, height: 1400, fit: 'inside', withoutEnlargement: true });
    }
    qrData = await tryDecodeSharpPipeline(p2.modulate({ saturation: 0 }).normalize().sharpen());
    if (qrData) return qrData;

    // Pass 3: Higher resolution for dense UIDAI Secure QR codes
    if (maxDim > 1400) {
      const p3 = sharp(imageBuffer)
        .rotate()
        .resize({ width: 2200, height: 2200, fit: 'inside', withoutEnlargement: true })
        .modulate({ saturation: 0 })
        .normalize();
      qrData = await tryDecodeSharpPipeline(p3);
      if (qrData) return qrData;
    }

    return null;
  } catch (err) {
    console.warn('[QrExtractor] QR decode error:', err.message);
    return null;
  }
}

/**
 * Normalizes gender code/string to form option ('Male' | 'Female' | 'Transgender').
 */
function normalizeGender(val) {
  const v = (val || '').trim().toUpperCase();
  if (v === 'M' || v === 'MALE') return 'Male';
  if (v === 'F' || v === 'FEMALE') return 'Female';
  if (v === 'T' || v === 'TRANSGENDER' || v === 'O' || v === 'OTHER') return 'Transgender';
  return '';
}

/**
 * Normalizes DD-MM-YYYY or DD/MM/YYYY to DD/MM/YYYY.
 */
function normalizeQrDate(val) {
  if (!val) return '';
  const cleaned = val.trim().replace(/[\-\.]/g, '/');
  const m = cleaned.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (m) {
    return `${m[1].padStart(2, '0')}/${m[2].padStart(2, '0')}/${m[3]}`;
  }
  if (/^\d{4}$/.test(cleaned)) return cleaned;
  return '';
}

/**
 * Decodes UIDAI Secure QR (numeric BigInt -> bytes -> zlib inflate -> 0xFF delimited fields).
 */
function parseAadhaarSecureQr(numericText) {
  try {
    let hex = BigInt(numericText.trim()).toString(16);
    if (hex.length % 2 !== 0) hex = '0' + hex;
    const compressed = Buffer.from(hex, 'hex');
    const decompressed = zlib.inflateSync(compressed);

    // Split decompressed buffer by delimiter 0xFF
    const parts = [];
    let start = 0;
    for (let i = 0; i < decompressed.length; i++) {
      if (decompressed[i] === 0xFF) {
        parts.push(decompressed.slice(start, i).toString('latin1').trim());
        start = i + 1;
      }
    }
    if (start < decompressed.length) {
      parts.push(decompressed.slice(start).toString('latin1').trim());
    }

    if (parts.length < 5) return null;

    // V2/V3 starts with email/mobile indicator ('0'..'3'), V4+ may start with 'V2'/'V3'/'V4' version tag
    let offset = 0;
    if (/^V\d+$/i.test(parts[0])) {
      offset = 2; // [version, email_mobile_indicator, reference_id, name, dob, gender, co, ...]
    } else if (/^[0-3]$/.test(parts[0])) {
      offset = 1; // [email_mobile_indicator, reference_id, name, dob, gender, co, ...]
    }

    const name = parts[offset + 1] || '';
    const dob = normalizeQrDate(parts[offset + 2] || '');
    const gender = normalizeGender(parts[offset + 3] || '');
    const co = parts[offset + 4] || '';
    const district = parts[offset + 5] || '';
    const landmark = parts[offset + 6] || '';
    const house = parts[offset + 7] || '';
    const location = parts[offset + 8] || '';
    const pincode = parts[offset + 9] || '';
    const state = parts[offset + 11] || '';
    const street = parts[offset + 12] || '';
    const vtc = parts[offset + 14] || '';

    const addrParts = [co, house, street, landmark, location, vtc, district, state, pincode]
      .filter(Boolean);

    const result = {};
    if (name) result.fullName = name;
    if (dob) result.dob = dob;
    if (gender) result.gender = gender;
    if (addrParts.length > 0) result.addressOrGuardian = addrParts.join(', ');

    return Object.keys(result).length > 0 ? result : null;
  } catch (_) {
    return null;
  }
}

/**
 * Parses legacy Aadhaar XML QR (<PrintLetterBarcodeData ... />).
 */
function parseAadhaarXmlQr(xmlText) {
  const attr = (key) => {
    const m = xmlText.match(new RegExp(`\\b${key}="([^"]*)"`, 'i'));
    return m ? m[1].trim() : '';
  };

  const uid = attr('uid').replace(/\D/g, '');
  const name = attr('name');
  const dob = normalizeQrDate(attr('dob') || attr('yob'));
  const gender = normalizeGender(attr('gender'));
  const addrParts = [
    attr('co'), attr('house'), attr('street'), attr('lm'),
    attr('loc'), attr('vtc'), attr('dist'), attr('state'), attr('pc')
  ].filter(Boolean);

  const result = {};
  if (uid.length === 12) {
    result.aadhaarNumber = `${uid.slice(0, 4)} ${uid.slice(4, 8)} ${uid.slice(8, 12)}`;
  }
  if (name) result.fullName = name;
  if (dob) result.dob = dob;
  if (gender) result.gender = gender;
  if (addrParts.length > 0) result.addressOrGuardian = addrParts.join(', ');

  return Object.keys(result).length > 0 ? result : null;
}

/**
 * Extracts structured fields from decoded QR payload according to document type.
 * Returns null if no QR is found or if payload is an opaque/encrypted token.
 */
async function extractFieldsFromQr(documentType, imageBuffer) {
  const qrText = await decodeQrFromImage(imageBuffer);
  if (!qrText || typeof qrText !== 'string') {
    return { qrDetected: false, fields: {} };
  }

  let fields = null;

  if (documentType === 'aadhaar') {
    if (/^\d{50,}$/.test(qrText.trim())) {
      fields = parseAadhaarSecureQr(qrText);
    } else if (/PrintLetterBarcodeData/i.test(qrText) || /uid="/i.test(qrText)) {
      fields = parseAadhaarXmlQr(qrText);
    }
  } else if (documentType === 'pan') {
    // Parse readable PAN QR text (skip opaque/binary signed blobs with no readable PAN/Name)
    if (/[A-Z]{5}[0-9]{4}[A-Z]/.test(qrText.toUpperCase()) || /Name/i.test(qrText)) {
      const lines = qrText.split(/[\n\r|;]+/).map(l => l.trim()).filter(Boolean);
      fields = extractPanFields(qrText, lines);
    }
  } else if (documentType === 'driving_license') {
    // Parse readable DL QR key-value text (skip bare verification URLs)
    if (!/^https?:\/\//i.test(qrText.trim()) && /(?:DL|Name|DOB|Valid)/i.test(qrText)) {
      const lines = qrText.split(/[\n\r|;]+/).map(l => l.trim()).filter(Boolean);
      fields = extractDrivingLicenseFields(qrText, lines);
    }
  }

  return {
    qrDetected: true,
    qrParsed: Boolean(fields && Object.values(fields).some(Boolean)),
    fields: fields || {}
  };
}

/**
 * Cross-validates data extracted from a QR code against data extracted from the document text (OCR).
 *
 * Rules:
 * 1. Checks matching on key anchors: ID number, DOB, Name, and Gender.
 * 2. If any common field directly contradicts (e.g. different DOB or different Name), marks as mismatch.
 * 3. Returns isMatching: true only when at least one anchor matches and there are zero contradictions.
 *
 * @param {Object} qrFields - Fields parsed from QR code
 * @param {Object} ocrFields - Fields extracted from document text via OCR
 * @param {string} rawOcrText - Raw OCR text of the document
 * @param {string} targetType - Document type ('aadhaar' | 'pan' | 'driving_license' | 'passport')
 * @returns {Object} { isMatching: boolean, reason: string, matchedKeys: string[], mismatchedKeys: string[] }
 */
function verifyQrMatchesDocument(qrFields, ocrFields, rawOcrText = '', targetType = '') {
  if (!qrFields || Object.keys(qrFields).length === 0) {
    return { isMatching: false, reason: 'No QR fields available to verify', matchedKeys: [], mismatchedKeys: [] };
  }

  const rawTextUpper = (rawOcrText || '').toUpperCase();
  const matchedKeys = [];
  const mismatchedKeys = [];

  // 1. Date of Birth Comparison
  if (qrFields.dob) {
    const cleanQrDob = qrFields.dob.replace(/[\-\.]/g, '/');
    const qrDigits = cleanQrDob.replace(/\D/g, '');

    if (ocrFields && ocrFields.dob) {
      const cleanOcrDob = ocrFields.dob.replace(/[\-\.]/g, '/');
      const ocrDigits = cleanOcrDob.replace(/\D/g, '');

      if (cleanQrDob === cleanOcrDob || (qrDigits.length === 8 && qrDigits === ocrDigits)) {
        matchedKeys.push('dob');
      } else if (qrDigits.length === 8 && ocrDigits.length === 8 && qrDigits !== ocrDigits) {
        // Clear contradiction between two 8-digit dates
        mismatchedKeys.push('dob');
      }
    } else {
      // Check if QR DOB appears anywhere in the raw document text
      if (rawTextUpper.includes(cleanQrDob) || (qrDigits.length === 8 && rawTextUpper.includes(qrDigits))) {
        matchedKeys.push('dob');
      }
    }
  }

  // 2. Document Number / ID Comparison
  const idKeyMap = {
    pan: 'panNumber',
    aadhaar: 'aadhaarNumber',
    driving_license: 'dlNumber',
    passport: 'passportNumber'
  };
  const idKey = idKeyMap[targetType];

  if (idKey && qrFields[idKey]) {
    const qrId = qrFields[idKey].replace(/[\s\-_]/g, '').toUpperCase();
    if (ocrFields && ocrFields[idKey]) {
      const ocrId = ocrFields[idKey].replace(/[\s\-_]/g, '').toUpperCase();
      if (qrId === ocrId || (qrId.length >= 5 && ocrId.includes(qrId)) || (ocrId.length >= 5 && qrId.includes(ocrId))) {
        matchedKeys.push(idKey);
      } else {
        // In Aadhaar, QR may have last 4 digits
        if (targetType === 'aadhaar' && qrId.length === 4 && ocrId.endsWith(qrId)) {
          matchedKeys.push(idKey);
        } else {
          mismatchedKeys.push(idKey);
        }
      }
    } else {
      // Check if QR ID appears in raw document text
      if (qrId.length >= 4 && rawTextUpper.replace(/[\s\-_]/g, '').includes(qrId)) {
        matchedKeys.push(idKey);
      }
    }
  }

  // 3. Name Comparison
  if (qrFields.fullName) {
    const qrNameWords = qrFields.fullName.toUpperCase().split(/[^A-Z]+/).filter(w => w.length >= 3);

    if (ocrFields && ocrFields.fullName) {
      const ocrNameWords = ocrFields.fullName.toUpperCase().split(/[^A-Z]+/).filter(w => w.length >= 3);
      const commonWords = qrNameWords.filter(w => ocrNameWords.includes(w));

      if (commonWords.length > 0) {
        matchedKeys.push('fullName');
      } else if (qrNameWords.length > 0 && ocrNameWords.length > 0) {
        mismatchedKeys.push('fullName');
      }
    } else {
      // Check if at least one significant name word (>= 3 chars) is in raw document text
      const matchedWord = qrNameWords.find(w => rawTextUpper.includes(w));
      if (matchedWord) {
        matchedKeys.push('fullName');
      }
    }
  }

  // 4. Gender Comparison (supporting anchor if both present)
  if (qrFields.gender && ocrFields && ocrFields.gender) {
    if (qrFields.gender.toLowerCase() === ocrFields.gender.toLowerCase()) {
      matchedKeys.push('gender');
    } else {
      mismatchedKeys.push('gender');
    }
  }

  // Final evaluation:
  // Must have at least 1 verified match and ZERO contradictions
  const isMatching = mismatchedKeys.length === 0 && matchedKeys.length > 0;

  return {
    isMatching,
    matchedKeys,
    mismatchedKeys,
    reason: isMatching
      ? `QR verified with document on: ${matchedKeys.join(', ')}`
      : mismatchedKeys.length > 0
        ? `QR contradicts document on: ${mismatchedKeys.join(', ')}`
        : 'QR data could not be verified against document text'
  };
}

module.exports = {
  decodeQrFromImage,
  extractFieldsFromQr,
  verifyQrMatchesDocument,
  parseAadhaarSecureQr,
  parseAadhaarXmlQr
};
