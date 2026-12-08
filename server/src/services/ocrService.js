const { createWorker } = require('tesseract.js');
const sharp = require('sharp');

let engWorker = null;
let multiWorker = null;
let isInitializingEng = false;
let isInitializingMulti = false;

const PREPROCESS_VARIANTS = {
  DEFAULT: 'default',
  HIGH_CONTRAST: 'high_contrast',
  THRESHOLD: 'threshold',
  FINE_DETAILS: 'fine_details'
};

/**
 * Initializes and caches a fast, high-precision English Tesseract worker.
 * Using 'eng' alone prevents regional-script character hallucinations on English
 * names, IDs, dates, and MRZ lines, and runs ~4x faster.
 */
async function initOcrWorker() {
  if (engWorker) return engWorker;
  if (isInitializingEng) {
    while (isInitializingEng) {
      await new Promise(r => setTimeout(r, 100));
    }
    return engWorker;
  }

  isInitializingEng = true;
  try {
    console.log('[OcrService] Initializing fast English Tesseract worker (eng)...');
    engWorker = await createWorker('eng');
    console.log('[OcrService] English Tesseract worker ready.');
    return engWorker;
  } catch (err) {
    console.error('[OcrService] Failed to initialize English worker:', err.message);
    throw err;
  } finally {
    isInitializingEng = false;
  }
}

/**
 * Lazily initializes the multi-language worker (eng + hin + regional scripts)
 * only when a document has sparse English text (e.g. regional-only Aadhaar).
 */
async function initMultiLangWorker() {
  if (multiWorker) return multiWorker;
  if (isInitializingMulti) {
    while (isInitializingMulti) {
      await new Promise(r => setTimeout(r, 100));
    }
    return multiWorker;
  }

  isInitializingMulti = true;
  try {
    console.log('[OcrService] Initializing multi-language fallback worker (eng + hin + regional)...');
    multiWorker = await createWorker(['eng', 'hin', 'tel', 'tam', 'kan', 'mal']);
    console.log('[OcrService] Multi-language worker ready.');
    return multiWorker;
  } catch (err) {
    console.error('[OcrService] Failed to initialize multi-language worker:', err.message);
    throw err;
  } finally {
    isInitializingMulti = false;
  }
}

/**
 * Preprocess image buffer with controlled variants:
 * - 'default': Standard contrast normalization + sharpening (optimal for 85%+ cards)
 * - 'high_contrast': Stronger gamma & normalization (for dark or low-contrast photos)
 * - 'threshold': Binarization (for noisy/glossy backgrounds)
 * - 'fine_details': Higher resolution ceiling & micro-sharpening (for tiny ID numbers)
 */
async function preprocessForOcr(buffer, variant = 'default') {
  try {
    const meta = await sharp(buffer).metadata();
    let pipeline = sharp(buffer).rotate();

    const maxDim = Math.max(meta.width || 0, meta.height || 0);
    const targetMaxDim = variant === 'fine_details' ? 2000 : 1600;

    if (maxDim > targetMaxDim) {
      pipeline = pipeline.resize({
        width: (meta.width && meta.width >= meta.height) ? targetMaxDim : undefined,
        height: (meta.height && meta.height > meta.width) ? targetMaxDim : undefined,
        fit: 'inside',
        withoutEnlargement: true
      });
    } else if (meta.width && meta.width < 800) {
      pipeline = pipeline.resize({
        width: Math.min(meta.width * 2, targetMaxDim),
        withoutEnlargement: false
      });
    }

    if (variant === 'high_contrast') {
      return await pipeline
        .grayscale()
        .gamma(1.2)
        .normalize()
        .sharpen({ sigma: 1.5, m1: 1.5, m2: 2.0 })
        .toBuffer();
    } else if (variant === 'threshold') {
      return await pipeline
        .grayscale()
        .normalize()
        .threshold(135)
        .toBuffer();
    } else if (variant === 'fine_details') {
      return await pipeline
        .grayscale()
        .normalize()
        .sharpen({ sigma: 0.8, m1: 0.5, m2: 1.0 })
        .toBuffer();
    }

    // Default variant
    return await pipeline
      .grayscale()
      .normalize()
      .sharpen()
      .toBuffer();
  } catch (err) {
    console.warn('[OcrService] Preprocessing warning, falling back to original buffer:', err.message);
    return buffer;
  }
}

/**
 * Converts Tesseract.js blocks/paragraphs/lines/words hierarchy into a
 * flat, clean structured OCR document with 2D bounding boxes and line indices.
 * Bounding boxes are automatically mapped back to the original image's coordinate space.
 */
