const path = require('path');
const sharp = require('sharp');

let PDFiumLibrary;
try {
  ({ PDFiumLibrary } = require('@hyzyla/pdfium'));
} catch (_) {
  ({ PDFiumLibrary } = require(path.resolve(__dirname, '../../node_modules/@hyzyla/pdfium/dist/index.cjs')));
}

let cachedLibrary = null;
let isInitializing = false;

/**
 * Initializes and caches the WebAssembly PDFium library instance.
 * PDFium is Google's official C++ PDF rendering engine (used in Chromium),
 * compiled to WebAssembly with zero native build or C++ compiler requirements.
 */
async function getPdfiumLibrary() {
  if (cachedLibrary) return cachedLibrary;

  if (isInitializing) {
    while (isInitializing) {
      await new Promise(r => setTimeout(r, 50));
    }
    return cachedLibrary;
  }

  isInitializing = true;
  try {
    cachedLibrary = await PDFiumLibrary.init();
    return cachedLibrary;
  } catch (err) {
    console.error('[PdfService] Failed to initialize WebAssembly PDFium:', err);
    throw err;
  } finally {
    isInitializing = false;
  }
}

/**
 * Checks if a given buffer or mimetype represents a PDF document.
 */
function isPdf(buffer, mimetype = '') {
  if (mimetype && mimetype.toLowerCase().includes('pdf')) {
    return true;
  }
  if (buffer && buffer.length >= 5) {
    const magic = buffer.slice(0, 5).toString('ascii');
    if (magic.startsWith('%PDF-')) {
      return true;
    }
  }
  return false;
}

/**
 * Pure Node.js & WebAssembly PDF Processor:
 * - Decrypts with password if provided (for e-Aadhaar and locked PDFs).
 * - Extracts native digital vector text stream.
 * - Renders Page 1 directly to a high-resolution PNG image buffer for MobileNet and OCR.
 * - 100% in-memory: zero disk I/O, zero Python dependencies, zero child process overhead.
 */
async function processPdf(pdfBuffer, options = {}) {
  const password = options.password || '';
  let library = null;
  let doc = null;

  try {
    library = await getPdfiumLibrary();
  } catch (initErr) {
    return {
      success: false,
      isEncrypted: false,
      error: `Failed to initialize PDF engine: ${initErr.message}`,
      pageCount: 0,
      nativeText: '',
      lines: [],
      imageBuffer: null,
      metadata: {}
    };
  }

  try {
    // 1. Load document with optional password
    try {
      doc = await library.loadDocument(pdfBuffer, password);
    } catch (loadErr) {
      if (/password/i.test(loadErr.message)) {
        return {
          success: false,
          isEncrypted: true,
          error: 'Password required or incorrect password',
          pageCount: 0,
          nativeText: '',
          lines: [],
          imageBuffer: null,
          metadata: {}
        };
      }
      return {
        success: false,
        isEncrypted: false,
        error: `Invalid or corrupt PDF document: ${loadErr.message}`,
        pageCount: 0,
        nativeText: '',
        lines: [],
        imageBuffer: null,
        metadata: {}
      };
    }

    const pageCount = doc.getPageCount();
    if (pageCount === 0) {
      doc.destroy();
      return {
        success: false,
        isEncrypted: false,
        error: 'PDF contains no pages.',
        pageCount: 0,
        nativeText: '',
        lines: [],
        imageBuffer: null,
        metadata: {}
      };
    }

    // 2. Open Page 1 (0-indexed)
    const page = doc.getPage(0);
    const nativeText = page.getText() || '';
    const lines = nativeText.split('\n').map(l => l.trim()).filter(Boolean);

    // 3. Render Page 1 to high-resolution PNG (Scale 2 = ~150 DPI)
    const rendered = await page.render({
      scale: 2,
      render: async (opt) => {
        return await sharp(opt.data, {
          raw: {
            width: opt.width,
            height: opt.height,
            channels: 4,
          },
        })
          .png()
          .toBuffer();
      }
    });

    // 4. Free WebAssembly memory handles
    page.close();
    doc.destroy();

    return {
      success: true,
      isEncrypted: false,
      error: null,
      pageCount,
      nativeText,
      lines,
      imageBuffer: rendered.data,
      metadata: {
        width: rendered.width,
        height: rendered.height
      }
    };

  } catch (err) {
    if (doc) {
      try { doc.destroy(); } catch (_) {}
    }
    return {
      success: false,
      isEncrypted: false,
      error: err.message || 'Error processing PDF document',
      pageCount: 0,
      nativeText: '',
      lines: [],
      imageBuffer: null,
      metadata: {}
    };
  }
}

module.exports = {
  isPdf,
  processPdf
};
