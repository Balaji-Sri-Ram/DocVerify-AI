/**
 * Context-Aware OCR Error Correction Engine.
 * Safely applies OCR character confusion corrections (O<->0, I<->1, S<->5, B<->8, D<->0, Z<->2)
 * ONLY within validated field schemas (PAN, Aadhaar, DL, Passport, Date).
 * Never modifies raw global OCR text indiscriminately.
 */

/**
 * Character confusion lookup maps.
 */
const CHAR_TO_DIGIT = {
  'O': '0', 'D': '0', 'Q': '0',
  'I': '1', 'L': '1', '|': '1', '!': '1', 'l': '1',
  'Z': '2', 'z': '2',
  'E': '3',
  'A': '4',
  'S': '5', 's': '5',
  'G': '6', 'b': '6',
  'T': '7',
  'B': '8',
  'g': '9', 'q': '9'
};

const DIGIT_TO_CHAR = {
  '0': 'O',
  '1': 'I',
  '2': 'Z',
  '5': 'S',
  '8': 'B'
};

/**
 * Safely corrects PAN Number: exactly 5 letters, 4 digits, 1 letter.
 * Pattern: ^[A-Z]{5}[0-9]{4}[A-Z]$
 */
function correctPanCandidate(rawToken) {
  if (!rawToken || typeof rawToken !== 'string') return null;
  const cleaned = rawToken.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  if (cleaned.length !== 10) return null;

  // Reject government keywords misread as 10-char tokens
  if (['DEPARTMENT', 'GOVERNMENT', 'AUTHORITY', 'MAHARASHTR'].includes(cleaned)) {
    return null;
  }

  const rulesApplied = [];
  const chars = cleaned.split('');

  // 1. First 5 characters must be Letters
  for (let i = 0; i < 5; i++) {
    if (/[0-9]/.test(chars[i])) {
      const replacement = DIGIT_TO_CHAR[chars[i]];
      if (replacement) {
        rulesApplied.push(`pos_${i}_${chars[i]}->${replacement}`);
        chars[i] = replacement;
      } else {
        return null; // Cannot map digit to letter unambiguously
      }
    }
  }

  // 2. Middle 4 characters must be Digits
  for (let i = 5; i < 9; i++) {
    if (/[A-Z]/.test(chars[i])) {
      const replacement = CHAR_TO_DIGIT[chars[i]];
      if (replacement) {
        rulesApplied.push(`pos_${i}_${chars[i]}->${replacement}`);
        chars[i] = replacement;
      } else {
        return null; // Cannot map letter to digit unambiguously
      }
    }
  }

  // 3. 10th character must be a Letter
  if (/[0-9]/.test(chars[9])) {
    const replacement = DIGIT_TO_CHAR[chars[9]];
    if (replacement) {
      rulesApplied.push(`pos_9_${chars[9]}->${replacement}`);
      chars[9] = replacement;
    } else {
      return null;
    }
  }

  const result = chars.join('');
  const isValid = /^[A-Z]{5}[0-9]{4}[A-Z]$/.test(result);
  if (!isValid) return null;

  // 4th character of PAN is almost always one of C, P, H, F, A, T, B, L, J, G
  const validStatusChar = /^[CPHFATBLJG]$/.test(result[3]);

  return {
    original: rawToken,
    corrected: result,
    rulesApplied,
    confidencePenalty: Math.min(0.35, rulesApplied.length * 0.08),
    isValid,
    validStatusChar
  };
}

/**
 * Safely corrects Aadhaar 12-digit number.
 * Allows fixing O->0, I->1, B->8 within exact 12-digit context.
 */
function correctAadhaarCandidate(rawToken) {
  if (!rawToken || typeof rawToken !== 'string') return null;
  // Strip spaces, dashes
  const compact = rawToken.replace(/[\s\-_]/g, '').toUpperCase();
  if (compact.length !== 12) return null;

  const rulesApplied = [];
  const chars = compact.split('');

  for (let i = 0; i < 12; i++) {
    if (!/[0-9]/.test(chars[i])) {
      const rep = CHAR_TO_DIGIT[chars[i]];
      if (rep) {
        rulesApplied.push(`pos_${i}_${chars[i]}->${rep}`);
        chars[i] = rep;
      } else {
        return null;
      }
    }
  }

  const digits = chars.join('');
  // First digit of Aadhaar cannot be 0 or 1
  if (digits[0] === '0' || digits[0] === '1') {
    return null;
  }

  // Format as 4-4-4
  const formatted = `${digits.slice(0, 4)} ${digits.slice(4, 8)} ${digits.slice(8, 12)}`;

  return {
    original: rawToken,
    corrected: formatted,
    rawDigits: digits,
    rulesApplied,
    confidencePenalty: Math.min(0.3, rulesApplied.length * 0.06),
    isValid: /^\d{4}\s\d{4}\s\d{4}$/.test(formatted)
  };
}

