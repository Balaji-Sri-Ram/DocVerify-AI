/**
 * Field-Level Extraction for Indian PAN Card.
 * Fields: panNumber, fullName, fatherName, dob.
 * Leverages anchor detection, 2D spatial proximity, and context-aware error correction.
 */

const { findSpatiallyRelatedLines } = require('../spatialUtils');
const { correctPanCandidate, correctDateCandidate } = require('../contextCorrector');
const { selectBestCandidate, RELATION_AND_HEADER_PATTERN, BLOCKED_TOKENS } = require('../candidateScorer');

function cleanName(str) {
  if (!str) return '';
  if (/[A-Z]{5}[0-9O]{4}[A-Z]/i.test(str)) return '';
  let cleaned = str.replace(/.*?\b(?:Name|Holder\s*Name|Father'?s?\s*Name|Father|To|नाम|पिता\s*का\s*नाम)\s*[:;\-\.]?\s*/i, '');
  cleaned = cleaned.replace(/[^A-Za-z\s\.\']/g, ' ').replace(/\s+/g, ' ').trim();
  let words = cleaned.split(' ').filter(w => w.length > 1 || (w.length === 1 && /[A-Z]/.test(w)));

  // Strip known QR-code edge or layout noise tokens
  const NOISE_TOKENS = new Set([
    'ERE', 'DEN', 'RTA', 'DE', 'SE', 'AE', 'OR', 'OG', 'OS', 'AS', 'KITE',
    'TUA', 'RAF', 'CHG', 'TOUL', 'BRR', 'FETA', 'BITE', 'REE', 'FOS', 'SRA',
    'WARI', 'LIE', 'SIGN', 'SIGNATURE'
  ]);
  while (words.length > 1 && NOISE_TOKENS.has(words[words.length - 1].toUpperCase())) {
    words.pop();
  }
  while (words.length > 1 && NOISE_TOKENS.has(words[0].toUpperCase())) {
    words.shift();
  }

  // If uppercase name, trim trailing mixed noise
  const upperWords = words.filter(w => /^[A-Z\.]{2,}$/.test(w));
  if (upperWords.length >= 2) {
    while (words.length > 2 && !/^[A-Z\.]+$/.test(words[words.length - 1])) words.pop();
    while (words.length > 2 && !/^[A-Z\.]+$/.test(words[0])) words.shift();
  }
  // Trim trailing short lowercase noise (e.g. "og" or "= og" or "den")
  while (words.length > 1 && /^[a-z]{1,2}$/.test(words[words.length - 1])) words.pop();
  // Trim trailing short QR code edge artifacts (e.g. "DE", "SE", "AE", "B", "K", "=")
  while (words.length >= 2 && /^[A-Z]{1,2}$/.test(words[words.length - 1])) words.pop();

  const meaningfulWords = words.filter(w => w.length >= 2);
  return meaningfulWords.length >= 1 && words.join(' ').length >= 3 ? words.join(' ') : '';
}

function extractPanDocument(structuredOcr, rawText = '', lines = []) {
  const structuredLines = structuredOcr?.lines || [];
  const textLines = structuredLines.length > 0
    ? structuredLines
    : lines.map((l, idx) => ({ text: l, lineNum: idx, confidence: 75 }));

  const fullText = rawText || textLines.map(l => l.text).join('\n');

  // -------------------------------------------------------------
  // FIELD 1: PAN NUMBER (10 chars: 5 letters, 4 digits, 1 letter)
  // -------------------------------------------------------------
  const panCandidates = [];

  // Candidate 1A: Direct regex match
  const directMatches = fullText.toUpperCase().match(/\b([A-Z]{5}[0-9]{4}[A-Z])\b/g) || [];
  for (const m of directMatches) {
    if (!['DEPARTMENT', 'GOVERNMENT', 'AUTHORITY'].includes(m)) {
      panCandidates.push({
        rawText: m,
        cleaned: m,
        ocrConfidence: 95,
        isValidPattern: true,
        method: 'exact_regex'
      });
    }
  }

  // Candidate 1B: Embedded 10-char PAN token (in case of OCR edge noise like "DPQFS9876K Ee")
  const embeddedMatches = fullText.toUpperCase().match(/[A-Z]{5}[0-9]{4}[A-Z]/g) || [];
  for (const m of embeddedMatches) {
    if (!['DEPARTMENT', 'GOVERNMENT', 'AUTHORITY'].includes(m) && !panCandidates.some(c => c.cleaned === m)) {
      panCandidates.push({
        rawText: m,
        cleaned: m,
        ocrConfidence: 90,
        isValidPattern: true,
        method: 'embedded_regex'
      });
    }
  }

  // Candidate 1C: Fuzzy tokens via Context Corrector
  const rawTokens = fullText.split(/[\s,;:\/]+/).map(t => t.trim().toUpperCase());
  for (const token of rawTokens) {
    if (token.length >= 9 && token.length <= 11) {
      const corrected = correctPanCandidate(token);
      if (corrected && corrected.isValid) {
        panCandidates.push({
          rawText: token,
          cleaned: corrected.corrected,
          ocrConfidence: 85,
          isValidPattern: true,
          confidencePenalty: corrected.confidencePenalty,
          method: 'context_correction'
        });
      }
    }
  }

  // -------------------------------------------------------------
  // ANCHOR IDENTIFICATION: Name, Father, and DOB anchors
  // -------------------------------------------------------------
  let nameAnchor = null;
  let fatherAnchor = null;
  let dobAnchor = null;
  let nameIdx = -1;
  let fatherIdx = -1;
  let dobIdx = -1;

  for (let i = 0; i < textLines.length; i++) {
    const txt = textLines[i].text;
    // Check for Name label: e.g. "Name", "नाम", "Ta / Name", "A / Name", "raf Name", "Ta! Name"
    if (/(?:^|[^\w])(?:Name|नाम)(?:[^\w]|$)/i.test(txt) && !/(?:father|पिता)/i.test(txt) && !nameAnchor) {
      nameAnchor = textLines[i];
      nameIdx = i;
    }
    // Check for Father label: e.g. "Father's Name", "Father", "पिता", "पिता का नाम"
    if (/(?:father'?s?\s*name|पिता\s*(?:का\s*)?नाम|father)/i.test(txt) && !fatherAnchor) {
      fatherAnchor = textLines[i];
      fatherIdx = i;
    }
    // Check for DOB label: e.g. "Date of Birth", "DOB", "जन्म", "तारीख"
    if (/(?:Date\s*of\s*Birth|DOB|जन्म|तारीख)/i.test(txt) && !dobAnchor) {
      dobAnchor = textLines[i];
      dobIdx = i;
    }
  }

  // -------------------------------------------------------------
  // FIELD 2: CARDHOLDER FULL NAME
  // -------------------------------------------------------------
  const nameCandidates = [];

  // Candidate 2A-1: Direct value on same line after Name label (e.g. "Name : Balaji Sri Ram" or "7 | Name PARASA BALAJI SRI RAM")
  if (nameAnchor) {
    const sameLineMatch = nameAnchor.text.match(/(?:^|[^\w])(?:Name|Holder\s*Name|नाम)\s*(?:[:;\-\.\|\/]\s*|\s+)([A-Z][A-Za-z\s\.\']{2,})$/i)
      || nameAnchor.text.match(/(?:^|[^\w])(?:Name|Holder\s*Name|नाम)\s*[:;\-\.]\s*(.*)$/i);
    if (sameLineMatch) {
      const cleaned = cleanName(sameLineMatch[1]);
      if (cleaned.length >= 3 && !RELATION_AND_HEADER_PATTERN.test(cleaned)) {
        nameCandidates.push({
          rawText: cleaned,
          cleaned,
          ocrConfidence: nameAnchor.confidence,
          distanceScore: 0.98,
          isValidPattern: true,
          bbox: nameAnchor.bbox,
          method: 'name_label_same_line'
        });
      }
    }

    // Candidate 2A-2: Line directly below Name Anchor in reading sequence (strictly before Father Anchor)
    if (nameIdx !== -1) {
      for (let j = nameIdx + 1; j <= Math.min(nameIdx + 3, textLines.length - 1); j++) {
        if (textLines[j] === fatherAnchor || textLines[j] === dobAnchor) break;
        if (fatherIdx !== -1 && j >= fatherIdx) break; // Cannot be below Father Anchor!
        const cleaned = cleanName(textLines[j].text);
        if (cleaned.length >= 3 && !RELATION_AND_HEADER_PATTERN.test(cleaned)) {
          nameCandidates.push({
            rawText: textLines[j].text,
            cleaned,
            ocrConfidence: textLines[j].confidence || 95,
            distanceScore: 0.99 - (j - nameIdx - 1) * 0.05,
            isValidPattern: true,
            bbox: textLines[j].bbox,
            method: 'line_below_name_anchor'
          });
          break;
        }
      }
    }

    // Candidate 2A-3: Spatially below or right-of Name Anchor (2D coordinates)
    const related = findSpatiallyRelatedLines(nameAnchor, textLines, { maxDy: 220 });
    for (const rel of related) {
      if (rel.line === fatherAnchor || rel.line === dobAnchor) continue;
      const relIdx = textLines.indexOf(rel.line);
      if (fatherIdx !== -1 && relIdx >= fatherIdx) continue; // Must be above Father Anchor!
      const cleaned = cleanName(rel.line.text);
      if (cleaned.length >= 3 && !RELATION_AND_HEADER_PATTERN.test(cleaned)) {
        nameCandidates.push({
          rawText: rel.line.text,
          cleaned,
          ocrConfidence: rel.line.confidence,
          distanceScore: rel.distanceScore,
          isValidPattern: true,
          bbox: rel.line.bbox,
          method: 'spatial_name_anchor'
        });
      }
    }
  }

  // Candidate 2B: Line immediately above Father Anchor (Standard Indian PAN format)
  // On Indian PAN cards, the Cardholder Name sits directly above the "Father's Name" label.
  if (fatherIdx !== -1) {
    for (let j = fatherIdx - 1; j >= Math.max(0, fatherIdx - 3); j--) {
      if (textLines[j] === nameAnchor) break;
      // Skip PAN number or header lines
      if (/[A-Z]{5}[0-9O]{4}[A-Z]/i.test(textLines[j].text)) continue;
      if (RELATION_AND_HEADER_PATTERN.test(textLines[j].text)) continue;

      const candidateLine = textLines[j];
      const cleaned = cleanName(candidateLine.text);
      if (cleaned.length >= 3) {
        nameCandidates.push({
          rawText: candidateLine.text,
          cleaned,
          ocrConfidence: candidateLine.confidence || 95,
          distanceScore: 0.98 - (fatherIdx - 1 - j) * 0.05,
          isValidPattern: true,
          bbox: candidateLine.bbox,
          method: 'line_above_father_anchor'
        });
        break;
      }
    }
  }

  // Candidate 2C: Fallback scanning upper card lines (STRICTLY constrained above Father Anchor)
  for (let i = 0; i < textLines.length; i++) {
    const l = textLines[i];
    if (l === nameAnchor || l === fatherAnchor || l === dobAnchor) continue;
    if (RELATION_AND_HEADER_PATTERN.test(l.text)) continue;
    // CRITICAL: A line at or below fatherAnchor can NEVER be considered for Cardholder Name!
    if (fatherIdx !== -1 && i >= fatherIdx) continue;

    const cleaned = cleanName(l.text);
    if (cleaned.length >= 3 && !/\d/.test(cleaned)) {
      const words = cleaned.toLowerCase().split(/\s+/);
      const hasStopwords = words.some(w => BLOCKED_TOKENS.has(w));
      if (!hasStopwords) {
        nameCandidates.push({
          rawText: l.text,
          cleaned,
          ocrConfidence: l.confidence,
          distanceScore: 0.5,
          isValidPattern: true,
          bbox: l.bbox,
          method: 'line_heuristic_candidate'
        });
      }
    }
  }

  // -------------------------------------------------------------
  // FIELD 3: FATHER'S FULL NAME
  // -------------------------------------------------------------
  const fatherCandidates = [];

  if (fatherAnchor) {
    // 3A-1: Direct value on same line after Father label (e.g. "Father's Name : Sri Ram" or "Father's name KUMAR RAJU PARASA")
    const sameLineMatch = fatherAnchor.text.match(/(?:Father'?s?\s*Name|पिता\s*(?:का\s*)?नाम|Father)\s*(?:[:;\-\.\|\/]\s*|\s+)([A-Z][A-Za-z\s\.\']{2,})$/i)
      || fatherAnchor.text.match(/(?:Father'?s?\s*Name|पिता\s*(?:का\s*)?नाम|Father)\s*[:;\-\.]\s*(.*)$/i);
    if (sameLineMatch) {
      const cleaned = cleanName(sameLineMatch[1]);
      if (cleaned.length >= 3 && !RELATION_AND_HEADER_PATTERN.test(cleaned)) {
        fatherCandidates.push({
          rawText: cleaned,
          cleaned,
          ocrConfidence: fatherAnchor.confidence,
          distanceScore: 0.98,
          isValidPattern: true,
          bbox: fatherAnchor.bbox,
          method: 'father_label_same_line'
        });
      }
    }

    // 3A-2: Line directly below Father Anchor in reading sequence (strictly before DOB Anchor)
    if (fatherIdx !== -1) {
      for (let j = fatherIdx + 1; j <= Math.min(fatherIdx + 3, textLines.length - 1); j++) {
        if (textLines[j] === dobAnchor) break;
        // Do not traverse into date or stamp lines
        if (/\b\d{1,2}[\/\-\.]\d{1,2}[\/\-\.]\d{4}\b|\b\d{8}\b/.test(textLines[j].text)) break;
        const cleaned = cleanName(textLines[j].text);
        if (cleaned.length >= 3 && !RELATION_AND_HEADER_PATTERN.test(cleaned)) {
          fatherCandidates.push({
            rawText: textLines[j].text,
            cleaned,
            ocrConfidence: textLines[j].confidence || 95,
            distanceScore: 0.99 - (j - fatherIdx - 1) * 0.05,
            isValidPattern: true,
            bbox: textLines[j].bbox,
            method: 'line_below_father_anchor'
          });
          break;
        }
      }
    }

    // 3A-3: Spatially below Father Anchor (2D coordinates)
    const related = findSpatiallyRelatedLines(fatherAnchor, textLines, { maxDy: 220 });
    for (const rel of related) {
      if (rel.line === dobAnchor) continue;
      const relIdx = textLines.indexOf(rel.line);
      if (fatherIdx !== -1 && relIdx <= fatherIdx) continue; // Must be strictly below Father Anchor!
      if (dobIdx !== -1 && relIdx >= dobIdx) continue; // Must be strictly above DOB Anchor!
      const cleaned = cleanName(rel.line.text);
      if (cleaned.length >= 3 && !RELATION_AND_HEADER_PATTERN.test(cleaned)) {
        fatherCandidates.push({
          rawText: rel.line.text,
          cleaned,
          ocrConfidence: rel.line.confidence,
          distanceScore: rel.distanceScore,
          isValidPattern: true,
          bbox: rel.line.bbox,
          method: 'spatial_father_anchor'
        });
      }
    }
  }

  // 3B: Line directly above DOB Anchor (standard PAN format: Father name sits above DOB)
  if (dobIdx !== -1) {
    for (let j = dobIdx - 1; j >= Math.max(0, dobIdx - 3); j--) {
      if (textLines[j] === fatherAnchor || textLines[j] === nameAnchor) break;
      if (fatherIdx !== -1 && j <= fatherIdx) break; // Must be strictly below Father Anchor!
      const cleaned = cleanName(textLines[j].text);
      if (cleaned.length >= 3 && !RELATION_AND_HEADER_PATTERN.test(cleaned)) {
        fatherCandidates.push({
          rawText: textLines[j].text,
          cleaned,
          ocrConfidence: textLines[j].confidence || 95,
          distanceScore: 0.95 - (dobIdx - 1 - j) * 0.05,
          isValidPattern: true,
          bbox: textLines[j].bbox,
          method: 'line_above_dob_father'
        });
        break;
      }
    }
  }

  // -------------------------------------------------------------
  // FIELD 4: DATE OF BIRTH
  // -------------------------------------------------------------
  const dobCandidates = [];

  for (const l of textLines) {
    const isDobAnchor = /(?:Date\s*of\s*Birth|DOB|जन्म|तारीख)/i.test(l.text);
    const isSignature = /(?:Signature|हस्ताक्षर)/i.test(l.text);
    const corrected = correctDateCandidate(l.text);
    if (corrected && corrected.isValid) {
      // Check if this token is an unspaced 8-digit stamp (e.g. 07102021 or 15102022)
      const isUnspacedStamp = !/[\/\-\.]/.test(l.text) && /\b\d{8}\b/.test(l.text);
      // On PAN cards, unspaced 8-digit stamps under the QR code represent the card print date (e.g. 2018-2026)
      const isRecentYear = corrected.year >= 2018;
      const isIssueStamp = isUnspacedStamp && isRecentYear;

      dobCandidates.push({
        rawText: l.text,
        cleaned: corrected.corrected,
        ocrConfidence: l.confidence,
        distanceScore: isDobAnchor ? 0.98 : (isSignature ? 0.90 : 0.6),
        isValidPattern: true,
        isValidDate: true,
        isUnspacedStamp,
        isIssueStamp,
        confidencePenalty: (corrected.confidencePenalty || 0) + (isIssueStamp ? 0.40 : 0),
        bbox: l.bbox,
        method: isDobAnchor ? 'dob_labeled_date' : (isSignature ? 'signature_adjacent_date' : 'date_pattern')
      });
    }
  }

  // -------------------------------------------------------------
  // SCORE & SELECT BEST CANDIDATES
  // -------------------------------------------------------------
  const bestPan = selectBestCandidate(panCandidates, 'STRICT_ID');
  const bestName = selectBestCandidate(nameCandidates, 'NAME');

  // Filter out father candidates that duplicate the cardholder name
  const filteredFatherCandidates = fatherCandidates.filter(c => c.cleaned !== bestName.value);
  const bestFather = selectBestCandidate(filteredFatherCandidates, 'NAME');
  const bestDob = selectBestCandidate(dobCandidates, 'DATE');

  return {
    panNumber: bestPan.value,
    fullName: bestName.value,
    fatherName: bestFather.value,
    dob: bestDob.value,
    _meta: {
      panNumber: bestPan,
      fullName: bestName,
      fatherName: bestFather,
      dob: bestDob
    }
  };
}

module.exports = {
  extractPanDocument
};
