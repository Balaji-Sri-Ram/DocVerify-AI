/**
 * Deterministic Candidate Scoring & Reliability Engine.
 * Combines OCR confidence, spatial anchor proximity, layout positioning,
 * linguistic characteristics, and format validation into an explainable score.
 */

const THRESHOLDS = {
  STRICT_ID: 0.70,
  NAME: 0.60,
  DATE: 0.65,
  GENERAL_TEXT: 0.50,
  ADDRESS: 0.45
};

// Common government headers, department names, and camera watermarks to heavily penalize
const BLOCKED_TOKENS = new Set([
  'government', 'india', 'govt', 'unique', 'identification', 'authority', 'uidai',
  'income', 'tax', 'department', 'permanent', 'account', 'number', 'card',
  'father', 'fathers', 'mother', 'name', 'date', 'birth', 'year', 'yob', 'dob',
  'male', 'female', 'transgender', 'address', 'signature', 'holders', 'director',
  'deputy', 'republic', 'passport', 'driving', 'licence', 'license', 'union',
  'transport', 'motor', 'vehicles', 'form', 'valid', 'validity', 'from', 'to',
  'till', 'upto', 'holder', 'issued', 'issue', 'first', 'expiry', 'exp',
  'authorized', 'authorisation', 'class', 'lmv', 'mcwg', 'cov', 'son', 'daughter',
  'wife', 'husband', 'of', 'blood', 'group', 'organ', 'donor', 'donar', 'village',
  'tehsil', 'district', 'dist', 'post', 'pin', 'pincode', 'road', 'street',
  'flat', 'wing', 'building', 'truck', 'terminal', 'uttar', 'pradesh', 'maharashtra',
  'karnataka', 'tamil', 'nadu', 'kerala', 'telangana', 'andhra', 'delhi', 'gujarat',
  'rajasthan', 'punjab', 'haryana', 'bihar', 'bengal', 'odisha', 'redmi', 'xiaomi',
  'poco', 'realme', 'oppo', 'vivo', 'oneplus', 'samsung', 'iphone', 'dual',
  'camera', 'shot', 'note', 'pro', 'incometax', 'taxdepartment', 'ofindia',
  'govtofindia', 'governmentofindia', 'uniqueidentification', 'drivinglicence'
]);

