/**
 * Legacy fieldExtractor facade.
 * Bridges to the modular candidate-based extraction pipeline under ./extraction/
 * Preserves 100% backward compatibility for all existing callers.
 */

const {
  extractDocumentFields,
  extractAadhaarFields,
  extractPanFields,
  extractDrivingLicenseFields,
  extractPassportFields
} = require('./extraction');

module.exports = {
  extractDocumentFields,
  extractAadhaarFields,
  extractPanFields,
  extractDrivingLicenseFields,
  extractPassportFields
};