/**
 * Safely corrects Driving Licence Numbers.
 * Standard format: 2-letter state code + 2-digit RTO + optional year (4 digits) + serial (7-11 digits)
 */
function correctDrivingLicenseCandidate(rawToken) {
  if (!rawToken || typeof rawToken !== 'string') return null;
  const compact = rawToken.replace(/[\s\-_]/g, '').toUpperCase();
  if (compact.length < 9 || compact.length > 20) return null;

  const rulesApplied = [];
  const chars = compact.split('');

  // 1. First 2 characters: State Code (must be letters, e.g. UP, MH, DL, KA, TN, TS, AP, GJ, RJ, etc.)
  for (let i = 0; i < 2; i++) {
    if (/[0-9]/.test(chars[i])) {
      const rep = DIGIT_TO_CHAR[chars[i]];
      if (rep) {
        rulesApplied.push(`state_pos_${i}_${chars[i]}->${rep}`);
        chars[i] = rep;
      } else {
        return null;
      }
    }
  }

  // 2. Next 2 characters: RTO Code (must be digits, e.g. 02, 24, 03, 14, etc.)
  for (let i = 2; i < 4; i++) {
    if (!/[0-9]/.test(chars[i])) {
      const rep = CHAR_TO_DIGIT[chars[i]];
      if (rep) {
        rulesApplied.push(`rto_pos_${i}_${chars[i]}->${rep}`);
        chars[i] = rep;
      } else {
        return null;
      }
    }
  }

  // 3. Characters beyond index 4: numeric year + serial sequence
  for (let i = 4; i < chars.length; i++) {
    if (!/[0-9]/.test(chars[i])) {
      const rep = CHAR_TO_DIGIT[chars[i]];
      if (rep) {
        rulesApplied.push(`serial_pos_${i}_${chars[i]}->${rep}`);
        chars[i] = rep;
      }
    }
  }

  // Format with space after RTO code for standard Sarathi format (e.g. UP24 20230002902)
  const result = chars.length >= 10
    ? `${chars.slice(0, 4).join('')} ${chars.slice(4).join('')}`
    : chars.join('');
  // Valid state code prefixes
  const KNOWN_STATES = new Set([
    'AN', 'AP', 'AR', 'AS', 'BR', 'CH', 'CG', 'DD', 'DL', 'DN',
    'GA', 'GJ', 'HR', 'HP', 'JH', 'JK', 'KA', 'KL', 'LA', 'LD',
    'MH', 'ML', 'MN', 'MP', 'MZ', 'NL', 'OD', 'PB', 'PY', 'RJ',
    'SK', 'TN', 'TR', 'TS', 'UK', 'UP', 'WB'
  ]);

  const state = result.slice(0, 2);
  const isValidState = KNOWN_STATES.has(state);

  return {
    original: rawToken,
    corrected: result,
    stateCode: state,
    isValidState,
    rulesApplied,
    confidencePenalty: Math.min(0.25, rulesApplied.length * 0.05),
    isValid: isValidState && result.length >= 10
  };
}

/**
 * Safely corrects Passport Numbers.
 * Standard Indian format: 1 Letter + 7 Digits (e.g. Z4819203).
 */
function correctPassportCandidate(rawToken) {
  if (!rawToken || typeof rawToken !== 'string') return null;
  const compact = rawToken.replace(/[\s\-_]/g, '').toUpperCase();
  if (compact.length !== 8) return null;

  const rulesApplied = [];
  const chars = compact.split('');

  // 1st character must be Letter
  if (/[0-9]/.test(chars[0])) {
    const rep = DIGIT_TO_CHAR[chars[0]];
    if (rep) {
      rulesApplied.push(`pass_pos_0_${chars[0]}->${rep}`);
      chars[0] = rep;
    } else {
      return null;
    }
  }

  // Next 7 characters must be Digits
  for (let i = 1; i < 8; i++) {
    if (!/[0-9]/.test(chars[i])) {
      const rep = CHAR_TO_DIGIT[chars[i]];
      if (rep) {
        rulesApplied.push(`pass_pos_${i}_${chars[i]}->${rep}`);
        chars[i] = rep;
      } else {
        return null;
      }
    }
  }

  const result = chars.join('');
  const isValid = /^[A-Z][0-9]{7}$/.test(result);

  return {
    original: rawToken,
    corrected: result,
    rulesApplied,
    confidencePenalty: Math.min(0.25, rulesApplied.length * 0.06),
    isValid
  };
}

