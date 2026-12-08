/**
 * Document Authenticity & Anti-Fraud Verification Engine
 * Implements mathematical checksums, structural schema validations,
 * legal issuer verification, and chronological integrity checks for Indian Identity Documents.
 */

// -----------------------------------------------------------------------------
// 1. VERHOEFF ALGORITHM (Official UIDAI 12-Digit Checksum)
// Dihedral group D5 multiplication and permutation matrices
// -----------------------------------------------------------------------------
const VERHOEFF_D = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
  [1, 2, 3, 4, 0, 6, 7, 8, 9, 5],
  [2, 3, 4, 0, 1, 7, 8, 9, 5, 6],
  [3, 4, 0, 1, 2, 8, 9, 5, 6, 7],
  [4, 0, 1, 2, 3, 9, 5, 6, 7, 8],
  [5, 9, 8, 7, 6, 0, 4, 3, 2, 1],
  [6, 5, 9, 8, 7, 1, 0, 4, 3, 2],
  [7, 6, 5, 9, 8, 2, 1, 0, 4, 3],
  [8, 7, 6, 5, 9, 3, 2, 1, 0, 4],
  [9, 8, 7, 6, 5, 4, 3, 2, 1, 0]
];

const VERHOEFF_P = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
  [1, 5, 7, 6, 2, 8, 3, 0, 9, 4],
  [5, 8, 0, 3, 7, 9, 6, 1, 4, 2],
  [8, 9, 1, 6, 0, 4, 3, 5, 2, 7],
  [9, 4, 5, 3, 1, 2, 6, 8, 7, 0],
  [4, 2, 8, 6, 5, 7, 3, 9, 0, 1],
  [2, 7, 9, 3, 8, 0, 6, 4, 1, 5],
  [7, 0, 4, 6, 9, 1, 3, 2, 5, 8]
];

function validateVerhoeff(numStr) {
  if (!numStr || typeof numStr !== 'string') return false;
  const clean = numStr.replace(/\D/g, '');
  if (clean.length !== 12) return false;
  // Aadhaar numbers never start with 0 or 1
  if (clean[0] === '0' || clean[0] === '1') return false;

  let c = 0;
  const inverted = clean.split('').reverse().map(Number);
  for (let i = 0; i < inverted.length; i++) {
    c = VERHOEFF_D[c][VERHOEFF_P[i % 8][inverted[i]]];
  }
  return c === 0;
}

// -----------------------------------------------------------------------------
// 2. ICAO DOC 9303 CHECK DIGIT ALGORITHM (Passports)
// Weighted sum modulo 10 with weights [7, 3, 1]
// -----------------------------------------------------------------------------
function validateIcaoCheckDigit(data, checkDigitChar) {
  if (!data || checkDigitChar === undefined || checkDigitChar === null) return false;
  const weights = [7, 3, 1];
  let sum = 0;
  for (let i = 0; i < data.length; i++) {
    const ch = data[i].toUpperCase();
    let val = 0;
    if (ch >= '0' && ch <= '9') val = parseInt(ch, 10);
    else if (ch >= 'A' && ch <= 'Z') val = ch.charCodeAt(0) - 55;
    else if (ch === '<') val = 0;
    sum += val * weights[i % 3];
  }
  return (sum % 10) === parseInt(checkDigitChar, 10);
}

// -----------------------------------------------------------------------------
// -----------------------------------------------------------------------------
// 3. INDIAN STATES & UNION TERRITORIES (ISO 3166-2:IN)
// -----------------------------------------------------------------------------
const VALID_INDIAN_STATES = new Set([
  'AN', 'AP', 'AR', 'AS', 'BR', 'CH', 'CG', 'DD', 'DN', 'DL',
  'GA', 'GJ', 'HR', 'HP', 'JH', 'JK', 'KA', 'KL', 'LA', 'LD',
  'MH', 'ML', 'MN', 'MP', 'MZ', 'NL', 'OD', 'PB', 'PY', 'RJ',
  'SK', 'TN', 'TR', 'TS', 'UK', 'UP', 'WB'
]);

/**
 * Valid Indian Postal Circle PIN Code Prefixes by State/UT
 * First 2 digits of a 6-digit PIN code define the postal circle.
 */
const STATE_POSTAL_PREFIXES = {
  'DL': ['11'],
  'HR': ['12', '13'],
  'PB': ['14', '15', '16'],
  'CH': ['16'],
  'HP': ['17'],
  'JK': ['18', '19'],
  'LA': ['19'],
  'UP': ['20', '21', '22', '23', '24', '25', '26', '27', '28'],
  'UK': ['24', '26'],
  'RJ': ['30', '31', '32', '33', '34'],
  'GJ': ['36', '37', '38', '39'],
  'DD': ['36', '39'],
  'DN': ['39'],
  'MH': ['40', '41', '42', '43', '44'],
  'GA': ['40'],
  'MP': ['45', '46', '47', '48'],
  'CG': ['49'],
  'TS': ['50'],
  'AP': ['51', '52', '53'],
  'KA': ['56', '57', '58', '59'],
  'TN': ['60', '61', '62', '63', '64'],
  'PY': ['60'],
  'KL': ['67', '68', '69'],
  'LD': ['68'],
  'WB': ['70', '71', '72', '73', '74'],
  'AN': ['74'],
  'OD': ['75', '76', '77'],
  'AS': ['78'],
  'AR': ['79'],
  'MN': ['79'],
  'ML': ['79'],
  'MZ': ['79'],
  'NL': ['79'],
  'TR': ['79'],
  'BR': ['80', '81', '82', '83', '84', '85'],
  'JH': ['81', '82', '83']
};