function normalizeStructuredOcr(data, origMeta = {}, prepMeta = {}, variant = 'default') {
  const blocks = [];
  const lines = [];
  const words = [];

  const origWidth = origMeta.width || prepMeta.width || 0;
  const origHeight = origMeta.height || prepMeta.height || 0;
  const prepWidth = prepMeta.width || origWidth || 1;
  const prepHeight = prepMeta.height || origHeight || 1;

  const scaleX = prepWidth > 0 ? (origWidth / prepWidth) : 1;
  const scaleY = prepHeight > 0 ? (origHeight / prepHeight) : 1;

  const mapBbox = (b) => {
    if (!b) return null;
    const x0 = Math.round(b.x0 * scaleX);
    const y0 = Math.round(b.y0 * scaleY);
    const x1 = Math.round(b.x1 * scaleX);
    const y1 = Math.round(b.y1 * scaleY);
    return {
      x0,
      y0,
      x1,
      y1,
      width: Math.max(0, x1 - x0),
      height: Math.max(0, y1 - y0)
    };
  };

  const rawBlocks = data.blocks || [];
  let blockIndex = 0;
  let lineIndex = 0;
  let wordIndex = 0;

  for (const b of rawBlocks) {
    const blockBbox = mapBbox(b.bbox);

    const currentBlock = {
      blockNum: blockIndex,
      text: (b.text || '').trim(),
      confidence: Math.round(b.confidence || 0),
      bbox: blockBbox,
      paragraphs: []
    };

    let paraIndex = 0;
    for (const p of (b.paragraphs || [])) {
      const currentPara = {
        paraNum: paraIndex,
        lines: []
      };

      for (const l of (p.lines || [])) {
        const lineText = (l.text || '').replace(/[\r\n]+/g, ' ').trim();
        if (!lineText) continue;

        const lineBbox = mapBbox(l.bbox);

        const lineWords = [];
        for (const w of (l.words || [])) {
          const wordText = (w.text || '').trim();
          if (!wordText) continue;

          const wordBbox = mapBbox(w.bbox);

          const wordObj = {
            text: wordText,
            confidence: Math.round(w.confidence || 0),
            bbox: wordBbox,
            blockNum: blockIndex,
            paraNum: paraIndex,
            lineNum: lineIndex,
            wordNum: wordIndex++,
            source: 'tesseract',
            variant
          };

          lineWords.push(wordObj);
          words.push(wordObj);
        }

        const lineObj = {
          text: lineText,
          confidence: Math.round(l.confidence || 0),
          bbox: lineBbox,
          blockNum: blockIndex,
          paraNum: paraIndex,
          lineNum: lineIndex++,
          source: 'tesseract',
          variant,
          words: lineWords
        };

        currentPara.lines.push(lineObj);
        lines.push(lineObj);
      }

      currentBlock.paragraphs.push(currentPara);
      paraIndex++;
    }

    blocks.push(currentBlock);
    blockIndex++;
  }

  return {
    imageWidth: origWidth,
    imageHeight: origHeight,
    blocks,
    lines,
    words
  };
}

/**
 * Extracts structured OCR text from an image buffer:
 * - Always runs clean English OCR first with { text: true, blocks: true }
 * - Produces structured tokens (words, lines, blocks with 2D bounding boxes and confidences)
 * - Retains plain-text backwards compatibility (rawText, engText, lines, engLines)
 * - Multi-language pass triggered only when English alphanumeric content is sparse (< 30 chars)
 */
