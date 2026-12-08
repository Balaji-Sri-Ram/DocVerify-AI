const sharp = require('sharp');
const modelService = require('../services/modelService');
const ocrService = require('../services/ocrService');
const { assessImageQuality, enhanceDocumentBuffer } = require('../services/imageQualityService');
const { evaluateDocumentRules } = require('../services/documentRules');
const { fuseMultimodalDecision, formatDocName } = require('../services/decisionEngine');
const { extractDocumentFields } = require('../services/fieldExtractor');
const { validateDocumentAuthenticity } = require('../services/authenticityValidator');
const { isPdf, processPdf } = require('../services/pdfService');

/**
 * POST /api/classify
 * Handles image upload and multimodal (Vision + OCR) document verification.
 */
async function classifyDocument(req, res, next) {
  try {
    // 1. Validate Image Upload
    if (!req.file || !req.file.buffer) {
      return res.status(400).json({
        success: false,
        status: 'UNRECOGNIZED_DOCUMENT',
        selectedType: req.body?.selectedType || null,
        detectedType: null,
        confidence: 0,
        message: 'No image uploaded. Please select and upload a document image.'
      });
    }

    // 2. Validate Selected Document Type
    const rawSelectedType = req.body?.selectedType || req.body?.documentType;
    if (!rawSelectedType || typeof rawSelectedType !== 'string' || !rawSelectedType.trim()) {
      return res.status(400).json({
        success: false,
        status: 'UNRECOGNIZED_DOCUMENT',
        selectedType: null,
        detectedType: null,
        confidence: 0,
        message: 'Missing document selection. Please select one of: Aadhaar, PAN, Passport, or Driving Licence.'
      });
    }

    const selectedType = rawSelectedType.trim().toLowerCase().replace(/[\s-]/g, '_');
    if (!modelService.CLASSES.includes(selectedType)) {
      return res.status(400).json({
        success: false,
        status: 'UNRECOGNIZED_DOCUMENT',
        selectedType: rawSelectedType,
        detectedType: null,
        confidence: 0,
        message: `Invalid document selection '${rawSelectedType}'. Must be one of: ${modelService.CLASSES.join(', ')}.`
      });
    }

    // 3. Process Input File (PDF Document vs Standard Image)
    const fileIsPdf = isPdf(req.file.buffer, req.file.mimetype) || req.file.originalname?.toLowerCase().endsWith('.pdf');
    let workingImageBuffer = req.file.buffer;
    let pdfData = null;

    if (fileIsPdf) {
      console.log(`[ClassifyController] Processing PDF document (${req.file.originalname})...`);
      const pdfPassword = req.body.password || req.body.pdfPassword || null;
      pdfData = await processPdf(req.file.buffer, { password: pdfPassword });

      if (pdfData.isEncrypted && !pdfData.success) {
        const docLabel = selectedType === 'aadhaar' ? 'e-Aadhaar'
          : selectedType === 'pan' ? 'e-PAN'
          : selectedType === 'passport' ? 'e-Passport'
          : selectedType === 'driving_license' ? 'e-Driving Licence'
          : 'document';
        const hint = selectedType === 'aadhaar' ? ' (e.g. for e-Aadhaar: First 4 letters of name in CAPITAL + 4-digit Year of Birth)'
          : selectedType === 'pan' ? ' (e.g. for e-PAN: Date of Birth in DDMMYYYY format)'
          : '';

        return res.status(400).json({
          success: false,
          status: 'PASSWORD_REQUIRED',
          selectedType,
          detectedType: null,
          confidence: 0,
          message: pdfPassword
            ? `The password entered is incorrect for this ${docLabel}. Please check and enter the correct password${hint} to unlock.`
            : `This ${docLabel} PDF document is password-protected. Please enter your password${hint} to unlock.`
        });
      }

      if (!pdfData.success || !pdfData.imageBuffer) {
        return res.status(400).json({
          success: false,
          status: 'UNRECOGNIZED_DOCUMENT',
          selectedType,
          detectedType: null,
          confidence: 0,
          message: `Failed to process PDF: ${pdfData.error || 'Unable to render document page.'}. Please upload a valid document.`
        });
      }

      workingImageBuffer = pdfData.imageBuffer;
    }

    // Validate image integrity via Sharp (distinguish corrupt/broken images)
    try {
      const metadata = await sharp(workingImageBuffer).metadata();
      if (!metadata.width || !metadata.height) {
        return res.status(400).json({
          success: false,
          status: 'UNRECOGNIZED_DOCUMENT',
          selectedType,
          detectedType: null,
          confidence: 0,
          message: 'The uploaded file is corrupt or not a readable document. Please upload a valid file.'
        });
      }
    } catch (sharpErr) {
      return res.status(400).json({
        success: false,
        status: 'UNRECOGNIZED_DOCUMENT',
        selectedType,
        detectedType: null,
        confidence: 0,
        message: `Corrupt or unsupported file format: ${sharpErr.message}. Please upload a valid JPEG, PNG, WebP, or PDF document.`
      });
    }

    // 4. Assess original image quality, then enhance/upscale strictly in RAM before verification:
    // Pipeline A: Visual MobileNet v2 Feature Extractor + Dense Head (Independent)
    // Pipeline B: Full-Resolution Multi-Language OCR Engine (Tesseract.js)
    // Pipeline C: Objective Image Quality & Sharpness Analysis (Laplacian Variance on original buffer)
    console.log(`[ClassifyController] Processing document (Claimed: ${selectedType})...`);

    const imageQuality = await assessImageQuality(workingImageBuffer);
    const enhancedImageBuffer = await enhanceDocumentBuffer(workingImageBuffer, imageQuality);

    const [visualPrediction, ocrExtraction] = await Promise.all([
      modelService.predictDocument(enhancedImageBuffer),
      ocrService.extractTextFromImage(workingImageBuffer)
    ]);

    // If PDF contains high-quality native digital vector text, merge it with OCR
    if (pdfData && pdfData.nativeText && pdfData.nativeText.trim().length >= 20) {
      console.log(`[ClassifyController] Merging ${pdfData.lines.length} lines of native digital PDF text stream...`);
      const pdfStructuredLines = pdfData.lines.map((text, idx) => ({
        text: text.trim(),
        confidence: 99,
        lineNum: idx + 1,
        blockNum: 1,
        bbox: { x0: 50, y0: 50 + idx * 25, x1: 500, y1: 70 + idx * 25, width: 450, height: 20 },
        source: 'pdf_digital_stream'
      }));

      ocrExtraction.rawText = pdfData.nativeText + '\n' + (ocrExtraction.rawText || '');
      ocrExtraction.engText = pdfData.nativeText + '\n' + (ocrExtraction.engText || '');
      ocrExtraction.lines = pdfData.lines.concat(ocrExtraction.lines || []);
      ocrExtraction.engLines = pdfData.lines.concat(ocrExtraction.engLines || []);

      if (!ocrExtraction.structured) {
        ocrExtraction.structured = { lines: pdfStructuredLines, words: [] };
      } else {
        ocrExtraction.structured.lines = pdfStructuredLines.concat(ocrExtraction.structured.lines || []);
      }
    }

    // 5. Evaluate Document-Specific Keywords & Patterns from OCR
    const ocrEvidence = evaluateDocumentRules(ocrExtraction.rawText);

    // 6. Decision Fusion Engine (Vision + OCR + Rules + Image Quality)
    const fusedDecision = fuseMultimodalDecision({
      selectedType,
      visualResult: visualPrediction,
      ocrEvidence,
      ocrTextConfidence: ocrExtraction.confidence,
      rawText: ocrExtraction.rawText,
      imageQuality
    });

    console.log(
      `[ClassifyController] Outcome: ${fusedDecision.status} | Final: ${fusedDecision.detectedType || 'None'} | Visual: ${visualPrediction.detectedType} (${(visualPrediction.confidence * 100).toFixed(1)}%) | OCR: ${fusedDecision.ocrResult.category || 'None'} (Score: ${fusedDecision.ocrResult.score})`
    );

    // 7. Extract structured identity fields and verify deep authenticity across any detected document
    const targetType = fusedDecision.detectedType;
    let extractedFields = {};
    let fieldReliability = {};

    const candidateDocType = targetType && targetType !== 'other' && targetType !== 'blurred_image'
      ? (targetType.startsWith('fake_') ? targetType.replace('fake_', '') : targetType)
      : null;

    if (candidateDocType) {
      const extractionText = ocrExtraction.engText || ocrExtraction.rawText;
      const extractionLines = (ocrExtraction.engLines && ocrExtraction.engLines.length > 0)
        ? ocrExtraction.engLines
        : ocrExtraction.lines;

      extractedFields = extractDocumentFields(
        candidateDocType,
        extractionText,
        extractionLines,
        ocrExtraction.structured
      );

      fieldReliability = extractedFields._meta || {};

      // Privacy-safe masked log of extracted fields
      const maskedSummary = Object.keys(extractedFields).map(k => {
        const val = extractedFields[k];
        if (!val) return `${k}: <empty>`;
        const masked = val.length > 4 ? `${val.slice(0, 2)}***${val.slice(-2)}` : '***';
        return `${k}: ${masked} (${fieldReliability[k] ? fieldReliability[k].status : 'ok'})`;
      }).join(' | ');

      console.log(`[FieldExtractor] Extracted ${Object.keys(extractedFields).length} fields for ${candidateDocType}: ${maskedSummary}`);

      // Post-extraction deep authenticity check (e.g. Verhoeff, PAN 4th & 5th chars, State Code, Legal age)
      const postAuth = validateDocumentAuthenticity(
        candidateDocType,
        extractedFields,
        extractionText,
        visualPrediction.confidence
      );

      if (postAuth.isCriticalFailure) {
        const failureIssue = (postAuth.issues && postAuth.issues[0]) || postAuth.explanation || 'Failed statutory authenticity checks.';
        console.warn(`[Authenticity Gate] Document failed deep authenticity check: ${failureIssue}`);
        const docTitle = formatDocName(candidateDocType);
        fusedDecision.status = 'INVALID_DOCUMENT';
        fusedDecision.isFake = true;
        fusedDecision.subStatus = 'FAKE_OR_INVALID';
        fusedDecision.detectedType = `fake_${candidateDocType}`;

        if (selectedType && selectedType !== candidateDocType) {
          const selectedDocTitle = formatDocName(selectedType);
          fusedDecision.message = `Invalid / Fake ${docTitle} Detected. You selected ${selectedDocTitle}, but the uploaded file is a fabricated ${docTitle}: ${failureIssue} Please upload an authentic, government-issued document.`;
        } else {
          fusedDecision.message = `Invalid / Fake ${docTitle} Detected: ${failureIssue} Please upload an authentic, government-issued document.`;
        }

        fusedDecision.explanation = `Authenticity Verification Failed for ${docTitle}: ${postAuth.explanation || failureIssue} ` + fusedDecision.explanation;
        extractedFields = {};
      } else {
        if (fusedDecision.isFake) {
          // Preliminary pre-extraction authenticity check had flagged a false alarm before fields were extracted.
          // Now that post-extraction authenticity passed, restore the genuine classification outcome.
          fusedDecision.isFake = false;
          fusedDecision.subStatus = undefined;
          fusedDecision.detectedType = candidateDocType;
          const docTitle = formatDocName(candidateDocType);
          if (selectedType && candidateDocType === selectedType) {
            fusedDecision.status = 'CORRECT_DOCUMENT';
            fusedDecision.message = `Your uploaded document matches the selected ${docTitle} category.`;
          } else {
            fusedDecision.status = 'WRONG_DOCUMENT';
            fusedDecision.message = `You selected ${formatDocName(selectedType)}, but the uploaded document appears to be a ${docTitle}.`;
          }
        }

        if (fusedDecision.status !== 'CORRECT_DOCUMENT') {
          // If the detected document is authentic but does not match the user's selected category,
          // clear extracted fields so the wrong form is not pre-filled.
          extractedFields = {};
        }
      }
    }

    // 8. Return Clean, Consistent JSON Response
    const previewThumbnail = fileIsPdf && workingImageBuffer
      ? `data:image/png;base64,${workingImageBuffer.toString('base64')}`
      : null;

    return res.status(200).json({
      success: true,
      ...fusedDecision,
      extractedFields,
      fieldReliability,
      rawOcrText: ocrExtraction.rawText,
      isPdf: !!fileIsPdf,
      previewThumbnail,
      // Backwards compatibility for existing UI
      probabilities: visualPrediction.probabilities
    });

  } catch (error) {
    console.error('[Classify Error]:', error);
    next(error);
  }
}

module.exports = {
  classifyDocument,
  formatDocName
};