// -----------------------------------------------------------------------------
// 4. DATE HELPER & CALENDAR INTEGRITY
// -----------------------------------------------------------------------------
function isLeapYear(year) {
  return (year % 4 === 0 && year % 100 !== 0) || (year % 400 === 0);
}

function getDaysInMonth(month, year) {
  const days = [0, 31, isLeapYear(year) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return days[month] || 0;
}

function parseDateParts(dateStr) {
  if (!dateStr || typeof dateStr !== 'string') return null;
  const m = dateStr.match(/\b(\d{1,2})[\/\-\.](\d{1,2})[\/\-\.](\d{4})\b/);
  if (!m) return null;
  const day = parseInt(m[1], 10);
  const month = parseInt(m[2], 10);
  const year = parseInt(m[3], 10);
  if (day < 1 || day > 31 || month < 1 || month > 12 || year < 1920 || year > 2080) return null;

  const maxDays = getDaysInMonth(month, year);
  const isCalendarValid = day >= 1 && day <= maxDays;

  return {
    day,
    month,
    year,
    isCalendarValid,
    maxDays,
    date: new Date(year, month - 1, day)
  };
}

/**
 * Scans all dates in extracted fields and raw OCR text to find impossible calendar dates.
 * Detects fabricated dates like 31-02-2003, 30-02-2024, 31-04-2022, etc.
 */
function findImpossibleDates(extractedFields = {}, rawText = '') {
  const badDates = [];

  const dateFieldKeys = ['dob', 'issueDate', 'expiryDate', 'validTill'];
  for (const key of dateFieldKeys) {
    const val = extractedFields[key];
    if (val && typeof val === 'string') {
      const parsed = parseDateParts(val);
      if (parsed && !parsed.isCalendarValid) {
        badDates.push({ field: key, value: val, day: parsed.day, month: parsed.month, year: parsed.year, maxDays: parsed.maxDays });
      }
    }
  }

  const textMatches = (rawText || '').match(/\b(\d{1,2})[\/\-\.](\d{1,2})[\/\-\.](\d{4})\b/g) || [];
  for (const m of textMatches) {
    const parsed = parseDateParts(m);
    if (parsed && !parsed.isCalendarValid) {
      if (!badDates.some(b => b.value === m)) {
        badDates.push({ field: 'text', value: m, day: parsed.day, month: parsed.month, year: parsed.year, maxDays: parsed.maxDays });
      }
    }
  }

  return badDates;
}

// -----------------------------------------------------------------------------
// 5. DOCUMENT-SPECIFIC AUTHENTICITY VALIDATORS
// -----------------------------------------------------------------------------

/**
 * Validates Aadhaar Authenticity
 */
function validateAadhaarAuthenticity(extractedFields = {}, rawText = '', visualConfidence = 0) {
  const issues = [];
  const text = (rawText || '').toLowerCase();
  const aadhaarNumber = extractedFields.aadhaarNumber || '';

  // Check 1: Explicit Official Issuing Authority Text (English, Hindi, and Regional Scripts)
  const hasOfficialIssuerText = (
    text.includes('government of india') ||
    text.includes('govt of india') ||
    text.includes('govt. of india') ||
    text.includes('भारत सरकार') ||
    text.includes('unique identification') ||
    text.includes('uidai') ||
    text.includes('विशिष्ट पहचान') ||
    text.includes('mera aadhaar') ||
    text.includes('meri pehchan') ||
    text.includes('मेरी पहचान') ||
    text.includes('आम आदमी का अधिकार') ||
    text.includes('help@uidai') ||
    text.includes('uidai.gov.in') ||
    text.includes('1947') ||
    text.includes('enrolment') ||
    text.includes('enrollment') ||
    // Telugu
    text.includes('భారత ప్రభుత్వం') ||
    text.includes('విశిష్ట గుర్తింపు') ||
    text.includes('నా ఆధార్') ||
    text.includes('గుర్తింపు') ||
    // Tamil
    text.includes('இந்திய அரசு') ||
    text.includes('தனித்துவ அடையாள') ||
    text.includes('என் ஆதார்') ||
    // Kannada
    text.includes('ಭಾರತ ಸರ್ಕಾರ') ||
    text.includes('ವಿಶಿಷ್ಟ ಗುರುತಿನ') ||
    text.includes('ನನ್ನ ಆಧಾರ್') ||
    // Malayalam
    text.includes('ഭാരത സർക്കാർ') ||
    text.includes('എന്റെ ആധാർ') ||
    // Bengali
    text.includes('ভারত সরকার') ||
    text.includes('আমার আধার') ||
    // Keywords / slogans
    text.includes('aadhaar') ||
    text.includes('aadhar') ||
    text.includes('आधार') ||
    text.includes('ஆதார்') ||
    text.includes('ఆధార్') ||
    text.includes('ಆಧಾರ್')
  );

  // Check 2: Verhoeff Mathematical Checksum on 12-digit number
  let isChecksumValid = false;
  let hasFound12DigitNumber = false;
  let isChecksumFailed = false;

  if (aadhaarNumber) {
    hasFound12DigitNumber = true;
    isChecksumValid = validateVerhoeff(aadhaarNumber);
    if (!isChecksumValid) {
      issues.push(`Aadhaar number (${aadhaarNumber.slice(0, 4)} XXXX XXXX) failed the official UIDAI Verhoeff mathematical checksum.`);
      isChecksumFailed = true;
    }
  } else {
    // If not extracted, check all 12-digit numbers in rawText
    const matches = rawText.match(/\b\d{4}\s?\d{4}\s?\d{4}\b/g) || [];
    if (matches.length > 0) {
      hasFound12DigitNumber = true;
      for (const m of matches) {
        if (validateVerhoeff(m)) {
          isChecksumValid = true;
          break;
        }
      }
      if (!isChecksumValid) {
        issues.push('The 12-digit number found on the card failed the UIDAI Verhoeff mathematical checksum.');
        isChecksumFailed = true;
      }
    }
  }

  // Check 3: Virtual ID (VID) presence
  const hasVid = Boolean(extractedFields.vid || /(?:vid|virtual\s*id|\b\d{4}\s?\d{4}\s?\d{4}\s?\d{4}\b)/i.test(rawText));

  // Check 4: Mandatory Demographics (DOB/YOB & Gender)
  const hasDob = Boolean(extractedFields.dob || /(?:dob|date\s*of\s*birth|year\s*of\s*birth|yob|जन्म|తేదీ|పుట్టిన)/i.test(rawText));
  const hasGender = Boolean(extractedFields.gender || /(?:male|female|transgender|पुरुष|महिला|పురుషుడు|స్త్రీ)/i.test(rawText));
  if (!hasDob && !hasGender && !isChecksumValid) {
    issues.push('Missing mandatory demographic identity markers (Date of Birth and Gender).');
  }

  // Check 5: Calendar Integrity of all dates on document
  const impossibleDates = findImpossibleDates(extractedFields, rawText);
  let hasImpossibleDate = false;
  if (impossibleDates.length > 0) {
    const details = impossibleDates.map(d => `${d.value} (Month ${d.month} has maximum ${d.maxDays} days)`).join(', ');
    issues.push(`Impossible calendar date detected: ${details}. Authentic government-issued Aadhaar cards never contain invalid calendar dates.`);
    hasImpossibleDate = true;
  }

  // Multi-Tier Issuing Authority Verification (Camera Scan & Crop Resilient):
  // When a user snaps an image via mobile camera scanner, top margins ("Government of India")
  // are frequently cropped or blurred by camera framing.
  // Genuine authority is established if:
  //   a) Official issuer text or regional slogan is visible, OR
  //   b) Mathematical Verhoeff checksum PASSES on a valid 12-digit Aadhaar number, OR
  //   c) 16-digit Virtual ID (VID) is present along with demographics and visual model agreement.
  const hasIssuerEvidence = hasOfficialIssuerText || (isChecksumValid && (hasDob || hasGender || visualConfidence >= 0.65)) || (hasVid && visualConfidence >= 0.70);

  if (!hasIssuerEvidence) {
    issues.push('Missing official Government of India / UIDAI issuing authority markers or mathematical Verhoeff credentials. The card appears to be an unofficial or synthetic mock-up.');
  }

  // Critical Failure occurs strictly when:
  // 1. Verhoeff mathematical checksum explicitly FAILS (proves invalid/counterfeit number)
  // 2. An impossible calendar date is detected (e.g. Feb 31)
  // 3. Complete absence of issuer evidence (no text, no Verhoeff-valid number, no VID, low visual confidence)
  // 4. Missing demographic markers on a card that lacks Verhoeff proof
  const isCriticalFailure = isChecksumFailed || hasImpossibleDate || !hasIssuerEvidence || (!hasDob && !hasGender && !isChecksumValid);

  return {
    isAuthentic: !isCriticalFailure && issues.length === 0,
    isCriticalFailure,
    issues,
    explanation: issues.join(' ')
  };
}

/**
 * Validates PAN Card Authenticity
 */
function validatePanAuthenticity(extractedFields = {}, rawText = '', visualConfidence = 0) {
  const issues = [];
  const text = (rawText || '').toLowerCase();
  let pan = (extractedFields.panNumber || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!pan) {
    const panMatch = rawText.match(/\b([A-Z]{5}[0-9]{4}[A-Z])\b/i);
    if (panMatch) pan = panMatch[1].toUpperCase();
  }
  const fullName = extractedFields.fullName || '';
  const fatherName = extractedFields.fatherName || '';

  // Check 1: Mandatory Official Issuer check (Must be Income Tax Department / Government of India)
  // "Permanent Account Number Card" or "PAN CARD" alone is just a document title, not an issuing authority!
  const hasOfficialIssuer = (
    text.includes('income tax department') ||
    text.includes('incometax') ||
    text.includes('आयकर विभाग') ||
    text.includes('government of india') ||
    text.includes('govt. of india') ||
    text.includes('govt of india') ||
    text.includes('भारत सरकार')
  );

  let hasEntityMismatch = false;
  let hasSurnameMismatch = false;

  // Check 2: 10-char PAN Schema & 4th Character Legal Entity Status
  if (pan) {
    if (pan.length !== 10) {
      issues.push(`Invalid PAN length (${pan.length} characters). Standard PAN must be exactly 10 characters.`);
    } else {
      const validStatus = new Set(['P', 'C', 'H', 'A', 'B', 'G', 'J', 'L', 'F', 'T']);
      const statusChar = pan[3];
      if (!validStatus.has(statusChar)) {
        issues.push(`Invalid 4th character '${statusChar}' in PAN. Legal status must be one of: P (Individual), C (Company), H (HUF), F (Firm).`);
        hasEntityMismatch = true;
      }

      // Check 3: Entity consistency - Individual cards have Father's Name or DOB
      const hasIndividualCues = Boolean(fatherName || text.includes('father') || text.includes('पिता') || text.includes('birth') || text.includes('dob'));
      if (hasIndividualCues && statusChar !== 'P') {
        issues.push(`Entity Status Mismatch: Cardholder has individual/father attributes, but PAN 4th character '${statusChar}' designates a non-individual entity (e.g. Firm/Company). Genuine individual PAN must have 'P'.`);
        hasEntityMismatch = true;
      } else if (statusChar === 'P' && fullName) {
        // Check 4: 5th character Surname initial match (Official Income Tax Department Allocation Rule)
        // Under Section 139A & Rule 114, for an Individual ('P'), the 5th character is STRICTLY
        // the first character of the cardholder's LAST NAME (SURNAME).
        const candidateParts = fullName.trim().toUpperCase().split(/\s+/).filter(p => p.length >= 2);
        const fatherParts = (fatherName || '').trim().toUpperCase().split(/\s+/).filter(p => p.length >= 2);
        const actual5thChar = pan[4];

        if (candidateParts.length >= 2) {
          // Case A: Cardholder and Father share a common family surname
          // E.g. Candidate "ROHIT KUMAR" and Father "SURESH KUMAR" -> shared surname is "KUMAR" (initial K)
          // E.g. Candidate "PARASA BALAJI SRI RAM" and Father "KUMAR RAJU PARASA" -> shared surname is "PARASA" (initial P)
          const sharedNames = candidateParts.filter(cp => fatherParts.includes(cp));
          let expectedInitials = [];

          if (sharedNames.length > 0) {
            expectedInitials = sharedNames.map(sn => sn[0]);
          } else if (candidateParts.length >= 3) {
            // Multi-word name without shared father word: allow last word (standard) or first word (South Indian house name)
            expectedInitials = [candidateParts[candidateParts.length - 1][0], candidateParts[0][0]];
          } else {
            // Standard 2-word name (e.g. "ROHIT KUMAR"):
            // The first word is the Given Name ("ROHIT"), and the last word is the Surname ("KUMAR").
            // The 5th character MUST match the surname initial ('K'), NEVER the given name initial ('R').
            const surname = candidateParts[candidateParts.length - 1];
            expectedInitials = [surname[0]];
          }

          if (!expectedInitials.includes(actual5thChar)) {
            const expectedStr = expectedInitials.join("' or '");
            issues.push(`PAN 5th character '${actual5thChar}' does not match cardholder surname initial (expected '${expectedStr}' from surname in '${fullName}').`);
            hasSurnameMismatch = true;
          }
        } else if (candidateParts.length === 1) {
          // Single-word name (e.g. "SAMAD"): Income Tax Dept uses the first letter of the single name
          const singleName = candidateParts[0];
          if (actual5thChar !== singleName[0]) {
            issues.push(`PAN 5th character '${actual5thChar}' does not match cardholder single name initial (expected '${singleName[0]}' from '${fullName}').`);
            hasSurnameMismatch = true;
          }
        }
      }
    }
  }

  // Check 5: Mandatory DOB on individual card
  const hasDob = Boolean(extractedFields.dob || /(?:date\s*of\s*birth|dob|जन्म)/i.test(rawText));
  if (!hasDob && (fatherName || text.includes('father') || text.includes('पिता'))) {
    issues.push('Missing mandatory Date of Birth field required on authentic individual PAN cards.');
  }

  // Check 6: Modern QR PAN Card Bilingual Statutory Layout Check
  // All authentic post-2017 QR PAN cards are strictly bilingual (Hindi & English).
  // Mock templates frequently produce bare English-only field labels without official Devanagari headers,
  // whereas authentic cards have Devanagari characters, bilingual slashes/pipes ('/ Name', '| Name'),
  // or official e-PAN statutory citations (e-PAN, Section 139A, Rule 114, Enhanced QR, Digitally signed).
  let hasLayoutAnomaly = false;
  const hasHindiLabels = /(?:स्थायी|नाम|पिता|जन्म|तारीख|हस्ताक्षर)/.test(rawText);
  const isOfficialOrBilingual = hasHindiLabels ||
    text.includes('स्थायी लेखा') ||
    text.includes('e-pan') ||
    text.includes('electronic permanent account number') ||
    text.includes('income tax act') ||
    text.includes('section 139a') ||
    text.includes('rule 114') ||
    text.includes('enhanced qr') ||
    text.includes('digitally signed') ||
    /(?:[\/\|]\s*name|[\/\|]\s*father|[\/\|]\s*date|[\/\|]\s*gender|[\/\|]\s*signature)/i.test(rawText);

  const isEnglishOnlyFields = /(?:^|[^\w])Name(?:[^\w]|$)/i.test(rawText) &&
    /(?:^|[^\w])Father'?s?\s*Name/i.test(rawText) &&
    /(?:^|[^\w])Date\s*of\s*Birth/i.test(rawText);

  if (isEnglishOnlyFields && !isOfficialOrBilingual) {
    issues.push('Layout Anomaly: Modern Indian PAN cards are strictly bilingual. Card is missing official Devanagari statutory field headers (स्थायी लेखा संख्या कार्ड, नाम, पिता का नाम, जन्म की तारीख).');
    hasLayoutAnomaly = true;
  }

  // Check 7: Calendar Integrity of all dates on document
  const impossibleDates = findImpossibleDates(extractedFields, rawText);
  let hasImpossibleDate = false;
  if (impossibleDates.length > 0) {
    const details = impossibleDates.map(d => `${d.value} (Month ${d.month} has maximum ${d.maxDays} days)`).join(', ');
    issues.push(`Impossible calendar date detected: ${details}. Authentic government-issued PAN cards never contain invalid calendar dates.`);
    hasImpossibleDate = true;
  }

  // Multi-tier issuing authority verification (Camera Scan & Crop Resilient):
  // When captured via camera scanner, top text ("Income Tax Department") may be framed out.
  // Genuine authority is established if:
  //   a) Official issuer text is visible, OR
  //   b) Valid 10-char PAN matches legal entity status ('P'), cardholder surname matches 5th char,
  //      calendar dates are valid, and visual model or bilingual statutory labels confirm card.
  const hasIssuerEvidence = hasOfficialIssuer || (
    pan && pan.length === 10 &&
    !hasEntityMismatch &&
    !hasSurnameMismatch &&
    !hasImpossibleDate &&
    (visualConfidence >= 0.65 || hasHindiLabels || text.includes('permanent account') || text.includes('स्थायी लेखा'))
  );

  if (!hasIssuerEvidence) {
    issues.push('Missing official Income Tax Department / Government of India issuing authority headers. The card appears to be an unofficial or synthetic mock-up.');
  }

  const isCriticalFailure = Boolean(!hasIssuerEvidence || hasEntityMismatch || hasSurnameMismatch || hasLayoutAnomaly || hasImpossibleDate || (pan && pan.length !== 10));

  return {
    isAuthentic: !isCriticalFailure && issues.length === 0,
    isCriticalFailure,
    issues,
    explanation: issues.join(' ')
  };
}

/**
 * Validates Driving Licence Authenticity
 */
function validateDrivingLicenseAuthenticity(extractedFields = {}, rawText = '', visualConfidence = 0) {
  const issues = [];
  const text = (rawText || '').toLowerCase();
  let dl = (extractedFields.dlNumber || '').toUpperCase().replace(/[\s\-_]/g, '');

  if (!dl) {
    const dlMatch = rawText.match(/\b([A-Z]{2}[0-9\s]{11,16})\b/i) || rawText.match(/\b([A-Z]{2}\d{2}\s?\d{4}\s?\d{6,7})\b/i);
    if (dlMatch) {
      dl = dlMatch[1].toUpperCase().replace(/[\s\-_]/g, '');
    }
  }

  // Check 1: Official State/Union Issuer
  // "DRIVING LICENSE" alone is just a document title, not an issuing authority!
  const hasOfficialIssuer = (
    text.includes('transport department') ||
    text.includes('transport authority') ||
    text.includes('government of') ||
    text.includes('govt. of') ||
    text.includes('govt of') ||
    text.includes('indian union') ||
    text.includes('union of india') ||
    /\bunion\s+of\s+[a-z]{3,6}\b[\s\S]{0,20}\bdriving\s+licen[cs]e\b/i.test(text) ||
    text.includes('union driving licence') ||
    text.includes('parivahan') ||
    text.includes('rto') ||
    text.includes('authorisation to drive') ||
    text.includes('authorization to drive') ||
    text.includes('sarathi') ||
    text.includes('form 7') ||
    text.includes('state transport') ||
    text.includes('motor vehicle')
  );

  // Check 2: Indian State/UT code validation
  let isStateCodeValid = true;
  let stateCode = null;
  if (dl && dl.length >= 4) {
    stateCode = dl.slice(0, 2);
    if (!VALID_INDIAN_STATES.has(stateCode)) {
      issues.push(`Invalid State/UT code '${stateCode}' in licence number. Must be a valid Indian State code.`);
      isStateCodeValid = false;
    }
    const rtoCode = dl.slice(2, 4);
    if (!/^\d{2}$/.test(rtoCode)) {
      issues.push(`Invalid RTO code '${rtoCode}'. Must be numeric digits.`);
      isStateCodeValid = false;
    }

    // Check MoRTH Standard Format (2 Letters + 13 Digits = 15 characters, e.g. UP2420240004578)
    // Structure: State(2) + RTO(2) + Issue Year(4) + Unique Serial(7)
    if (/^[A-Z]{2}\d{13}$/.test(dl)) {
      const embeddedYear = parseInt(dl.slice(4, 8), 10);
      const currentYear = new Date().getFullYear();
      if (embeddedYear < 1990 || embeddedYear > currentYear) {
        issues.push(`Invalid Issue Year (${embeddedYear}) embedded in driving licence number. Must be between 1990 and ${currentYear}.`);
      }
    } else if (/^[A-Z]{2}\d{2}(?:19|20)\d{2}\d{6}$/.test(dl)) {
      // 14-character format with 4-digit year + 6-digit serial (e.g. UP24 2024004578)
      issues.push(`Invalid Driving Licence Number Format: '${dl}' has only 6 digits in the serial number. MoRTH national standard mandates a 7-digit serial number (total 15 characters: State(2) + RTO(2) + Year(4) + 7-digit Serial).`);
    } else if (!/^[A-Z]{2}\d{11,14}$/.test(dl) && !/^[A-Z]{2}[0-9A-Z]{9,15}$/.test(dl)) {
      issues.push(`Driving licence number '${dl}' does not match standard Indian format (State Code + 11-13 digits).`);
    }
  }

  // Check 3: Mandatory Statutory Entitlement Fields (DOB, Validity/Issue Date)
  const hasFormattedDates = /\b\d{1,2}[\/\-\.]\d{1,2}[\/\-\.]\d{4}\b/.test(rawText);
  const hasDob = Boolean(extractedFields.dob || /(?:date\s*of\s*birth|of\s*birth|dob|जन्म)/i.test(rawText) || hasFormattedDates);
  const hasValidity = Boolean(extractedFields.validTill || extractedFields.issueDate || /(?:valid|validity|issue\s*date|जारी)/i.test(rawText) || hasFormattedDates);
  if (!hasDob && !hasValidity) {
    issues.push('Missing mandatory statutory driving entitlement fields (Date of Birth, Validity/Expiry Date, and Authorized Vehicle Class).');
  }

  // Check 4: Legal Age at Issue (>= 16-18 years) & Chronological Sanity
  let isChronologyValid = true;
  const dob = parseDateParts(extractedFields.dob);
  const issue = parseDateParts(extractedFields.issueDate);
  const expiry = parseDateParts(extractedFields.validTill);

  if (dob && issue && dob.isCalendarValid && issue.isCalendarValid) {
    const ageAtIssue = (issue.date - dob.date) / (1000 * 60 * 60 * 24 * 365.25);
    if (ageAtIssue < 16.0) {
      issues.push(`Driver age at licence issuance is ${ageAtIssue.toFixed(1)} years. Under Indian law, driving licences cannot be issued under age 16-18.`);
      isChronologyValid = false;
    }
  }

  if (issue && expiry && issue.isCalendarValid && expiry.isCalendarValid) {
    if (expiry.date <= issue.date) {
      issues.push('Chronological error: Expiry date is on or before the Date of Issue.');
      isChronologyValid = false;
    }
  }

  // Check 5: Calendar Integrity of all dates on document
  const impossibleDates = findImpossibleDates(extractedFields, rawText);
  let hasImpossibleDate = false;
  if (impossibleDates.length > 0) {
    const details = impossibleDates.map(d => `${d.value} (Month ${d.month} has maximum ${d.maxDays} days)`).join(', ');
    issues.push(`Impossible calendar date detected: ${details}. Authentic government-issued driving licences never contain invalid calendar dates.`);
    hasImpossibleDate = true;
  }

  // Check 6: Geographic Postal Circle vs Issuing State Mismatch
  let hasPostalMismatch = false;
  if (!stateCode) {
    if (text.includes('uttar pradesh') || text.includes('up24') || text.includes('up-24')) stateCode = 'UP';
    else if (text.includes('andhra pradesh')) stateCode = 'AP';
    else if (text.includes('maharashtra')) stateCode = 'MH';
    else if (text.includes('karnataka')) stateCode = 'KA';
    else if (text.includes('tamil nadu')) stateCode = 'TN';
    else if (text.includes('delhi')) stateCode = 'DL';
    else if (text.includes('telangana')) stateCode = 'TS';
  }

  if (stateCode && STATE_POSTAL_PREFIXES[stateCode]) {
    const allowedPrefixes = STATE_POSTAL_PREFIXES[stateCode];
    const pinMatches = rawText.match(/\b([1-9][0-9]{5})\b/g) || [];
    for (const pin of pinMatches) {
      const pinPrefix = pin.slice(0, 2);
      if (!allowedPrefixes.includes(pinPrefix)) {
        issues.push(`Geographic Postal Conflict: Document issuing authority is State '${stateCode}' (valid PIN prefix ${allowedPrefixes[0]}-${allowedPrefixes[allowedPrefixes.length - 1]}), but address contains PIN code ${pin} belonging to a different postal circle (${pinPrefix}).`);
        hasPostalMismatch = true;
        break;
      }
    }
  }

  // Check 7: Typo in Statutory Field Terminology (e.g. "Organ Donar" vs "Organ Donor")
  let hasStatutoryTypo = false;
  if (/\borgan\s*dona[ra]\b/i.test(text)) {
    if (text.includes('donar')) {
      issues.push("Statutory Spelling Error: 'Organ Donar' found on licence (official statutory term is 'Organ Donor'). Genuine government templates do not contain spelling errors.");
      hasStatutoryTypo = true;
    }
  }

  // Multi-tier issuing authority verification (Camera Scan & Crop Resilient):
  // When captured via camera scanner, top header ("Indian Union Driving Licence / State")
  // may be framed out by user. Genuine authority is established if:
  //   a) Official issuer text is visible, OR
  //   b) Valid State/UT RTO format, mandatory dates, chronological sanity, no impossible dates,
  //      no postal mismatch, no typos, and visual model confirms card.
  const hasIssuerEvidence = hasOfficialIssuer || (
    isStateCodeValid &&
    dl && dl.length >= 14 &&
    hasDob &&
    hasValidity &&
    isChronologyValid &&
    !hasImpossibleDate &&
    !hasPostalMismatch &&
    !hasStatutoryTypo &&
    visualConfidence >= 0.65
  );

  if (!hasIssuerEvidence) {
    issues.push('Missing official State Government or Transport Department issuing authority markers. Document appears to be an unofficial or synthetic mock-up.');
  }

  const isCriticalFailure = !hasIssuerEvidence || (!hasDob && !hasValidity) || !isStateCodeValid || !isChronologyValid || hasImpossibleDate || hasPostalMismatch || hasStatutoryTypo;

  return {
    isAuthentic: !isCriticalFailure && issues.length === 0,
    isCriticalFailure,
    issues,
    explanation: issues.join(' ')
  };
}

/**
 * Validates Passport Authenticity
 */
function validatePassportAuthenticity(extractedFields = {}, rawText = '', visualConfidence = 0) {
  const issues = [];
  const text = (rawText || '').toLowerCase();
  let pno = (extractedFields.passportNumber || '').toUpperCase().replace(/[\s\-_]/g, '');

  if (!pno) {
    const pMatch = rawText.match(/\b([A-PR-WYZ][0-9]{7})\b/i);
    if (pMatch) pno = pMatch[1].toUpperCase();
  }

  // Check 1: Official Issuer
  const hasOfficialIssuer = (
    text.includes('republic of india') ||
    text.includes('passport') ||
    text.includes('भारत गणराज्य') ||
    text.includes('p<ind')
  );

  if (!hasOfficialIssuer) {
    issues.push('Missing Republic of India passport issuing authority markers.');
  }

  // Check 2: Passport Number Format & Dummy/Sequential Check
  let hasDummyNumber = false;
  if (pno) {
    if (!/^[A-PR-WYZ][0-9]{7}$/.test(pno)) {
      issues.push(`Passport number '${pno}' does not match standard Indian passport format (1 letter followed by 7 digits).`);
    } else if (/^[A-Z](?:1234567|0000000|1111111|9999999|7654321|0123456)$/i.test(pno)) {
      issues.push(`Sequential placeholder passport number detected ('${pno}'). Dummy/mock serial numbers are not authentic government credentials.`);
      hasDummyNumber = true;
    }
  }

  // Check 3: Maximum 10-year Validity Rule (Indian Passports are valid for max 10 years for adults)
  const issue = parseDateParts(extractedFields.issueDate);
  const expiry = parseDateParts(extractedFields.expiryDate);
  if (issue && expiry && issue.isCalendarValid && expiry.isCalendarValid) {
    const validityYears = (expiry.date - issue.date) / (1000 * 60 * 60 * 24 * 365.25);
    if (validityYears > 10.5) {
      issues.push(`Passport validity duration of ${validityYears.toFixed(1)} years exceeds legal 10-year maximum under Indian Passport Rules.`);
    }
    if (expiry.date <= issue.date) {
      issues.push('Expiry date is on or before the date of issue.');
    }
  }

  // Check 4: Calendar Integrity of all dates on document
  const impossibleDates = findImpossibleDates(extractedFields, rawText);
  let hasImpossibleDate = false;
  if (impossibleDates.length > 0) {
    const details = impossibleDates.map(d => `${d.value} (Month ${d.month} has maximum ${d.maxDays} days)`).join(', ');
    issues.push(`Impossible calendar date detected: ${details}. Authentic Republic of India passports never contain invalid calendar dates.`);
    hasImpossibleDate = true;
  }

  // Check 5: Full 5-Point ICAO Doc 9303 MRZ Checksums
  const lines = (rawText || '').split(/[\r\n]+/)
    .map(l => l.replace(/[^A-Za-z0-9<]/g, '').trim());
  const mrzCandidate = lines.find(l => (l.length >= 28 && (l.includes('IND') || l.includes('<<')) && /\d{6}/.test(l)));

  let hasMrzChecksumFailure = false;
  if (mrzCandidate && mrzCandidate.length >= 28) {
    const l2 = mrzCandidate;
    const docNum = l2.slice(0, 9);
    const docCheck = l2.slice(9, 10);
    const dob = l2.slice(13, 19);
    const dobCheck = l2.slice(19, 20);
    const exp = l2.slice(21, 27);
    const expCheck = l2.slice(27, 28);

    if (/[0-9]/.test(docCheck) && !validateIcaoCheckDigit(docNum, docCheck)) {
      issues.push(`Passport number checksum failure in MRZ (computed check does not match '${docCheck}').`);
      hasMrzChecksumFailure = true;
    }
    if (/[0-9]/.test(dobCheck) && !validateIcaoCheckDigit(dob, dobCheck)) {
      issues.push(`Date of Birth checksum failure in MRZ (computed check does not match '${dobCheck}').`);
      hasMrzChecksumFailure = true;
    }
    if (/[0-9]/.test(expCheck) && !validateIcaoCheckDigit(exp, expCheck)) {
      issues.push(`Expiry date checksum failure in MRZ (computed check does not match '${expCheck}').`);
      hasMrzChecksumFailure = true;
    }

    // Check calendar integrity of MRZ DOB
    if (/^\d{6}$/.test(dob)) {
      const mYear = parseInt(dob.slice(0, 2), 10);
      const mMonth = parseInt(dob.slice(2, 4), 10);
      const mDay = parseInt(dob.slice(4, 6), 10);
      const fullYear = mYear > 30 ? 1900 + mYear : 2000 + mYear;
      const maxDays = getDaysInMonth(mMonth, fullYear);
      if (mDay < 1 || mDay > maxDays || mMonth < 1 || mMonth > 12) {
        issues.push(`Impossible calendar date in MRZ line 2 Date of Birth: Day ${mDay} in Month ${mMonth} (max ${maxDays} days).`);
        hasMrzChecksumFailure = true;
      }
    }

    if (l2.length >= 43) {
      const comp = l2.slice(0, 10) + l2.slice(13, 20) + l2.slice(21, 43);
      const compCheck = l2.slice(43, 44);
      if (/[0-9]/.test(compCheck) && !validateIcaoCheckDigit(comp, compCheck)) {
        issues.push(`Composite overall checksum failure in MRZ (computed check does not match '${compCheck}').`);
        hasMrzChecksumFailure = true;
      }
    }
  }

  const isCriticalFailure = !hasOfficialIssuer || hasMrzChecksumFailure || hasDummyNumber || hasImpossibleDate || (pno && !/^[A-PR-WYZ][0-9]{7}$/.test(pno));

  return {
    isAuthentic: !isCriticalFailure && issues.length === 0,
    isCriticalFailure,
    issues,
    explanation: issues.join(' ')
  };
}

/**
 * Master Authenticity Dispatcher
 */
function validateDocumentAuthenticity(targetType, extractedFields = {}, rawText = '', visualConfidence = 0) {
  switch (targetType) {
    case 'aadhaar':
      return validateAadhaarAuthenticity(extractedFields, rawText, visualConfidence);
    case 'pan':
      return validatePanAuthenticity(extractedFields, rawText, visualConfidence);
    case 'driving_license':
      return validateDrivingLicenseAuthenticity(extractedFields, rawText, visualConfidence);
    case 'passport':
      return validatePassportAuthenticity(extractedFields, rawText, visualConfidence);
    default:
      return { isAuthentic: true, isCriticalFailure: false, issues: [], explanation: '' };
  }
}

module.exports = {
  validateVerhoeff,
  validateIcaoCheckDigit,
  validateAadhaarAuthenticity,
  validatePanAuthenticity,
  validateDrivingLicenseAuthenticity,
  validatePassportAuthenticity,
  validateDocumentAuthenticity
};