async function extractTextFromImage(imageBuffer, options = {}) {
  const variant = options.variant || PREPROCESS_VARIANTS.DEFAULT;
  const skipFallback = options.skipFallback || false;

  const worker = await initOcrWorker();
  const origMeta = await sharp(imageBuffer).metadata().catch(() => ({}));
  const preprocessedBuffer = await preprocessForOcr(imageBuffer, variant);
  const prepMeta = await sharp(preprocessedBuffer).metadata().catch(() => ({}));

  // Request structured blocks & text
  let result = await worker.recognize(preprocessedBuffer, {}, { text: true, blocks: true });
  let engText = result.data.text || '';
  let confidence = result.data.confidence || 0;

  // If text is virtually empty, try original buffer directly as fallback
  if (engText.trim().length < 20 && !skipFallback) {
    try {
      const fallbackResult = await worker.recognize(imageBuffer, {}, { text: true, blocks: true });
      if ((fallbackResult.data.text || '').trim().length > engText.trim().length) {
        result = fallbackResult;
        engText = fallbackResult.data.text || '';
        confidence = fallbackResult.data.confidence || 0;
      }
    } catch (_) {
      // Keep first result
    }
  }

  let rawText = engText;
  let activeData = result.data;
  const engAlnumCount = (engText.match(/[A-Za-z0-9]/g) || []).length;

  // Regional script fallback only when English text is sparse (e.g. regional-script Aadhaar)
  if (engAlnumCount < 30 && !skipFallback) {
    try {
      const mWorker = await initMultiLangWorker();
      const multiResult = await mWorker.recognize(preprocessedBuffer, {}, { text: true, blocks: true });
      if ((multiResult.data.text || '').trim().length > rawText.trim().length) {
        rawText = multiResult.data.text || '';
        confidence = Math.max(confidence, multiResult.data.confidence || 0);
        // Only switch active structured data if multi-lang returned meaningful blocks
        if (multiResult.data.blocks && multiResult.data.blocks.length > 0) {
          activeData = multiResult.data;
        }
      }
    } catch (_) {
      // Keep English result
    }
  }

  const structured = normalizeStructuredOcr(activeData, origMeta, prepMeta, variant);

  // Backwards compatible line arrays
  let engLines = engText.split('\n').map(l => l.trim()).filter(Boolean);
  let rawLines = rawText.split('\n').map(l => l.trim()).filter(Boolean);

  // Step 4.5: For Indian PAN Cards, run a high-precision Left-Column Pass.
  // Standard PAN cards have a strict two-column layout:
  // - Left 55-60%: Cardholder Name, Father's Name, DOB, and PAN number.
  // - Right 40-45%: Large QR code and 8-digit issue date stamp.
  // Processing the left text zone in isolation prevents the complex QR code matrix
  // from interfering with page segmentation or injecting noise into names.
  const isPan = options.documentType === 'pan' ||
    /\b(?:Permanent\s*Account\s*Number|Income\s*Tax|स्थायी\s*लेखा|[A-Z]{5}[0-9O]{4}[A-Z])\b/i.test(rawText);

  if (isPan && origMeta.width && origMeta.height && origMeta.width > origMeta.height && !options.skipPanZone) {
    try {
      const leftWidth = Math.floor(origMeta.width * 0.60);
      const leftBuffer = await sharp(imageBuffer)
        .extract({ left: 0, top: 0, width: leftWidth, height: origMeta.height })
        .grayscale()
        .normalize()
        .sharpen()
        .toBuffer();

      const leftResult = await worker.recognize(leftBuffer, {}, { text: true, blocks: true });
      const leftText = leftResult.data.text || '';
      if (leftText.trim().length >= 10) {
        const leftPrepMeta = await sharp(leftBuffer).metadata().catch(() => ({}));
        const leftStructured = normalizeStructuredOcr(
          leftResult.data,
          { width: leftWidth, height: origMeta.height },
          leftPrepMeta,
          'pan_left_column'
        );

        // Prepend clean left column lines so spatial and reading sequence matches left zone first
        structured.lines = (leftStructured.lines || []).concat(structured.lines || []);
        const leftLns = leftText.split('\n').map(l => l.trim()).filter(Boolean);
        rawLines = leftLns.concat(rawLines);
        engLines = leftLns.concat(engLines);
        rawText = leftText + '\n' + rawText;
        engText = leftText + '\n' + engText;
      }
    } catch (panErr) {
      console.warn('[OcrService] PAN left zone OCR warning:', panErr.message);
    }
  }

  // Step 4.6: For Indian Driving Licences with guilloche wave backgrounds (e.g. Union of India / Sarathi cards),
  // colored wave lines can obscure slashes in dates (e.g. 22/09/2033, 23/09/2013, 20/12/1987).
  // If fewer than 2 formatted dates were resolved on a DL, run a clean threshold(115) pass to strip background lines.
  const isDl = options.documentType === 'driving_license' ||
    /\b(?:Driving\s*Licen[cs]e|Union\s*of\s*India|Motor\s*Vehicle)\b/i.test(rawText) ||
    /\b[A-Z]{2}\d{2}\s?\d{4}\d{6,7}\b/i.test(rawText);

  const detectedDateCount = (rawText.match(/\b\d{1,2}[\/\-\.]\d{1,2}[\/\-\.]\d{4}\b/g) || []).length;

  if (isDl && detectedDateCount < 2 && !options.skipDlThreshold) {
    try {
      const threshPipeline = sharp(imageBuffer)
        .rotate()
        .resize({
          width: (origMeta.width && origMeta.width < 1600) ? 1600 : undefined,
          fit: 'inside',
          withoutEnlargement: false
        })
        .grayscale()
        .normalize()
        .threshold(115);

      const threshBuffer = await threshPipeline.toBuffer();
      const threshResult = await worker.recognize(threshBuffer, {}, { text: true, blocks: true });
      const threshText = threshResult.data.text || '';

      if (threshText.trim().length >= 15) {
        const threshPrepMeta = await sharp(threshBuffer).metadata().catch(() => ({}));
        const threshStructured = normalizeStructuredOcr(
          threshResult.data,
          origMeta,
          threshPrepMeta,
          'dl_threshold_115'
        );

        structured.lines = (structured.lines || []).concat(threshStructured.lines || []);
        const threshLns = threshText.split('\n').map(l => l.trim()).filter(Boolean);
        rawLines = rawLines.concat(threshLns);
        engLines = engLines.concat(threshLns);
        rawText = rawText + '\n' + threshText;
        engText = engText + '\n' + threshText;
      }
    } catch (dlErr) {
      console.warn('[OcrService] DL guilloche-suppression OCR warning:', dlErr.message);
    }
  }

  // Step 4.7: For Aadhaar Cards (especially PVC cards or phone photos on dark backgrounds),
  // dark borders and bottom holographic gradients can cause default Otsu binarization to drop the 12-digit number.
  // If no 12-digit Aadhaar number was found, run a clean threshold(135) recovery pass.
  const isAadhaar = options.documentType === 'aadhaar' ||
    /\b(?:Aadhaar|Aadhar|UIDAI|Unique\s*Identification|Mera\s*Aadhaar|Government\s*of\s*India)\b/i.test(rawText);
  const has12DigitAadhaar = /\b\d{4}\s?\d{4}\s?\d{4}\b/.test(rawText);

  if (isAadhaar && !has12DigitAadhaar && !options.skipAadhaarThreshold) {
    try {
      const threshBuffer = await preprocessForOcr(imageBuffer, PREPROCESS_VARIANTS.THRESHOLD);
      const threshResult = await worker.recognize(threshBuffer, {}, { text: true, blocks: true });
      const threshText = threshResult.data.text || '';

      if (threshText.trim().length >= 15) {
        const threshPrepMeta = await sharp(threshBuffer).metadata().catch(() => ({}));
        const threshStructured = normalizeStructuredOcr(
          threshResult.data,
          origMeta,
          threshPrepMeta,
          'aadhaar_threshold_135'
        );

        structured.lines = (structured.lines || []).concat(threshStructured.lines || []);
        const threshLns = threshText.split('\n').map(l => l.trim()).filter(Boolean);
        rawLines = rawLines.concat(threshLns);
        engLines = engLines.concat(threshLns);
        rawText = rawText + '\n' + threshText;
        engText = engText + '\n' + threshText;
      }
    } catch (aadhaarErr) {
      console.warn('[OcrService] Aadhaar threshold recovery OCR warning:', aadhaarErr.message);
    }
  }

  return {
    rawText,
    engText,
    confidence: Math.round(confidence),
    lines: rawLines,
    engLines,
    structured
  };
}

