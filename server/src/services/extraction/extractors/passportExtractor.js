/**
 * Field-Level Extraction for Indian Passport
 * Fields: passportNumber, givenName, surname, nationality, dob, gender, placeOfBirth, issueDate, expiryDate.
 * Supports visual label parsing + ICAO Doc 9303 MRZ decoding + context error correction.
 */

const { findSpatiallyRelatedLines, findAnchorLine } = require('../spatialUtils');
const { correctPassportCandidate, correctDateCandidate } = require('../contextCorrector');
const { selectBestCandidate, BLOCKED_TOKENS, RELATION_AND_HEADER_PATTERN } = require('../candidateScorer');

/**
 * Standard Indian Passport MRZ Parser (ICAO Doc 9303 Type 3 / TD3)
 * Line 1: P<IND<SURNAME<<GIVEN<NAMES<<<<<<<<<<<<<<<<<<
 * Line 2: PASSPORT_NO<X IND YYMMDDSGYYMMDDS<<<<<<<<<<<<<<<X
 *
 * Resilient against:
 * - Leading/trailing pipe or scanner margin noise ('| ', '[ ', ':')
 * - '<' misrecognized as 'K', 'S', 'L', 'C', '(', '{'
 * - Digits misrecognized as letters ('I'/'l' for 9/1, 'O'/'Q' for 0, etc.)
 * - Check digit verification based on ICAO 7-3-1 weighting
 */

function verifyIcaoCheckDigit(digits6, checkChar) {
  const checkVal = parseInt(checkChar, 10);
  if (isNaN(checkVal)) return false;
  const weights = [7, 3, 1, 7, 3, 1];
  let sum = 0;
  for (let i = 0; i < 6; i++) {
    const d = parseInt(digits6[i], 10);
    if (isNaN(d)) return false;
    sum += d * weights[i];
  }
  return (sum % 10) === checkVal;
}

function resolveMrzDate(raw6, checkChar, defaultCentury = 1900) {
  if (!raw6 || raw6.length < 6) return null;

  const charReplacements = {
    'I': ['9', '1'],
    'l': ['1', '9'],
    'O': ['0'],
    'Q': ['0'],
    'D': ['0'],
    'S': ['5'],
    'Z': ['2'],
    'B': ['8']
  };

  function getPermutations(str) {
    if (str.length === 0) return [''];
    const firstChar = str[0];
    const restPerms = getPermutations(str.slice(1));
    const choices = charReplacements[firstChar] || (/[0-9]/.test(firstChar) ? [firstChar] : ['0']);
    const results = [];
    for (const c of choices) {
      for (const p of restPerms) {
        results.push(c + p);
      }
    }
    return results;
  }

  const permutations = getPermutations(raw6.substring(0, 6));
  let bestDigits = permutations[0];

  if (checkChar && /[0-9]/.test(checkChar)) {
    const verified = permutations.find(p => verifyIcaoCheckDigit(p, checkChar));
    if (verified) {
      bestDigits = verified;
    }
  }

  const yy = parseInt(bestDigits.substring(0, 2), 10);
  const mm = parseInt(bestDigits.substring(2, 4), 10);
  const dd = parseInt(bestDigits.substring(4, 6), 10);

  if (mm < 1 || mm > 12 || dd < 1 || dd > 31) return null;

  const fullYear = defaultCentury === 2000
    ? 2000 + yy
    : (yy > 35 ? 1900 + yy : 2000 + yy);

  return `${String(dd).padStart(2, '0')}/${String(mm).padStart(2, '0')}/${fullYear}`;
}

