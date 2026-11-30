/**
 * Unified Field Extraction Dispatcher
 * Coordinates candidate-based extraction across document categories
 */

const { extractAadhaarDocument } = require('./extractors/aadhaarExtractor');
const { extractPanDocument } = require('./extractors/panExtractor');
const { extractDrivingLicenseDocument } = require('./extractors/drivingLicenseExtractor');
const { extractPassportDocument } = require('./extractors/passportExtractor');

/**
 * Normalizes input arguments whether called as:
 *   (rawText, lines, structuredOcr) OR (structuredOcr, rawText, lines)
 */
function normalizeInputs(arg1, arg2, arg3) {
  let structuredOcr = null;
  let rawText = '';
  let lines = [];

  if (arg1 && typeof arg1 === 'object' && !Array.isArray(arg1) && (arg1.lines || arg1.words)) {
    structuredOcr = arg1;
    rawText = typeof arg2 === 'string' ? arg2 : '';
    lines = Array.isArray(arg3) ? arg3 : [];
  } else {
    rawText = typeof arg1 === 'string' ? arg1 : '';
    if (Array.isArray(arg2)) {
      lines = arg2;
    } else if (arg2 && typeof arg2 === 'object' && (arg2.lines || arg2.words)) {
      structuredOcr = arg2;
    }
    if (arg3 && typeof arg3 === 'object' && (arg3.lines || arg3.words)) {
      structuredOcr = arg3;
    }
  }

  // Ensure structured representation
  if (!structuredOcr || !Array.isArray(structuredOcr.lines) || structuredOcr.lines.length === 0) {
    const textLines = lines.length > 0
      ? lines
      : (rawText || '').split('\n').map(l => l.trim()).filter(Boolean);

    structuredOcr = {
      lines: textLines.map((l, idx) => ({
        text: typeof l === 'string' ? l.trim() : l.text || '',
        confidence: 75,
        bbox: { x0: 50, y0: 50 + idx * 30, x1: 500, y1: 75 + idx * 30, width: 450, height: 25 },
        lineNum: idx + 1,
        blockNum: 1
      })),
      words: []
    };
  }

  if (lines.length === 0 && structuredOcr.lines.length > 0) {
    lines = structuredOcr.lines.map(l => l.text);
  }

  if (!rawText && structuredOcr.lines.length > 0) {
    rawText = structuredOcr.lines.map(l => l.text).join('\n');
  }

  return { structuredOcr, rawText, lines };
}

function extractAadhaarFields(arg1, arg2, arg3) {
  const { structuredOcr, rawText, lines } = normalizeInputs(arg1, arg2, arg3);
  const res = extractAadhaarDocument(structuredOcr, rawText, lines);
  if (res.fullName && !res.name) res.name = res.fullName;
  if (res.name && !res.fullName) res.fullName = res.name;
  return res;
}

function extractPanFields(arg1, arg2, arg3) {
  const { structuredOcr, rawText, lines } = normalizeInputs(arg1, arg2, arg3);
  const res = extractPanDocument(structuredOcr, rawText, lines);
  if (res.fullName && !res.name) res.name = res.fullName;
  if (res.name && !res.fullName) res.fullName = res.name;
  return res;
}

function extractDrivingLicenseFields(arg1, arg2, arg3) {
  const { structuredOcr, rawText, lines } = normalizeInputs(arg1, arg2, arg3);
  const res = extractDrivingLicenseDocument(structuredOcr, rawText, lines);
  if (res.fullName && !res.name) res.name = res.fullName;
  if (res.name && !res.fullName) res.fullName = res.name;
  return res;
}

function extractPassportFields(arg1, arg2, arg3) {
  const { structuredOcr, rawText, lines } = normalizeInputs(arg1, arg2, arg3);
  return extractPassportDocument(structuredOcr, rawText, lines);
}

/**
 * Universal dispatcher that extracts appropriate fields based on document category
 */
function extractDocumentFields(documentType, rawText, lines = [], structuredOcr = null) {
  if (!rawText && (!lines || lines.length === 0) && !structuredOcr) {
    return {};
  }

  let result = {};
  switch (documentType) {
    case 'aadhaar':
      result = extractAadhaarFields(rawText, lines, structuredOcr);
      break;
    case 'pan':
      result = extractPanFields(rawText, lines, structuredOcr);
      break;
    case 'driving_license':
      result = extractDrivingLicenseFields(rawText, lines, structuredOcr);
      break;
    case 'passport':
      result = extractPassportFields(rawText, lines, structuredOcr);
      break;
    default:
      return {};
  }

  // Flatten output with non-enumerable _meta
  const { _meta, ...fields } = result;
  const output = { ...fields };
  if (_meta) {
    Object.defineProperty(output, '_meta', {
      value: _meta,
      enumerable: false,
      writable: true,
      configurable: true
    });
  }

  return output;
}

module.exports = {
  extractDocumentFields,
  extractAadhaarFields,
  extractPanFields,
  extractDrivingLicenseFields,
  extractPassportFields,
  extractAadhaarDocument,
  extractPanDocument,
  extractDrivingLicenseDocument,
  extractPassportDocument
};