/**
 * Targeted Regional OCR:
 * Crops a specific bounding box from the document image and runs OCR on that sub-region.
 * Used for targeted re-evaluation of missing or ambiguous fields (e.g. Name, DOB, DL number).
 */
async function ocrRegion(imageBuffer, cropBbox, variant = PREPROCESS_VARIANTS.DEFAULT) {
  try {
    const meta = await sharp(imageBuffer).metadata();
    const left = Math.max(0, Math.floor(cropBbox.x0 !== undefined ? cropBbox.x0 : (cropBbox.left || 0)));
    const top = Math.max(0, Math.floor(cropBbox.y0 !== undefined ? cropBbox.y0 : (cropBbox.top || 0)));
    const right = Math.min(meta.width, Math.ceil(cropBbox.x1 !== undefined ? cropBbox.x1 : (left + (cropBbox.width || 100))));
    const bottom = Math.min(meta.height, Math.ceil(cropBbox.y1 !== undefined ? cropBbox.y1 : (top + (cropBbox.height || 40))));
    const width = right - left;
    const height = bottom - top;

    if (width < 15 || height < 10) return null;

    const croppedBuffer = await sharp(imageBuffer)
      .extract({ left, top, width, height })
      .toBuffer();

    return await extractTextFromImage(croppedBuffer, { variant, skipFallback: true });
  } catch (err) {
    console.warn('[OcrService] Regional OCR error:', err.message);
    return null;
  }
}

/**
 * Cleanly terminates OCR workers on server shutdown.
 */
async function terminateWorker() {
  if (engWorker) {
    await engWorker.terminate();
    engWorker = null;
  }
  if (multiWorker) {
    await multiWorker.terminate();
    multiWorker = null;
  }
}

module.exports = {
  PREPROCESS_VARIANTS,
  initOcrWorker,
  initMultiLangWorker,
  preprocessForOcr,
  extractTextFromImage,
  ocrRegion,
  terminateWorker
};
