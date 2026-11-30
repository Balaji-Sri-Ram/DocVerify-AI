/**
 * Field-Level Extraction for Indian Aadhaar Card.
 * Fields: aadhaarNumber, fullName, dob, gender, vid, addressOrGuardian.
 * Supports multi-line addresses, 16-digit VID isolation, and spatial name search above DOB.
 */

const { findSpatiallyRelatedLines, clusterMultiLineBlock } = require('../spatialUtils');
const { correctAadhaarCandidate, correctDateCandidate } = require('../contextCorrector');
const { selectBestCandidate, BLOCKED_TOKENS, RELATION_AND_HEADER_PATTERN } = require('../candidateScorer');

function cleanName(str) {
  if (!str) return '';
  let cleaned = str.replace(/^(?:Name|Holder\s*Name|To|नाम)\s*[:;\-\.]?\s*/i, '');
  cleaned = cleaned.replace(/^(?:Shri|Smt|Mr|Mrs|Ms|Dr|Kumari|Master)\.?\s+/i, '');
  cleaned = cleaned.replace(/[^A-Za-z\s\.\']/g, ' ').replace(/\s+/g, ' ').trim();
  const words = cleaned.split(' ').filter(w => w.length > 1 || (w.length === 1 && /[A-Z]/.test(w)));
  return words.join(' ');
}

function extractAadhaarDocument(structuredOcr, rawText = '', lines = []) {
  const structuredLines = structuredOcr?.lines || [];
  const textLines = structuredLines.length > 0
    ? structuredLines
    : lines.map((l, idx) => ({ text: l, lineNum: idx, confidence: 75 }));

  const fullText = rawText || textLines.map(l => l.text).join('\n');

  // -------------------------------------------------------------
  // FIELD 1: 16-DIGIT VIRTUAL ID (VID)
  // Check first to ensure VID digits are never confused with 12-digit Aadhaar number
  // -------------------------------------------------------------
  let vidValue = '';
  const vidMatch = fullText.match(/VID\s*[:\-]?\s*(\d{4}\s*\d{4}\s*\d{4}\s*\d{4}|\d{16})/i)
    || fullText.match(/\b\d{4}\s\d{4}\s\d{4}\s\d{4}\b/);
  if (vidMatch) {
    const rawVid = (vidMatch[1] || vidMatch[0]).replace(/\s+/g, '');
    if (rawVid.length === 16) {
      vidValue = `${rawVid.slice(0, 4)} ${rawVid.slice(4, 8)} ${rawVid.slice(8, 12)} ${rawVid.slice(12, 16)}`;
    }
  }

  // -------------------------------------------------------------
  // FIELD 2: AADHAAR NUMBER (12 Digits, Format: 4 4 4)
  // -------------------------------------------------------------
  const aadhaarCandidates = [];
  const textWithoutVid = vidValue ? fullText.replace(vidValue, ' ').replace(vidValue.replace(/\s+/g, ''), ' ') : fullText;

  // Candidate 2A: Direct spaced 4 4 4
  const spacedMatches = textWithoutVid.match(/\b(\d{4}\s\d{4}\s\d{4})\b/g) || [];
  for (const m of spacedMatches) {
    const corrected = correctAadhaarCandidate(m);
    if (corrected && corrected.isValid) {
      aadhaarCandidates.push({
        rawText: m,
        cleaned: corrected.corrected,
        ocrConfidence: 95,
        isValidPattern: true,
        method: 'exact_spaced_aadhaar'
      });
    }
  }

  // Candidate 2B: Unspaced 12-digit strings
  const unspacedMatches = textWithoutVid.match(/\b(\d{12})\b/g) || [];
  for (const m of unspacedMatches) {
    const corrected = correctAadhaarCandidate(m);
    if (corrected && corrected.isValid) {
      aadhaarCandidates.push({
        rawText: m,
        cleaned: corrected.corrected,
        ocrConfidence: 90,
        isValidPattern: true,
        method: 'unspaced_12_digit'
      });
    }
  }

  // -------------------------------------------------------------
  // FIELD 3: DATE OF BIRTH / YEAR OF BIRTH
  // -------------------------------------------------------------
  const dobCandidates = [];
  let dobAnchorLine = null;

  for (const l of textLines) {
    const isDobAnchor = /(?:DOB|Date\s*of\s*Birth|Year\s*of\s*Birth|YOB|पुట్టిన|பிறந்த|ಜನ್ಮ)/i.test(l.text);
    if (isDobAnchor && !dobAnchorLine) {
      dobAnchorLine = l;
    }

    const corrected = correctDateCandidate(l.text);
    if (corrected && corrected.isValid) {
      dobCandidates.push({
        rawText: l.text,
        cleaned: corrected.corrected,
        ocrConfidence: l.confidence,
        distanceScore: isDobAnchor ? 0.95 : 0.6,
        isValidPattern: true,
        isValidDate: true,
        confidencePenalty: corrected.confidencePenalty,
        bbox: l.bbox,
        method: isDobAnchor ? 'dob_anchor_date' : 'date_pattern'
      });
    }

    // YOB only fallback: "Year of Birth: 1998"
    const yobMatch = l.text.match(/(?:Year\s*of\s*Birth|YOB)\s*[:\-]?\s*(\d{4})/i);
    if (yobMatch) {
      dobCandidates.push({
        rawText: l.text,
        cleaned: yobMatch[1],
        ocrConfidence: l.confidence,
        distanceScore: 0.85,
        isValidPattern: true,
        isValidDate: true,
        bbox: l.bbox,
        method: 'yob_pattern'
      });
    }
  }

  // -------------------------------------------------------------
  // FIELD 4: GENDER
  // -------------------------------------------------------------
  let genderValue = '';
  if (/\b(female|महिला|స్త్రీ|பெண்|ಮಹಿಳೆ|സ്ത്രീ)\b/i.test(fullText)) {
    genderValue = 'Female';
  } else if (/\b(male|पुरुष|పురుషుడు|ஆண்|ಪುರುಷ|പുരുഷൻ)\b/i.test(fullText)) {
    genderValue = 'Male';
  } else if (/\b(transgender)\b/i.test(fullText)) {
    genderValue = 'Transgender';
  }

  // -------------------------------------------------------------
  // FIELD 5: FULL NAME
  // Aadhaar layout: Full Name is printed physically ABOVE the DOB / Year line,
  // after the standard UIDAI postal "To" addressee anchor (e-Aadhaar format),
  // or directly PRECEDING the relation line (S/O, D/O, W/O, C/O).
  // -------------------------------------------------------------
  const nameCandidates = [];

  // 5A: "To" line anchor (Standard UIDAI e-Aadhaar letter format)
  // Supports bilingual "To / प्रति", "To:", "To,", and multi-line scanning (skipping Devanagari)
  for (let i = 0; i < textLines.length; i++) {
    const lText = textLines[i].text.trim();
    const isToAnchor = /^(?:To|प्रति|सेवा\s*में)\b/i.test(lText) || /^To\s*[\/\-:,]/i.test(lText);

    if (isToAnchor) {
      // Check for inline name after To (e.g. "To: Rahul Sharma")
      const inlineMatch = lText.match(/^(?:To|प्रति|सेवा\s*में)\s*[:\/\-,]?\s+([A-Za-z\s\.\']{3,})/i);
      if (inlineMatch) {
        const cleaned = cleanName(inlineMatch[1]);
        if (cleaned.length >= 3 && !/\d/.test(cleaned)) {
          const words = cleaned.toLowerCase().split(/\s+/);
          if (!words.some(w => BLOCKED_TOKENS.has(w))) {
            nameCandidates.push({
              rawText: lText,
              cleaned,
              ocrConfidence: textLines[i].confidence || 98,
              distanceScore: 0.99,
              isValidPattern: true,
              bbox: textLines[i].bbox,
              method: 'to_inline_anchor'
            });
          }
        }
      }

      // Check following 1 to 4 lines (skipping Devanagari/regional script lines)
      for (let j = i + 1; j <= Math.min(i + 4, textLines.length - 1); j++) {
        const nextLine = textLines[j];
        if (RELATION_AND_HEADER_PATTERN.test(nextLine.text)) break;

        const cleaned = cleanName(nextLine.text);
        if (cleaned.length >= 3 && !/\d/.test(cleaned)) {
          const words = cleaned.toLowerCase().split(/\s+/);
          if (!words.some(w => BLOCKED_TOKENS.has(w))) {
            nameCandidates.push({
              rawText: nextLine.text,
              cleaned,
              ocrConfidence: nextLine.confidence || 98,
              distanceScore: 0.99 - (j - i - 1) * 0.02,
              isValidPattern: true,
              bbox: nextLine.bbox,
              method: 'to_addressee_anchor'
            });
            break; // First valid Latin name after To is the cardholder
          }
        }
      }
    }
  }

  // 5B: Line directly preceding Relation Line (S/O, D/O, W/O, C/O, Care of, Son of, etc.)
  // Universal across all Indian identity document formats and 100% consistent in UIDAI e-Aadhaar
  for (let i = 0; i < textLines.length; i++) {
    const l = textLines[i];
    if (/(?:^|[^\w])(?:S\/O|D\/O|W\/O|C\/O|Care\s+of|Son\s+of|Daughter\s+of|Wife\s+of)\b/i.test(l.text)) {
      for (let j = i - 1; j >= Math.max(0, i - 3); j--) {
        const prevLine = textLines[j];
        if (/^(?:To|प्रति)\b/i.test(prevLine.text.trim())) continue;
        if (RELATION_AND_HEADER_PATTERN.test(prevLine.text)) continue;

        const cleaned = cleanName(prevLine.text);
        if (cleaned.length >= 3 && !/\d/.test(cleaned)) {
          const words = cleaned.toLowerCase().split(/\s+/);
          if (!words.some(w => BLOCKED_TOKENS.has(w))) {
            nameCandidates.push({
              rawText: prevLine.text,
              cleaned,
              ocrConfidence: prevLine.confidence || 98,
              distanceScore: 0.99,
              isValidPattern: true,
              bbox: prevLine.bbox,
              method: 'preceding_relation_anchor'
            });
            break;
          }
        }
      }
    }
  }

  // 5C: Direct Label Match (e.g. "Name : Rahul Sharma" or "नाम : ...")
  for (const l of textLines) {
    const nameMatch = l.text.match(/\b(?:Name|Holder\s*Name|नाम)\b\s*[:;\-\.]\s*([A-Za-z\s\.\']{3,})/i);
    if (nameMatch) {
      const cleaned = cleanName(nameMatch[1]);
      if (cleaned.length >= 3 && !RELATION_AND_HEADER_PATTERN.test(cleaned)) {
        const words = cleaned.toLowerCase().split(/\s+/);
        if (!words.some(w => BLOCKED_TOKENS.has(w))) {
          nameCandidates.push({
            rawText: l.text,
            cleaned,
            ocrConfidence: l.confidence || 95,
            distanceScore: 0.99,
            isValidPattern: true,
            bbox: l.bbox,
            method: 'name_label_match'
          });
        }
      }
    }
  }

  // 5D: Lines physically or stream-wise above DOB (Card format)
  if (dobAnchorLine) {
    const dobIdx = textLines.findIndex(l => l === dobAnchorLine || l.lineNum === dobAnchorLine.lineNum);
    // Examine 1 to 4 lines physically above DOB (skipping any bilingual / Hindi script lines)
    for (let i = dobIdx - 1; i >= Math.max(0, dobIdx - 4); i--) {
      const candidateLine = textLines[i];
      if (RELATION_AND_HEADER_PATTERN.test(candidateLine.text)) continue;

      const cleaned = cleanName(candidateLine.text);
      if (cleaned.length >= 3 && !/\d/.test(cleaned)) {
        const words = cleaned.toLowerCase().split(/\s+/);
        if (!words.some(w => BLOCKED_TOKENS.has(w))) {
          nameCandidates.push({
            rawText: candidateLine.text,
            cleaned,
            ocrConfidence: candidateLine.confidence || 95,
            distanceScore: 0.98 - (dobIdx - i) * 0.05,
            isValidPattern: true,
            bbox: candidateLine.bbox,
            method: 'spatial_line_above_dob'
          });
        }
      }
    }
  }

  // 5E: Line above Gender line (if DOB is formatted or positioned separately)
  for (let i = 0; i < textLines.length; i++) {
    const l = textLines[i];
    if (/\b(?:Male|Female|Transgender|पुरुष|महिला)\b/i.test(l.text) && !/(?:DOB|Birth|S\/O|D\/O|C\/O)/i.test(l.text)) {
      for (let j = i - 1; j >= Math.max(0, i - 3); j--) {
        const prevLine = textLines[j];
        if (RELATION_AND_HEADER_PATTERN.test(prevLine.text)) continue;
        if (/(?:DOB|Birth|Year)/i.test(prevLine.text)) continue;

        const cleaned = cleanName(prevLine.text);
        if (cleaned.length >= 3 && !/\d/.test(cleaned)) {
          const words = cleaned.toLowerCase().split(/\s+/);
          if (!words.some(w => BLOCKED_TOKENS.has(w))) {
            nameCandidates.push({
              rawText: prevLine.text,
              cleaned,
              ocrConfidence: prevLine.confidence || 93,
              distanceScore: 0.92,
              isValidPattern: true,
              bbox: prevLine.bbox,
              method: 'line_above_gender'
            });
            break;
          }
        }
      }
    }
  }

  // Heuristic candidates if anchor search yielded few options
  if (nameCandidates.length < 2) {
    for (const l of textLines) {
      if (l === dobAnchorLine) continue;
      if (RELATION_AND_HEADER_PATTERN.test(l.text)) continue;

      const cleaned = cleanName(l.text);
      if (cleaned.length >= 3 && !/\d/.test(cleaned)) {
        const words = cleaned.toLowerCase().split(/\s+/);
        if (!words.some(w => BLOCKED_TOKENS.has(w))) {
          nameCandidates.push({
            rawText: l.text,
            cleaned,
            ocrConfidence: l.confidence,
            distanceScore: 0.65,
            isValidPattern: true,
            bbox: l.bbox,
            method: 'line_heuristic'
          });
        }
      }
    }
  }

  // -------------------------------------------------------------
  // FIELD 6: ADDRESS / GUARDIAN (Multi-line clustering)
  // -------------------------------------------------------------
  let addressValue = '';
  let addressStartLine = null;

  const ADDRESS_DISCLAIMER_PATTERN = /(?:support\s+identity|identity\s+and\s+address|guidelines|disclaimer|instructions|valid\s+documents|proof\s+of|resident\s+portal|helpdesk|toll\s*free|uidai\.gov|documents\s+to\s+support|ide\s*ms)/i;

  for (const l of textLines) {
    // Explicitly reject instruction, guideline, and disclaimer lines
    if (ADDRESS_DISCLAIMER_PATTERN.test(l.text)) continue;

    // Match genuine address or relation start lines:
    if (/(?:^(?:Address|पता|చిరునామా)|(?:C\/O|S\/O|D\/O|W\/O|Care\s*of))\s*[:\-]?/i.test(l.text)) {
      addressStartLine = l;
      break;
    }
  }

  if (addressStartLine) {
    const cluster = clusterMultiLineBlock(addressStartLine, textLines, { maxLines: 4 });
    const fullAddr = cluster
      .filter(l => !ADDRESS_DISCLAIMER_PATTERN.test(l.text))
      .map(l => l.text.replace(/^(?:Address|पता|చిరునామా)\s*[:\-]?\s*/i, '').trim())
      .filter(Boolean)
      .join(', ');

    if (fullAddr.length >= 8) {
      addressValue = fullAddr;
    }
  }

  const bestAadhaar = selectBestCandidate(aadhaarCandidates, 'STRICT_ID');
  const bestDob = selectBestCandidate(dobCandidates, 'DATE');
  const bestName = selectBestCandidate(nameCandidates, 'NAME');

  return {
    aadhaarNumber: bestAadhaar.value,
    fullName: bestName.value,
    dob: bestDob.value,
    gender: genderValue,
    vid: vidValue,
    addressOrGuardian: addressValue,
    _meta: {
      aadhaarNumber: bestAadhaar,
      fullName: bestName,
      dob: bestDob,
      gender: { value: genderValue, confidence: genderValue ? 0.9 : 0, status: genderValue ? 'accepted' : 'unresolved' },
      vid: { value: vidValue, confidence: vidValue ? 0.9 : 0, status: vidValue ? 'accepted' : 'unresolved' },
      addressOrGuardian: { value: addressValue, confidence: addressValue ? 0.8 : 0, status: addressValue ? 'accepted' : 'unresolved' }
    }
  };
}

module.exports = {
  extractAadhaarDocument
};