/**
 * Corrects and normalizes Date Strings (DD/MM/YYYY).
 * Handles OCR substitutions in dates (e.g. 05-O7-1997 -> 05/07/1997, 04OI-1970 -> 04/01/1970).
 */
function correctDateCandidate(rawDateStr) {
  if (!rawDateStr || typeof rawDateStr !== 'string') return null;
  const cleaned = rawDateStr.replace(/[^\w\/\-\.]/g, ' ').trim();
  const tokens = cleaned.split(/\s+/);

  for (const token of tokens) {
    // Check if token looks like a date format (with or without slashes)
    const m = token.match(/(\w{1,2})[\/\-\.](\w{1,2})[\/\-\.](\w{4})/);
    if (m) {
      let dStr = m[1];
      let mStr = m[2];
      let yStr = m[3];
      const rules = [];

      // Correct digits in day
      dStr = dStr.split('').map((c, idx) => {
        if (!/[0-9]/.test(c) && CHAR_TO_DIGIT[c]) {
          rules.push(`d_${idx}_${c}->${CHAR_TO_DIGIT[c]}`);
          return CHAR_TO_DIGIT[c];
        }
        return c;
      }).join('');

      // Correct digits in month
      mStr = mStr.split('').map((c, idx) => {
        if (!/[0-9]/.test(c) && CHAR_TO_DIGIT[c]) {
          rules.push(`m_${idx}_${c}->${CHAR_TO_DIGIT[c]}`);
          return CHAR_TO_DIGIT[c];
        }
        return c;
      }).join('');

      // Correct digits in year
      yStr = yStr.split('').map((c, idx) => {
        if (!/[0-9]/.test(c) && CHAR_TO_DIGIT[c]) {
          rules.push(`y_${idx}_${c}->${CHAR_TO_DIGIT[c]}`);
          return CHAR_TO_DIGIT[c];
        }
        return c;
      }).join('');

      const day = parseInt(dStr, 10);
      const month = parseInt(mStr, 10);
      const year = parseInt(yStr, 10);

      if (!isNaN(day) && !isNaN(month) && !isNaN(year) &&
          day >= 1 && day <= 31 && month >= 1 && month <= 12 && year >= 1920 && year <= 2080) {
        const normalized = `${String(day).padStart(2, '0')}/${String(month).padStart(2, '0')}/${year}`;
        return {
          original: rawDateStr,
          corrected: normalized,
          day, month, year,
          rulesApplied: rules,
          confidencePenalty: Math.min(0.2, rules.length * 0.05),
          isValid: true
        };
      }
    }

    // Unspaced 8-digit date (e.g. 04011970 or O401197O)
    if (token.length === 8 && /^[0-9A-Za-z]{8}$/.test(token)) {
      const rules = [];
      const correctedDigits = token.split('').map((c, idx) => {
        if (!/[0-9]/.test(c) && CHAR_TO_DIGIT[c]) {
          rules.push(`unspaced_${idx}_${c}->${CHAR_TO_DIGIT[c]}`);
          return CHAR_TO_DIGIT[c];
        }
        return c;
      }).join('');

      if (/^\d{8}$/.test(correctedDigits)) {
        const day = parseInt(correctedDigits.slice(0, 2), 10);
        const month = parseInt(correctedDigits.slice(2, 4), 10);
        const year = parseInt(correctedDigits.slice(4, 8), 10);

        if (day >= 1 && day <= 31 && month >= 1 && month <= 12 && year >= 1920 && year <= 2080) {
          const normalized = `${String(day).padStart(2, '0')}/${String(month).padStart(2, '0')}/${year}`;
          return {
            original: rawDateStr,
            corrected: normalized,
            day, month, year,
            rulesApplied: rules,
            confidencePenalty: Math.min(0.2, rules.length * 0.05),
            isValid: true
          };
        }
      }
    }
  }

  return null;
}

module.exports = {
  correctPanCandidate,
  correctAadhaarCandidate,
  correctDrivingLicenseCandidate,
  correctPassportCandidate,
  correctDateCandidate
};
