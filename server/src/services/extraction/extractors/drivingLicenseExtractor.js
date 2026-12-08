/**
 * Field-Level Extraction for Indian Driving Licence.
 * Fields: dlNumber, fullName, dob, issueDate, validTill, vehicleClass, bloodGroup.
 * Supports Sarathi smart cards, multi-column headers, RTO context correction, and chronological validation.
 */

const { findSpatiallyRelatedLines } = require('../spatialUtils');
const { correctDrivingLicenseCandidate, correctDateCandidate } = require('../contextCorrector');
const { selectBestCandidate, BLOCKED_TOKENS, RELATION_AND_HEADER_PATTERN } = require('../candidateScorer');

function cleanName(str) {
  if (!str) return '';
  let cleaned = str.replace(/.*?\b(?:Name|Holder\s*Name|Name\s*of\s*Holder)\b\s*[:;\-\.]?\s*/i, '');
  cleaned = cleaned.replace(/\b(?:Holder'?s?\s*(?:Signature|Sees|Sign)?|Issuing\s*Authority|Signature|Blood\s*Group|Organ\s*Don[ao]r|DOB|Date\s*of\s*Birth|S\/D\/W|Son|Daughter|Wife).*$/i, '');
  cleaned = cleaned.replace(/[^A-Za-z\s\.\']/g, ' ').replace(/\s+/g, ' ').trim();
  const words = cleaned.split(' ').filter(w => w.length > 1 || (w.length === 1 && /[A-Z]/.test(w)));
  return words.join(' ');
}

function extractDrivingLicenseDocument(structuredOcr, rawText = '', lines = []) {
  const structuredLines = structuredOcr?.lines || [];
  const textLines = structuredLines.length > 0
    ? structuredLines
    : lines.map((l, idx) => ({ text: l, lineNum: idx, confidence: 75 }));

  const fullText = rawText || textLines.map(l => l.text).join('\n');

  // -------------------------------------------------------------
  // FIELD 1: DRIVING LICENCE NUMBER
  // -------------------------------------------------------------
  const dlCandidates = [];

  // Candidate 1A: DL regex search
  const dlRegex = /\b([A-Z]{2}[-\s]?[0-9O]{2}[-\s]?[0-9]{4}[0-9A-Z]{4,11}|[A-Z]{2}[-\s]?[0-9O]{2}[-\s]?[0-9A-Z]{7,15})\b/g;
  const rawDlMatches = fullText.toUpperCase().match(dlRegex) || [];

  for (const m of rawDlMatches) {
    if (!['DRIVING', 'LICENCE', 'LICENSE', 'TRANSPORT'].includes(m)) {
      const corrected = correctDrivingLicenseCandidate(m);
      if (corrected && corrected.isValid) {
        dlCandidates.push({
          rawText: m,
          cleaned: corrected.corrected,
          ocrConfidence: 95,
          isValidPattern: true,
          confidencePenalty: corrected.confidencePenalty,
          method: 'state_rto_regex'
        });
      }
    }
  }

  // Candidate 1B: Near DL label (e.g. DL No : ..., License No : ..., License Number : ...)
  for (const l of textLines) {
    const labelMatch = l.text.match(/(?:DL\s*(?:No|Number)|Licen[sc]e\s*(?:No|Number)|Lic\s*No)\s*[:\.\-\s]*([A-Za-z0-9\-\/\s]{8,25})/i);
    if (labelMatch) {
      const corrected = correctDrivingLicenseCandidate(labelMatch[1]);
      if (corrected && corrected.isValid) {
        dlCandidates.push({
          rawText: l.text,
          cleaned: corrected.corrected,
          ocrConfidence: l.confidence,
          isValidPattern: true,
          distanceScore: 0.9,
          bbox: l.bbox,
          method: 'dl_label_match'
        });
      }
    }
  }

  // -------------------------------------------------------------
  // FIELD 2: LICENCE HOLDER NAME
  // -------------------------------------------------------------
  const nameCandidates = [];
  let nameAnchor = null;

  for (const l of textLines) {
    if (/\b(?:Name|Holder\s*Name|Name\s*of\s*Holder)\b/i.test(l.text) &&
        !/(?:Father|Mother|Son|Daughter|Wife|Signature|Impression)/i.test(l.text)) {
      nameAnchor = l;
      break;
    }
  }

  if (nameAnchor) {
    // 2A: Direct value on same line after Name label
    const nameMatch = nameAnchor.text.match(/\b(?:Name|Holder\s*Name|Name\s*of\s*Holder)\b\s*[:;\-\.]?\s*(.*)$/i);
    if (nameMatch) {
      const cleaned = cleanName(nameMatch[1]);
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

    // 2B: Spatial line directly below Name anchor
    const nameIdx = textLines.findIndex(l => l === nameAnchor || l.lineNum === nameAnchor.lineNum);
    if (nameIdx !== -1) {
      for (let j = nameIdx + 1; j <= Math.min(nameIdx + 3, textLines.length - 1); j++) {
        if (RELATION_AND_HEADER_PATTERN.test(textLines[j].text)) break;
        if (/\d/.test(textLines[j].text)) continue;
        const cleaned = cleanName(textLines[j].text);
        if (cleaned.length >= 3 && !/\d/.test(cleaned)) {
          const words = cleaned.toLowerCase().split(/\s+/);
          if (!words.some(w => BLOCKED_TOKENS.has(w))) {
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
    }

    const related = findSpatiallyRelatedLines(nameAnchor, textLines, { maxDy: 220 });
    for (const rel of related) {
      if (RELATION_AND_HEADER_PATTERN.test(rel.line.text)) continue;
      const cleaned = cleanName(rel.line.text);
      if (cleaned.length >= 3) {
        nameCandidates.push({
          rawText: cleaned,
          cleaned,
          ocrConfidence: rel.line.confidence,
          distanceScore: rel.distanceScore,
          isValidPattern: true,
          bbox: rel.line.bbox,
          method: 'spatial_name_below'
        });
      }
    }
  }

  // 2C: Line directly preceding Relation Anchor ("Son/Daughter/Wife of", "S/D/W of")
  for (let i = 0; i < textLines.length; i++) {
    const l = textLines[i];
    if (/(?:Son\/Daughter\/Wife|S\/D\/W|Father'?s?\s*Name|Husband'?s?\s*Name)\s*of/i.test(l.text)) {
      for (let j = i - 1; j >= Math.max(0, i - 2); j--) {
        const prev = textLines[j];
        if (RELATION_AND_HEADER_PATTERN.test(prev.text)) continue;
        if (/\d/.test(prev.text)) continue;
        const cleaned = cleanName(prev.text);
        if (cleaned.length >= 3 && !/\d/.test(cleaned)) {
          const words = cleaned.toLowerCase().split(/\s+/);
          if (!words.some(w => BLOCKED_TOKENS.has(w))) {
            nameCandidates.push({
              rawText: prev.text,
              cleaned,
              ocrConfidence: prev.confidence || 95,
              distanceScore: 0.97,
              isValidPattern: true,
              bbox: prev.bbox,
              method: 'line_above_dl_relation'
            });
            break;
          }
        }
      }
    }
  }

  // Fallback candidate search
  if (nameCandidates.length === 0) {
    for (const l of textLines) {
      if (RELATION_AND_HEADER_PATTERN.test(l.text)) continue;
      // Never consider lines with numbers or state RTO prefixes (e.g. UP24 20230002902)
      if (/\d/.test(l.text)) continue;
      if (/\b(?:UP|DL|MH|KA|TN|TS|AP|GJ|RJ|PB|HR|WB|MP|KL|BR|JH|OD|CH|JK|AS)\s*[0-9O]/i.test(l.text)) continue;

      const cleaned = cleanName(l.text);
      if (cleaned.length >= 3 && !/\d/.test(cleaned)) {
        const words = cleaned.toLowerCase().split(/\s+/);
        if (!words.some(w => BLOCKED_TOKENS.has(w))) {
          nameCandidates.push({
            rawText: cleaned,
            cleaned,
            ocrConfidence: l.confidence,
            distanceScore: 0.5,
            isValidPattern: true,
            bbox: l.bbox,
            method: 'heuristic_line'
          });
        }
      }
    }
  }

  // -------------------------------------------------------------
  // FIELDS 3, 4, 5: DATES (DOB, ISSUE DATE, VALID TILL)
  // Multi-alias matching + Label-anchored slashless fallback + Chronological reconciliation
  // -------------------------------------------------------------
  let dobCandidate = null;
  let issueCandidate = null;
  let expiryCandidate = null;

  const parseSlashlessDate = (rawDigits) => {
    const m = (rawDigits || '').match(/\b(\d{2})(\d{2})(\d{4})\b/);
    if (!m) return null;
    const cd = correctDateCandidate(`${m[1]}/${m[2]}/${m[3]}`);
    return (cd && cd.isValid) ? cd : null;
  };

  // Pattern 1: Direct inline label matches (e.g. "DOI: 15-08-2024", "Valid Till: 14-08-2044")
  for (let i = 0; i < textLines.length; i++) {
    const txt = textLines[i].text;
    const nextTxt = (i + 1 < textLines.length) ? textLines[i + 1].text : '';

    // Issue Date inline
    if (!issueCandidate) {
      const doiMatch = txt.match(/(?:DOI|Issue\s*Date|Date\s*of\s*Issue|Issued)\s*[:;\-\.]?\s*(\d{1,2}[\/\-\.]\d{1,2}[\/\-\.]\d{4})/i);
      if (doiMatch) {
        const cd = correctDateCandidate(doiMatch[1]);
        if (cd && cd.isValid) issueCandidate = cd;
      } else {
        // Label-anchored slashless fallback (same line or immediately next line)
        const doiSlashlessInline = txt.match(/(?:DOI|Issue\s*Date|Date\s*of\s*Issue|Issued)\s*[:;\-\.]?\s*(\d{8})\b/i);
        if (doiSlashlessInline) {
          issueCandidate = parseSlashlessDate(doiSlashlessInline[1]);
        } else if (/(?:DOI|Issue\s*Date|Date\s*of\s*Issue)/i.test(txt) && nextTxt) {
          const nextSlashless = nextTxt.match(/^\s*(\d{8})\b/);
          if (nextSlashless) issueCandidate = parseSlashlessDate(nextSlashless[1]);
        }
      }
    }

    // Expiry / Validity Date inline
    if (!expiryCandidate) {
      const expMatch = txt.match(/(?:Validity\s*\(NT\)|Valid\s*Till|Valid\s*Upto|Date\s*of\s*Validate|Validity|Expiry\s*Date|Exp\s*Date)\s*[:;\-\.]?\s*(\d{1,2}[\/\-\.]\d{1,2}[\/\-\.]\d{4})/i);
      if (expMatch) {
        const cd = correctDateCandidate(expMatch[1]);
        if (cd && cd.isValid) expiryCandidate = cd;
      } else {
        // Label-anchored slashless fallback (same line or immediately next line)
        const expSlashlessInline = txt.match(/(?:Validity\s*\(NT\)|Valid\s*Till|Valid\s*Upto|Date\s*of\s*Validate|Validity|Expiry\s*Date|Exp\s*Date)\s*[:;\-\.]?\s*(\d{8})\b/i);
        if (expSlashlessInline) {
          expiryCandidate = parseSlashlessDate(expSlashlessInline[1]);
        } else if (/(?:Validity|Valid\s*Till|Valid\s*Upto|Date\s*of\s*Validate|Expiry\s*Date)/i.test(txt) && nextTxt) {
          const nextSlashless = nextTxt.match(/^\s*(\d{8})\b/);
          if (nextSlashless) expiryCandidate = parseSlashlessDate(nextSlashless[1]);
        }
      }
    }

    // DOB inline
    if (!dobCandidate) {
      const dobMatch = txt.match(/(?:DOB|D0B|008|Date\s*of\s*Birth)\s*[:;\-\.]?\s*(\d{1,2}[\/\-\.]\d{1,2}[\/\-\.]\d{4})/i);
      if (dobMatch) {
        const cd = correctDateCandidate(dobMatch[1]);
        if (cd && cd.isValid && cd.year < 2015) dobCandidate = cd;
      } else {
        // Label-anchored slashless fallback (same line or immediately next line, e.g. "Date of Birth\n20121987")
        const dobSlashlessInline = txt.match(/(?:DOB|D0B|008|Date\s*of\s*Birth|of\s*Birth)\s*[:;\-\.]?\s*(\d{8})\b/i);
        if (dobSlashlessInline) {
          const cd = parseSlashlessDate(dobSlashlessInline[1]);
          if (cd && cd.year < 2015) dobCandidate = cd;
        } else if (/(?:DOB|D0B|Date\s*of\s*Birth|of\s*Birth)/i.test(txt) && nextTxt) {
          const nextSlashless = nextTxt.match(/^\s*(\d{8})\b/);
          if (nextSlashless) {
            const cd = parseSlashlessDate(nextSlashless[1]);
            if (cd && cd.year < 2015) dobCandidate = cd;
          }
        }
      }
    }
  }

  // Pattern 2: Sarathi column header row pairing:
  // "Issue Date   Validity (NT)" followed by line of dates "06-04-2023  04-07-2039"
  if (!issueCandidate || !expiryCandidate) {
    for (let i = 0; i < textLines.length - 1; i++) {
      const cur = textLines[i].text;
      if (/(?:Issue|\(ssue|I?ssueDate)/i.test(cur) || /Valid/i.test(cur)) {
        const nextLine = textLines[i + 1].text;
        const dateMatches = nextLine.match(/\b\d{1,2}[\/\-\.]\d{1,2}[\/\-\.]\d{4}\b/g) || [];
        if (dateMatches.length >= 2) {
          const d1 = correctDateCandidate(dateMatches[0]);
          const d2 = correctDateCandidate(dateMatches[1]);
          if (d1 && d1.isValid && !issueCandidate) issueCandidate = d1;
          if (d2 && d2.isValid && !expiryCandidate) expiryCandidate = d2;
          break;
        }
      }
    }
  }

  // Pattern 3: Unanchored multi-date chronological reconciliation
  if (!issueCandidate || !expiryCandidate) {
    const allDates = [];
    for (const l of textLines) {
      const dMatches = l.text.match(/\b\d{1,2}[\/\-\.]\d{1,2}[\/\-\.]\d{4}\b/g) || [];
      for (const dm of dMatches) {
        const cd = correctDateCandidate(dm);
        if (cd && cd.isValid && (!dobCandidate || cd.corrected !== dobCandidate.corrected)) {
          allDates.push(cd);
        }
      }
    }

    if (allDates.length >= 2) {
      allDates.sort((a, b) => a.year - b.year);
      if (!issueCandidate) issueCandidate = allDates[0];
      if (!expiryCandidate) expiryCandidate = allDates[allDates.length - 1];
    }
  }

  // Chronological reconciliation to prevent date swapping
  const currentYear = new Date().getFullYear();
  if (issueCandidate && expiryCandidate) {
    if (issueCandidate.year > expiryCandidate.year) {
      const temp = issueCandidate;
      issueCandidate = expiryCandidate;
      expiryCandidate = temp;
    }
  }
  if (issueCandidate && issueCandidate.year > currentYear + 1) {
    // A future date cannot be Issue Date; swap with Expiry
    if (!expiryCandidate) expiryCandidate = issueCandidate;
    issueCandidate = null;
  }
  if (expiryCandidate && dobCandidate && expiryCandidate.year <= dobCandidate.year) {
    expiryCandidate = null;
  }

  // -------------------------------------------------------------
  // FIELD 6: VEHICLE CLASS
  // -------------------------------------------------------------
  const classes = [];
  if (/\bLMV[-\s]?NT\b/i.test(fullText)) classes.push('LMV-NT');
  else if (/\bLMV[-\s]?TR\b/i.test(fullText)) classes.push('LMV-TR');
  else if (/\bLMV\b/i.test(fullText)) classes.push('LMV');
  if (/\bMCW[OGE]\b|\bMCWG\b/i.test(fullText)) classes.push('MCWG');
  if (/\bTRANS\b/i.test(fullText)) classes.push('TRANS');
  if (/\bHGMV\b/i.test(fullText) || /\bHMV\b/i.test(fullText)) classes.push('HGMV');
  if (/\bMGV\b/i.test(fullText)) classes.push('MGV');

  // Fallback: Infer from Sarathi front-side Non-Transport / Transport indicator
  if (classes.length === 0) {
    if (/\bValidity\s*\(\s*NT\s*\)|\b\(NT\)\b/i.test(fullText)) {
      classes.push('LMV (NT)');
    } else if (/\bValidity\s*\(\s*TR\s*\)|\b\(TR\)\b/i.test(fullText)) {
      classes.push('TRANS (TR)');
    }
  }

  const vehicleClassValue = classes.join(', ');

  // -------------------------------------------------------------
  // FIELD 7: BLOOD GROUP
  // -------------------------------------------------------------
  let bloodGroupValue = '';
  const bgLabeled = fullText.match(/(?:Blood\s*Group|BG)\s*[:;\-]?\s*(A|B|AB|O|0)\s*([+-]|POS|NEG)/i);
  const bgMatch = bgLabeled || fullText.match(/\b(A|B|AB|O)\s*([+-]|POS|NEG)(?:\s|$|,|\n|\r)/i);
  if (bgMatch) {
    const group = bgMatch[1] === '0' ? 'O' : bgMatch[1].toUpperCase();
    const sign = (bgMatch[2].toUpperCase().startsWith('P') || bgMatch[2] === '+') ? '+' : '-';
    bloodGroupValue = `${group}${sign}`;
  }

  const bestDl = selectBestCandidate(dlCandidates, 'STRICT_ID');
  const bestName = selectBestCandidate(nameCandidates, 'NAME');

  return {
    dlNumber: bestDl.value,
    fullName: bestName.value,
    dob: dobCandidate ? dobCandidate.corrected : '',
    issueDate: issueCandidate ? issueCandidate.corrected : '',
    validTill: expiryCandidate ? expiryCandidate.corrected : '',
    vehicleClass: vehicleClassValue,
    bloodGroup: bloodGroupValue,
    _meta: {
      dlNumber: bestDl,
      fullName: bestName,
      dob: { value: dobCandidate ? dobCandidate.corrected : '', confidence: dobCandidate ? 0.9 : 0, status: dobCandidate ? 'accepted' : 'unresolved' },
      issueDate: { value: issueCandidate ? issueCandidate.corrected : '', confidence: issueCandidate ? 0.9 : 0, status: issueCandidate ? 'accepted' : 'unresolved' },
      validTill: { value: expiryCandidate ? expiryCandidate.corrected : '', confidence: expiryCandidate ? 0.9 : 0, status: expiryCandidate ? 'accepted' : 'unresolved' },
      vehicleClass: { value: vehicleClassValue, confidence: vehicleClassValue ? 0.95 : 0, status: vehicleClassValue ? 'accepted' : 'unresolved' },
      bloodGroup: { value: bloodGroupValue, confidence: bloodGroupValue ? 0.9 : 0, status: bloodGroupValue ? 'accepted' : 'unresolved' }
    }
  };
}

module.exports = {
  extractDrivingLicenseDocument
};