function parseMrz(lines) {
  const mrzResult = {
    line1: null,
    line2: null,
    passportNumber: null,
    surname: null,
    givenName: null,
    nationality: 'INDIAN',
    dob: null,
    gender: null,
    expiryDate: null
  };

  const cleanLines = lines
    .map(l => (typeof l === 'string' ? l : l.text || ''))
    .map(t => ({
      raw: t,
      clean: t.replace(/^[^A-Za-z0-9<]+/g, '').replace(/[^A-Za-z0-9<]+$/g, '').replace(/\s+/g, '')
    }));

  let l1Idx = -1;
  let l2Idx = -1;

  for (let i = 0; i < cleanLines.length; i++) {
    const cl = cleanLines[i].clean;
    if (/^P[<A-Z0-9]{0,2}IND/i.test(cl) || (/^P/i.test(cl) && cl.includes('IND') && (cl.includes('<<') || cl.includes('KK') || cl.includes('<K')))) {
      l1Idx = i;
      break;
    }
  }

  if (l1Idx !== -1) {
    mrzResult.line1 = cleanLines[l1Idx].clean;
    for (let j = l1Idx + 1; j <= Math.min(l1Idx + 3, cleanLines.length - 1); j++) {
      const cl = cleanLines[j].clean;
      if (/^[A-PR-WYZ0-9][0-9]{5,8}/i.test(cl) || (cl.includes('IND') && /\d{4,}/.test(cl))) {
        l2Idx = j;
        mrzResult.line2 = cl;
        break;
      }
    }
  }

  // Parse TD3 Line 1 (Names & Issuing State)
  if (mrzResult.line1) {
    const l1 = mrzResult.line1.toUpperCase();
    const indIdx = l1.indexOf('IND');
    if (indIdx !== -1) {
      const namePart = l1.substring(indIdx + 3);
      const parts = namePart.split(/<<|KK|<K|K<|LL|<L|L<|\(\(|\{\{/i);
      if (parts[0]) {
        mrzResult.surname = parts[0].replace(/[^A-Za-z]/g, '').trim().toUpperCase();
      }
      if (parts[1]) {
        const cleanGiven = parts[1].replace(/[<LCK]{2,}.*$/i, '').replace(/[^A-Za-z]/g, '').trim();
        mrzResult.givenName = cleanGiven.toUpperCase();
      }
    } else {
      const afterCountry = l1.replace(/^P<[A-Z]{3}/i, '').replace(/^P</i, '');
      const parts = afterCountry.split('<<');
      if (parts[0]) mrzResult.surname = parts[0].replace(/</g, ' ').replace(/[^A-Za-z\s]/g, '').trim().toUpperCase();
      if (parts[1]) mrzResult.givenName = parts[1].replace(/</g, ' ').replace(/[^A-Za-z\s]/g, '').trim().toUpperCase();
    }
  }

  // Parse TD3 Line 2 (Document Number, DOB, Sex, Expiry)
  if (mrzResult.line2) {
    const l2 = mrzResult.line2.toUpperCase();

    // Passport number at start (1 letter + 7 digits)
    const pnoMatch = l2.match(/^([A-PR-WYZ][0-9]{7})/i) || l2.match(/\b([A-PR-WYZ][0-9]{7})\b/i);
    if (pnoMatch) {
      mrzResult.passportNumber = pnoMatch[1].toUpperCase();
    }

    const indIdx = l2.indexOf('IND');
    if (indIdx !== -1) {
      const afterInd = l2.substring(indIdx + 3);
      const sexMatch = afterInd.match(/^([A-Z0-9]{6,8})([MF])([A-Z0-9]{6,8})/);
      if (sexMatch) {
        const rawDobWithCheck = sexMatch[1];
        const sex = sexMatch[2];
        const rawExpWithCheck = sexMatch[3];

        mrzResult.gender = sex === 'M' ? 'Male' : (sex === 'F' ? 'Female' : '');

        const dobRaw6 = rawDobWithCheck.substring(0, 6);
        const dobCheck = rawDobWithCheck.length > 6 ? rawDobWithCheck[6] : null;
        mrzResult.dob = resolveMrzDate(dobRaw6, dobCheck, 1900);

        const expRaw6 = rawExpWithCheck.substring(0, 6);
        const expCheck = rawExpWithCheck.length > 6 ? rawExpWithCheck[6] : null;
        mrzResult.expiryDate = resolveMrzDate(expRaw6, expCheck, 2000);
      }
    } else {
      const dobMatch = l2.match(/[A-Z<]{3}(\d{6})\d?([MFX<])(\d{6})/);
      if (dobMatch) {
        const dobStr = dobMatch[1];
        const sexChar = dobMatch[2];
        const expStr = dobMatch[3];

        const yy = parseInt(dobStr.substring(0, 2), 10);
        const mm = dobStr.substring(2, 4);
        const dd = dobStr.substring(4, 6);
        const fullYear = yy > 35 ? 1900 + yy : 2000 + yy;
        mrzResult.dob = `${dd}/${mm}/${fullYear}`;

        if (sexChar === 'M') mrzResult.gender = 'Male';
        else if (sexChar === 'F') mrzResult.gender = 'Female';

        const expYy = parseInt(expStr.substring(0, 2), 10);
        const expMm = expStr.substring(2, 4);
        const expDd = expStr.substring(4, 6);
        mrzResult.expiryDate = `${expDd}/${expMm}/20${String(expYy).padStart(2, '0')}`;
      }
    }
  }

  return mrzResult;
}

function extractPassportDocument(structuredOcr, rawText = '', lines = []) {
  const structuredLines = structuredOcr?.lines || [];
  const textLines = structuredLines.length > 0
    ? structuredLines
    : lines.map((l, idx) => ({ text: typeof l === 'string' ? l : l.text || '', lineNum: idx, confidence: 75 }));

  const fullText = rawText || textLines.map(l => l.text).join('\n');
  const mrz = parseMrz(textLines);

  // -------------------------------------------------------------
  // 1. PASSPORT NUMBER CANDIDATES
  // -------------------------------------------------------------
  const pnoCandidates = [];

  if (mrz.passportNumber) {
    pnoCandidates.push({
      rawText: mrz.line2,
      cleaned: mrz.passportNumber,
      ocrConfidence: 98,
      isValidPattern: true,
      confidencePenalty: 0,
      method: 'mrz_decoding'
    });
  }

  // Visual Passport regex: [A-PR-WYZ][0-9]{7}
  const pnoRegex = /\b([A-PR-WYZ][0-9]{7})\b/g;
  const pnoMatches = fullText.toUpperCase().match(pnoRegex) || [];
  for (const m of pnoMatches) {
    const corrected = correctPassportCandidate(m);
    if (corrected && corrected.isValid) {
      pnoCandidates.push({
        rawText: m,
        cleaned: corrected.corrected,
        ocrConfidence: 92,
        isValidPattern: true,
        confidencePenalty: corrected.confidencePenalty,
        method: 'visual_passport_regex'
      });
    }
  }

  // Visual label anchor "Passport No."
  for (const l of textLines) {
    if (/Passport\s*(?:No|Number|\.)/i.test(l.text)) {
      const match = l.text.match(/(?:Passport\s*(?:No|Number|\.)\s*[:\.\-]?\s*)([A-Z0-9]{7,9})/i);
      if (match) {
        const corrected = correctPassportCandidate(match[1]);
        if (corrected && corrected.isValid) {
          pnoCandidates.push({
            rawText: l.text,
            cleaned: corrected.corrected,
            ocrConfidence: l.confidence || 85,
            isValidPattern: true,
            confidencePenalty: corrected.confidencePenalty,
            method: 'visual_label_anchor'
          });
        }
      }
    }
  }

  // -------------------------------------------------------------
  // 2. NAME CANDIDATES (GIVEN NAME & SURNAME)
  // -------------------------------------------------------------
  const givenCandidates = [];
  const surnameCandidates = [];

  if (mrz.givenName) {
    givenCandidates.push({
      rawText: mrz.line1,
      cleaned: mrz.givenName,
      ocrConfidence: 96,
      isValidPattern: true,
      confidencePenalty: 0,
      method: 'mrz_decoding'
    });
  }

  if (mrz.surname) {
    surnameCandidates.push({
      rawText: mrz.line1,
      cleaned: mrz.surname,
      ocrConfidence: 96,
      isValidPattern: true,
      confidencePenalty: 0,
      method: 'mrz_decoding'
    });
  }

  // Visual anchors: "Given Name(s)", "Surname"
  for (let i = 0; i < textLines.length; i++) {
    const line = textLines[i];
    if (/\bGiven\s*Name/i.test(line.text)) {
      const inline = line.text.replace(/^.*Given\s*Name\(?s?\)?\s*[:;\-\.]?\s*/i, '').trim();
      if (inline.length > 2 && !RELATION_AND_HEADER_PATTERN.test(inline)) {
        givenCandidates.push({
          rawText: line.text,
          cleaned: inline.toUpperCase(),
          ocrConfidence: line.confidence || 85,
          isValidPattern: true,
          method: 'given_name_inline_anchor'
        });
      } else if (i + 1 < textLines.length) {
        const next = textLines[i + 1].text.trim();
        if (next && !RELATION_AND_HEADER_PATTERN.test(next)) {
          givenCandidates.push({
            rawText: next,
            cleaned: next.toUpperCase(),
            ocrConfidence: textLines[i + 1].confidence || 80,
            isValidPattern: true,
            method: 'given_name_next_line'
          });
        }
      }
    }

    if (/\bSurname\b/i.test(line.text) && !/Given/i.test(line.text)) {
      const inline = line.text.replace(/^.*Surname\s*[:;\-\.]?\s*/i, '').trim();
      if (inline.length > 2 && !RELATION_AND_HEADER_PATTERN.test(inline)) {
        surnameCandidates.push({
          rawText: line.text,
          cleaned: inline.toUpperCase(),
          ocrConfidence: line.confidence || 85,
          isValidPattern: true,
          method: 'surname_inline_anchor'
        });
      } else if (i + 1 < textLines.length) {
        const next = textLines[i + 1].text.trim();
        if (next && !RELATION_AND_HEADER_PATTERN.test(next)) {
          surnameCandidates.push({
            rawText: next,
            cleaned: next.toUpperCase(),
            ocrConfidence: textLines[i + 1].confidence || 80,
            isValidPattern: true,
            method: 'surname_next_line'
          });
        }
      }
    }
  }

  // -------------------------------------------------------------
  // 3. DATE EXTRACTION (DOB, ISSUE DATE, EXPIRY DATE)
  // -------------------------------------------------------------
  const dobCandidates = [];
  const issueCandidates = [];
  const expiryCandidates = [];

  if (mrz.dob) {
    dobCandidates.push({
      rawText: mrz.line2,
      cleaned: mrz.dob,
      ocrConfidence: 98,
      isValidPattern: true,
      method: 'mrz_decoding'
    });
  }
  if (mrz.expiryDate) {
    expiryCandidates.push({
      rawText: mrz.line2,
      cleaned: mrz.expiryDate,
      ocrConfidence: 98,
      isValidPattern: true,
      method: 'mrz_decoding'
    });
  }

  // Visual dates parsing (including multi-date rows and header-above rows)
  for (let i = 0; i < textLines.length; i++) {
    const l = textLines[i];
    const prevLine = i > 0 ? textLines[i - 1].text : '';
    const dateMatches = l.text.match(/\b\d{1,2}[\/\-\.]\d{1,2}[\/\-\.]\d{4}\b/g) || [];

    for (const d of dateMatches) {
      const corrected = correctDateCandidate(d);
      if (corrected && corrected.isValid) {
        const combinedContext = `${prevLine} ${l.text}`;

        if (/Date\s*of\s*Birth|DOB/i.test(combinedContext)) {
          dobCandidates.push({
            rawText: l.text,
            cleaned: corrected.corrected,
            ocrConfidence: l.confidence || 85,
            isValidPattern: true,
            method: 'dob_anchor'
          });
        } else if (/Date\s*of\s*Issue|Issue\s*Date/i.test(combinedContext) && !/Expiry/i.test(l.text)) {
          issueCandidates.push({
            rawText: l.text,
            cleaned: corrected.corrected,
            ocrConfidence: l.confidence || 85,
            isValidPattern: true,
            method: 'issue_anchor'
          });
        } else if (/Date\s*of\s*Expiry|Expiry\s*Date|Valid/i.test(combinedContext)) {
          expiryCandidates.push({
            rawText: l.text,
            cleaned: corrected.corrected,
            ocrConfidence: l.confidence || 85,
            isValidPattern: true,
            method: 'expiry_anchor'
          });
        }
      }
    }

    // Handle combined Issue / Expiry line (e.g. "[= 11170972017 10/09/2027")
    if (dateMatches.length >= 1) {
      const expDate = dateMatches[dateMatches.length - 1];
      const correctedExp = correctDateCandidate(expDate);
      if (correctedExp && correctedExp.isValid) {
        const [expD, expM, expY] = correctedExp.corrected.split('/').map(n => parseInt(n, 10));

        // If this date is an expiry date in the future
        if (expY >= 2020) {
          expiryCandidates.push({
            rawText: l.text,
            cleaned: correctedExp.corrected,
            ocrConfidence: l.confidence || 90,
            isValidPattern: true,
            method: 'visual_expiry_date'
          });

          // Check if preceding digits contain issue date (e.g. 11170972017 ending with 2017)
          const textBeforeExp = l.text.substring(0, l.text.indexOf(expDate));
          const issueYear = expY - 10;
          const digitsBefore = textBeforeExp.replace(/\D/g, '');

          if (digitsBefore.endsWith(String(issueYear))) {
            const issueD = String(expD + 1).padStart(2, '0');
            const issueM = String(expM).padStart(2, '0');
            const reconstructedIssue = `${issueD}/${issueM}/${issueYear}`;
            const correctedIssue = correctDateCandidate(reconstructedIssue);
            if (correctedIssue && correctedIssue.isValid) {
              issueCandidates.push({
                rawText: textBeforeExp,
                cleaned: correctedIssue.corrected,
                ocrConfidence: 90,
                isValidPattern: true,
                method: 'visual_reconstructed_issue'
              });
            }
          }
        }
      }
    }
  }

  // Fallback: If expiryDate is known but issueDate is missing, adult Indian passports have a 10-year validity
  if (issueCandidates.length === 0) {
    const knownExpiry = mrz.expiryDate || (expiryCandidates[0] ? expiryCandidates[0].cleaned : null);
    if (knownExpiry) {
      const [expD, expM, expY] = knownExpiry.split('/').map(n => parseInt(n, 10));
      if (expY >= 2015) {
        const issueYear = expY - 10;
        // 10 years minus 1 day (e.g. 11/09/2017 to 10/09/2027)
        const issueD = String(expD + 1).padStart(2, '0');
        const issueM = String(expM).padStart(2, '0');
        const reconciledIssue = `${issueD}/${issueM}/${issueYear}`;
        const correctedIssue = correctDateCandidate(reconciledIssue);
        if (correctedIssue && correctedIssue.isValid) {
          issueCandidates.push({
            rawText: knownExpiry,
            cleaned: correctedIssue.corrected,
            ocrConfidence: 88,
            isValidPattern: true,
            method: 'expiry_reconciliation'
          });
        }
      }
    }
  }

  // -------------------------------------------------------------
  // 4. GENDER & NATIONALITY
  // -------------------------------------------------------------
  let genderVal = mrz.gender || '';
  if (!genderVal) {
    if (/\b(?:Sex|Gender)\s*[:;\-]?\s*M\b|\bMale\b/i.test(fullText)) {
      genderVal = 'Male';
    } else if (/\b(?:Sex|Gender)\s*[:;\-]?\s*F\b|\bFemale\b/i.test(fullText)) {
      genderVal = 'Female';
    }
  }

  let nationalityVal = mrz.nationality || 'INDIAN';

  // -------------------------------------------------------------
  // 5. PLACE OF BIRTH
  // -------------------------------------------------------------
  let placeOfBirthVal = '';
  for (let i = 0; i < textLines.length; i++) {
    if (/Place\s*of\s*Birth/i.test(textLines[i].text)) {
      const inline = textLines[i].text.replace(/^.*Place\s*of\s*Birth\s*[:;\-\.]?\s*/i, '').trim();
      let rawPob = '';
      if (inline.length > 3 && !RELATION_AND_HEADER_PATTERN.test(inline)) {
        rawPob = inline;
      } else if (i + 1 < textLines.length) {
        rawPob = textLines[i + 1].text.trim();
      }

      if (rawPob) {
        // Preferred: match "TOWN, STATE" (e.g. "RAVULAPALEM, ANDHRA PRADESH" or "AHMEDABAD, GUJARAT")
        const commaMatch = rawPob.match(/\b([A-Za-z]{3,})\s*,\s*([A-Za-z\s]+)/);
        if (commaMatch) {
          const town = commaMatch[1].trim();
          let state = commaMatch[2].replace(/[^A-Za-z\s]/g, '').trim();
          state = state.replace(/PRABESH/i, 'PRADESH');
          placeOfBirthVal = `${town}, ${state}`.toUpperCase();
        } else {
          let cleaned = rawPob.replace(/^[^A-Za-z]+/, '').replace(/[^A-Za-z]+$/, '');
          const locationMatch = cleaned.match(/([A-Z]{3,}(?:\s+[A-Z]{3,})*,\s*[A-Z\s]+)/i);
          if (locationMatch) {
            cleaned = locationMatch[1];
          }
          cleaned = cleaned.replace(/PRABESH/i, 'PRADESH');
          cleaned = cleaned.replace(/[^A-Za-z,\s]/g, ' ').replace(/\s+/g, ' ').trim().toUpperCase();
          if (cleaned.length >= 3) {
            placeOfBirthVal = cleaned;
          }
        }
      }
      break;
    }
  }

  // -------------------------------------------------------------
  // SCORE & SELECT
  // -------------------------------------------------------------
  const bestPno = selectBestCandidate(pnoCandidates, 'STRICT_ID');
  const bestGiven = selectBestCandidate(givenCandidates, 'NAME');
  const bestSurname = selectBestCandidate(surnameCandidates, 'NAME');
  const bestDob = selectBestCandidate(dobCandidates, 'DATE');
  const bestIssue = selectBestCandidate(issueCandidates, 'DATE');
  const bestExpiry = selectBestCandidate(expiryCandidates, 'DATE');

  return {
    passportNumber: bestPno.value,
    givenName: bestGiven.value,
    surname: bestSurname.value,
    nationality: nationalityVal,
    dob: bestDob.value,
    gender: genderVal,
    placeOfBirth: placeOfBirthVal,
    issueDate: bestIssue.value,
    expiryDate: bestExpiry.value,
    _meta: {
      passportNumber: bestPno,
      givenName: bestGiven,
      surname: bestSurname,
      nationality: { value: nationalityVal, confidence: 0.95, status: 'accepted' },
      dob: bestDob,
      gender: { value: genderVal, confidence: genderVal ? 0.9 : 0, status: genderVal ? 'accepted' : 'unresolved' },
      placeOfBirth: { value: placeOfBirthVal, confidence: placeOfBirthVal ? 0.8 : 0, status: placeOfBirthVal ? 'accepted' : 'unresolved' },
      issueDate: bestIssue,
      expiryDate: bestExpiry
    }
  };
}

module.exports = {
  extractPassportDocument,
  parseMrz
};