const RELATION_AND_HEADER_PATTERN = /\b(?:son\s*\/?\s*daughter|daughter\s*\/?\s*wife|son\s+daughter\s+wife|s\/d\/?m?w\s+of|sdw\s+of|s\/o|d\/o|w\/o|c\/o|care\s+of|address|blood\s*group|organ\s*don|holder'?s?\s*signature|impression\s+of|validity|date\s*of|issue\s*date|indian\s+union|issued\s+by|govt\.?\s*of|government\s+of|income\s*tax|permanent\s+account|redmi|camera|shot\s+on)\b/i;

/**
 * Evaluates candidate suitability and returns a ranked list of candidates.
 */
function rankCandidates(candidates, fieldType = 'GENERAL_TEXT') {
  if (!candidates || candidates.length === 0) return [];

  const threshold = THRESHOLDS[fieldType] || THRESHOLDS.GENERAL_TEXT;

  const scored = candidates.map(cand => {
    let score = 0;
    const bonuses = [];
    const penalties = [];

    const rawText = cand.rawText || '';
    const cleaned = cand.cleaned || rawText.trim();
    const ocrConf = (cand.ocrConfidence !== undefined ? cand.ocrConfidence : 75) / 100;

    // 1. Base Score from OCR Confidence (weight: 0.35)
    score += Math.max(0.1, Math.min(1.0, ocrConf)) * 0.35;
    bonuses.push(`ocr_conf(${Math.round(ocrConf * 100)}%)`);

    // 2. Spatial Anchor Proximity / Source Method (weight: 0.30)
    if (cand.distanceScore !== undefined) {
      score += Math.max(0, Math.min(1.0, cand.distanceScore)) * 0.30;
      bonuses.push(`anchor_dist(${Math.round(cand.distanceScore * 100)}%)`);
    } else if (cand.method === 'anchor_spatial' || cand.method === 'label_match' || cand.method === 'direct_label_match') {
      score += 0.28;
      bonuses.push('direct_label_match');
    } else if (cand.method === 'mrz_decoding') {
      score += 0.30;
      bonuses.push('mrz_decoding');
    } else if (cand.method === 'state_rto_regex' || cand.method === 'direct_regex' || cand.method === 'visual_regex') {
      score += 0.25;
      bonuses.push('regex_detected');
    } else {
      score += 0.15;
    }

    // 3. Pattern / Format Validation (weight: 0.35)
    const isNamePattern = fieldType === 'NAME' && /^[A-Za-z\s\.\']{3,}$/.test(cleaned) && !/\d/.test(cleaned);
    if (cand.isValidPattern || isNamePattern) {
      score += 0.35;
      bonuses.push('valid_pattern_match');
    }

    // 4. Field-specific linguistic heuristics
    if (fieldType === 'NAME') {
      // Check for relation lines or header text
      if (RELATION_AND_HEADER_PATTERN.test(rawText) || RELATION_AND_HEADER_PATTERN.test(cleaned)) {
        score -= 0.60;
        penalties.push('relation_or_header_match');
      }

      // Check for stopwords
      const words = cleaned.toLowerCase().split(/[\s,:\/\-]+/).filter(Boolean);
      let stopwordCount = 0;
      for (const w of words) {
        if (BLOCKED_TOKENS.has(w)) stopwordCount++;
      }
      if (stopwordCount > 0) {
        score -= Math.min(0.70, stopwordCount * 0.25);
        penalties.push(`stopwords_found(${stopwordCount})`);
      }

      // Check word composition
      const upperWords = cleaned.split(/\s+/).filter(w => /^[A-Z]{2,}$/.test(w));
      if (upperWords.length >= 2) {
        score += 0.15;
        bonuses.push('multi_word_all_caps');
      } else if (upperWords.length === 1 && cleaned.length >= 3) {
        score += 0.10;
        bonuses.push('single_word_all_caps');
      } else if (/^[A-Z][a-z]+(?:\s+[A-Z][a-z]+)+$/.test(cleaned)) {
        score += 0.15;
        bonuses.push('multi_word_title_case');
      } else if (/^[A-Z][a-z]{2,}$/.test(cleaned)) {
        score += 0.10;
        bonuses.push('single_word_title_case');
      }

      // Digits in name penalty
      if (/\d/.test(cleaned)) {
        score -= 0.50;
        penalties.push('digits_in_name');
      }

      // Too short / single letter penalty
      if (cleaned.length < 3) {
        score -= 0.50;
        penalties.push('too_short');
      }
    } else if (fieldType === 'STRICT_ID') {
      if (!cand.isValidPattern) {
        score -= 0.50;
        penalties.push('invalid_id_pattern');
      }
    } else if (fieldType === 'DATE') {
      const isSlashDate = /^\d{1,2}\/\d{1,2}\/\d{4}$/.test(cand.cleaned);
      const isDate = cand.isValidDate || isSlashDate;
      if (isDate) {
        score += 0.15;
        bonuses.push('valid_calendar_date');
      } else {
        score -= 0.50;
        penalties.push('invalid_calendar_date');
      }

      if (isSlashDate && !cand.isUnspacedStamp) {
        score += 0.10;
        bonuses.push('standard_date_format');
      }
      if (cand.isIssueStamp) {
        score -= 0.40;
        penalties.push('issue_date_stamp_penalty');
      }
    }

    // Apply any context-correction penalty
    if (cand.confidencePenalty) {
      score -= cand.confidencePenalty;
      penalties.push(`correction_penalty(-${Math.round(cand.confidencePenalty * 100)}%)`);
    }

    // Clamp score to [0.0, 1.0]
    const finalScore = parseFloat(Math.max(0, Math.min(1.0, score)).toFixed(2));
    const status = finalScore >= threshold ? 'accepted' : (finalScore >= threshold - 0.20 ? 'low_confidence' : 'unresolved');

    return {
      ...cand,
      cleaned,
      finalScore,
      threshold,
      status,
      bonuses,
      penalties
    };
  });

  // Sort descending by finalScore
  scored.sort((a, b) => b.finalScore - a.finalScore);
  return scored;
}

/**
 * Selects best candidate or returns an unresolved empty object if below threshold.
 */
function selectBestCandidate(candidates, fieldType = 'GENERAL_TEXT') {
  const ranked = rankCandidates(candidates, fieldType);
  if (ranked.length === 0) {
    return {
      value: '',
      confidence: 0,
      status: 'unresolved',
      method: 'none',
      bbox: null,
      candidatesCount: 0
    };
  }

  const best = ranked[0];
  if (best.status === 'unresolved' || !best.cleaned) {
    return {
      value: '',
      confidence: best.finalScore,
      status: 'unresolved',
      method: best.method || 'rejected',
      bbox: best.bbox || null,
      candidatesCount: ranked.length
    };
  }

  return {
    value: best.cleaned,
    confidence: best.finalScore,
    status: best.status,
    method: best.method || 'scored_candidate',
    bbox: best.bbox || null,
    candidatesCount: ranked.length
  };
}

module.exports = {
  THRESHOLDS,
  BLOCKED_TOKENS,
  RELATION_AND_HEADER_PATTERN,
  rankCandidates,
  selectBestCandidate
};
