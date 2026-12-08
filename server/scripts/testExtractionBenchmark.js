/**
 * Automated Extraction Benchmark & Test Suite
 * Comprehensive edge-case tests across Aadhaar, PAN, DL, and Passport.
 */

const assert = require('assert');
const { extractDocumentFields, extractPanFields } = require('../src/services/extraction');
const { validateDocumentAuthenticity } = require('../src/services/authenticityValidator');
const { fuseMultimodalDecision } = require('../src/services/decisionEngine');
const {
  correctPanCandidate,
  correctAadhaarCandidate,
  correctDrivingLicenseCandidate,
  correctPassportCandidate,
  correctDateCandidate
} = require('../src/services/extraction/contextCorrector');

console.log('====================================================');
console.log('       DOCVERIFY EXTRACTION BENCHMARK SUITE         ');
console.log('====================================================\n');

let totalTests = 0;
let passedTests = 0;

function runTest(testName, testFn) {
  totalTests++;
  try {
    const start = Date.now();
    testFn();
    const duration = Date.now() - start;
    console.log(`  [PASS] ${testName} (${duration}ms)`);
    passedTests++;
  } catch (err) {
    console.error(`  [FAIL] ${testName}`);
    console.error(`         ${err.message}`);
  }
}

// ---------------------------------------------------------
// TEST 1: User's Driving Licence Sample (from Screenshot)
// ---------------------------------------------------------
runTest('Driving Licence: UP24 20230002902 (Anuj Sharma)', () => {
  const structuredOcr = {
    lines: [
      { text: 'INDIAN UNION DRIVING LICENCE', confidence: 95, bbox: { x0: 200, y0: 80, x1: 600, y1: 110 } },
      { text: 'ISSUED BY GOVERNMENT OF UTTAR PRADESH', confidence: 93, bbox: { x0: 190, y0: 115, x1: 610, y1: 135 } },
      { text: 'UP24 20230002902', confidence: 96, bbox: { x0: 250, y0: 150, x1: 500, y1: 175 } },
      { text: 'Issue Date Validity ( NT ) Validity ( TR )', confidence: 88, bbox: { x0: 250, y0: 200, x1: 650, y1: 220 } },
      { text: '06-04-2023 04-07-2039', confidence: 92, bbox: { x0: 250, y0: 225, x1: 520, y1: 245 } },
      { text: 'Name : ANUJ SHARMA', confidence: 95, bbox: { x0: 160, y0: 300, x1: 450, y1: 320 } },
      { text: 'Date Of Birth : 05-07-1997 Blood Group: O+ Organ Donar:', confidence: 90, bbox: { x0: 160, y0: 330, x1: 620, y1: 350 } },
      { text: 'Son/Daughter/Wife of : RAM SHARMA', confidence: 89, bbox: { x0: 160, y0: 360, x1: 450, y1: 380 } },
      { text: 'Address : Village Naushera Teh Budaun District- Budaun Uttar Pradesh 243601', confidence: 87, bbox: { x0: 160, y0: 390, x1: 650, y1: 410 } },
      { text: 'LMV MCWG', confidence: 94, bbox: { x0: 160, y0: 440, x1: 280, y1: 460 } }
    ]
  };

  const rawText = structuredOcr.lines.map(l => l.text).join('\n');
  const res = extractDocumentFields('driving_license', rawText, structuredOcr.lines, structuredOcr);

  // 1. Name must be ANUJ SHARMA and NOT "Son Daughter Wife of RAM SHARMA J"
  const name = res.fullName || res.name;
  assert.strictEqual(name, 'ANUJ SHARMA', `Expected name ANUJ SHARMA, got "${name}"`);

  // 2. DL Number
  assert.strictEqual(res.dlNumber, 'UP24 20230002902', `Expected DL UP24 20230002902, got "${res.dlNumber}"`);

  // 3. Date of Birth
  assert.strictEqual(res.dob, '05/07/1997', `Expected DOB 05/07/1997, got "${res.dob}"`);

  // 4. Issue Date vs Expiry Date must NOT be swapped
  assert.strictEqual(res.issueDate, '06/04/2023', `Expected Issue Date 06/04/2023, got "${res.issueDate}"`);
  assert.strictEqual(res.validTill, '04/07/2039', `Expected Valid Till 04/07/2039, got "${res.validTill}"`);

  // 5. Blood Group
  assert.strictEqual(res.bloodGroup, 'O+', `Expected Blood Group O+, got "${res.bloodGroup}"`);

  // 6. Vehicle Class
  assert.strictEqual(res.vehicleClass, 'LMV, MCWG', `Expected Vehicle Class LMV, MCWG, got "${res.vehicleClass}"`);
});

// ---------------------------------------------------------
// TEST 2: User's PAN Card Sample (from Screenshot)
// ---------------------------------------------------------
runTest('PAN Card: HPHPP9358M (Govt Header rejection)', () => {
  const structuredOcr = {
    lines: [
      { text: 'INCOMETAXDEPARTMENT GOVT. OFINDIA', confidence: 94, bbox: { x0: 200, y0: 80, x1: 650, y1: 110 } },
      { text: 'Permanent Account Number Card', confidence: 92, bbox: { x0: 220, y0: 115, x1: 580, y1: 135 } },
      { text: 'HPHPP9358M', confidence: 97, bbox: { x0: 230, y0: 160, x1: 430, y1: 185 } },
      { text: 'Name', confidence: 85, bbox: { x0: 150, y0: 220, x1: 220, y1: 240 } },
      { text: 'RAMESH KUMAR VERMA', confidence: 93, bbox: { x0: 150, y0: 245, x1: 450, y1: 265 } },
      { text: "Father's Name", confidence: 85, bbox: { x0: 150, y0: 280, x1: 280, y1: 300 } },
      { text: 'SURESH VERMA', confidence: 91, bbox: { x0: 150, y0: 305, x1: 350, y1: 325 } },
      { text: 'Date of Birth', confidence: 88, bbox: { x0: 150, y0: 340, x1: 260, y1: 360 } },
      { text: '02/09/2006', confidence: 95, bbox: { x0: 150, y0: 365, x1: 280, y1: 385 } }
    ]
  };

  const rawText = structuredOcr.lines.map(l => l.text).join('\n');
  const res = extractDocumentFields('pan', rawText, structuredOcr.lines, structuredOcr);

  // 1. PAN Number
  assert.strictEqual(res.panNumber, 'HPHPP9358M', `Expected PAN HPHPP9358M, got "${res.panNumber}"`);

  // 2. Name must NOT be "INCOMETAXDEPARTMENT GOVT. OFINDIA"
  const name = res.fullName || res.name;
  assert.strictEqual(name, 'RAMESH KUMAR VERMA', `Expected Name RAMESH KUMAR VERMA, got "${name}"`);

  // 3. Father Name
  assert.strictEqual(res.fatherName, 'SURESH VERMA', `Expected Father SURESH VERMA, got "${res.fatherName}"`);

  // 4. DOB
  assert.strictEqual(res.dob, '02/09/2006', `Expected DOB 02/09/2006, got "${res.dob}"`);
});

// ---------------------------------------------------------
// TEST 2B: Real-World PAN Card with Bilingual Labels & QR Column Artifacts
// ---------------------------------------------------------
runTest('PAN Card: Real-World Bilingual Card with QR Artifacts (Parasa Balaji Sri Ram)', () => {
  const structuredOcr = {
    lines: [
      { text: 'fl INCOME TAX DEPARTMENT GOVT. OFINDIA |&', confidence: 90, bbox: { x0: 100, y0: 80, x1: 700, y1: 120 } },
      { text: 'Permanent Account Number Card', confidence: 92, bbox: { x0: 200, y0: 130, x1: 600, y1: 160 } },
      { text: 'HPHPP9358M', confidence: 97, bbox: { x0: 250, y0: 180, x1: 500, y1: 210 } },
      { text: 'a | Name Ws 2 ni', confidence: 41, bbox: { x0: 121, y0: 643, x1: 1525, y1: 731 } },
      { text: 'PARASA BALAJI SRI RAM Kite den', confidence: 58, bbox: { x0: 126, y0: 697, x1: 1662, y1: 799 } },
      { text: 'he Ea :', confidence: 38, bbox: { x0: 1142, y0: 743, x1: 1676, y1: 784 } },
      { text: "fora @1 rw / Father's Name SRNARRISN RAE =", confidence: 27, bbox: { x0: 124, y0: 748, x1: 1520, y1: 834 } },
      { text: 'KUMAR RAJU PARASA DE', confidence: 76, bbox: { x0: 126, y0: 845, x1: 1666, y1: 904 } },
      { text: 'Date of Birth Pel A B- :', confidence: 53, bbox: { x0: 128, y0: 912, x1: 1645, y1: 1017 } },
      { text: '02/09/2006 geen Signature fs', confidence: 63, bbox: { x0: 126, y0: 1012, x1: 1681, y1: 1065 } }
    ]
  };

  const rawText = structuredOcr.lines.map(l => l.text).join('\n');
  const res = extractDocumentFields('pan', rawText, structuredOcr.lines, structuredOcr);

  // 1. PAN Number
  assert.strictEqual(res.panNumber, 'HPHPP9358M', `Expected PAN HPHPP9358M, got "${res.panNumber}"`);

  // 2. Cardholder Name must be cleanly extracted without QR artifacts
  const name = res.fullName || res.name;
  assert.strictEqual(name, 'PARASA BALAJI SRI RAM', `Expected Name PARASA BALAJI SRI RAM, got "${name}"`);

  // 3. Father Name must be cleanly extracted without QR artifacts
  assert.strictEqual(res.fatherName, 'KUMAR RAJU PARASA', `Expected Father KUMAR RAJU PARASA, got "${res.fatherName}"`);

  // 4. DOB
  assert.strictEqual(res.dob, '02/09/2006', `Expected DOB 02/09/2006, got "${res.dob}"`);
});

// ---------------------------------------------------------
// TEST 3: PAN Card with Missing Name (Leaves field blank)
// ---------------------------------------------------------
runTest('PAN Card: Missing Name Leaves Field Blank (Strict Non-Fabrication)', () => {
  const structuredOcr = {
    lines: [
      { text: 'INCOMETAXDEPARTMENT GOVT. OFINDIA', confidence: 94, bbox: { x0: 200, y0: 80, x1: 650, y1: 110 } },
      { text: 'HPHPP9358M', confidence: 97, bbox: { x0: 230, y0: 160, x1: 430, y1: 185 } },
      { text: '02/09/2006', confidence: 95, bbox: { x0: 150, y0: 365, x1: 280, y1: 385 } }
    ]
  };

  const rawText = structuredOcr.lines.map(l => l.text).join('\n');
  const res = extractDocumentFields('pan', rawText, structuredOcr.lines, structuredOcr);

  assert.strictEqual(res.panNumber, 'HPHPP9358M');
  const name = res.fullName || res.name || '';
  assert.strictEqual(name, '', `Expected empty string for missing name, got "${name}"`);
  assert.strictEqual(res.fatherName, '', `Expected empty string for missing father name, got "${res.fatherName}"`);
  assert.strictEqual(res.dob, '02/09/2006');
});

// ---------------------------------------------------------
// TEST 4: Aadhaar Card Extraction
// ---------------------------------------------------------
runTest('Aadhaar Card: Spatial DOB, Gender, and 12-digit Number', () => {
  const structuredOcr = {
    lines: [
      { text: 'GOVERNMENT OF INDIA', confidence: 95, bbox: { x0: 150, y0: 40, x1: 450, y1: 65 } },
      { text: 'AARAV PATEL', confidence: 92, bbox: { x0: 160, y0: 120, x1: 320, y1: 140 } },
      { text: 'DOB: 14/08/1992', confidence: 94, bbox: { x0: 160, y0: 150, x1: 350, y1: 170 } },
      { text: 'MALE', confidence: 90, bbox: { x0: 160, y0: 180, x1: 230, y1: 200 } },
      { text: '3849 5019 2831', confidence: 96, bbox: { x0: 180, y0: 260, x1: 420, y1: 290 } }
    ]
  };

  const rawText = structuredOcr.lines.map(l => l.text).join('\n');
  const res = extractDocumentFields('aadhaar', rawText, structuredOcr.lines, structuredOcr);

  assert.strictEqual(res.aadhaarNumber, '3849 5019 2831', `Expected Aadhaar 3849 5019 2831, got "${res.aadhaarNumber}"`);
  const name = res.fullName || res.name;
  assert.strictEqual(name, 'AARAV PATEL', `Expected name AARAV PATEL, got "${name}"`);
  assert.strictEqual(res.dob, '14/08/1992', `Expected DOB 14/08/1992, got "${res.dob}"`);
  assert.strictEqual(res.gender, 'Male', `Expected Gender Male, got "${res.gender}"`);
});

// ---------------------------------------------------------
// TEST 5: Aadhaar Card Relation & Care-Of Line Rejection
// ---------------------------------------------------------
runTest('Aadhaar Card: Care-of line rejection from Name', () => {
  const structuredOcr = {
    lines: [
      { text: 'Unique Identification Authority of India', confidence: 93, bbox: { x0: 100, y0: 30, x1: 500, y1: 55 } },
      { text: 'To', confidence: 80, bbox: { x0: 80, y0: 80, x1: 110, y1: 95 } },
      { text: 'MEERA JOSHI', confidence: 94, bbox: { x0: 80, y0: 105, x1: 250, y1: 125 } },
      { text: 'C/O: NARESH JOSHI', confidence: 91, bbox: { x0: 80, y0: 130, x1: 280, y1: 150 } },
      { text: 'Flat 402 Shiv Heights Pune Maharashtra 411038', confidence: 88, bbox: { x0: 80, y0: 155, x1: 500, y1: 175 } },
      { text: 'DOB: 23/11/1988', confidence: 95, bbox: { x0: 80, y0: 200, x1: 240, y1: 220 } },
      { text: 'Female', confidence: 92, bbox: { x0: 80, y0: 225, x1: 150, y1: 245 } },
      { text: '9182 3746 5102', confidence: 97, bbox: { x0: 120, y0: 280, x1: 380, y1: 305 } }
    ]
  };

  const rawText = structuredOcr.lines.map(l => l.text).join('\n');
  const res = extractDocumentFields('aadhaar', rawText, structuredOcr.lines, structuredOcr);

  const name = res.fullName || res.name;
  assert.strictEqual(name, 'MEERA JOSHI', `Expected name MEERA JOSHI, got "${name}"`);
  assert.notStrictEqual(name, 'C/O: NARESH JOSHI', 'C/O must never leak into Name');
  assert.strictEqual(res.gender, 'Female');
  assert.strictEqual(res.aadhaarNumber, '9182 3746 5102');
  assert.strictEqual(res.dob, '23/11/1988');
});

// ---------------------------------------------------------
// TEST 6: Passport Extraction with MRZ Decoding
// ---------------------------------------------------------
runTest('Passport: MRZ Decoding & Visual Verification', () => {
  const structuredOcr = {
    lines: [
      { text: 'PASSPORT', confidence: 98, bbox: { x0: 200, y0: 50, x1: 400, y1: 75 } },
      { text: 'REPUBLIC OF INDIA', confidence: 96, bbox: { x0: 180, y0: 80, x1: 420, y1: 100 } },
      { text: 'Passport No.', confidence: 85, bbox: { x0: 450, y0: 130, x1: 560, y1: 145 } },
      { text: 'Z3928174', confidence: 94, bbox: { x0: 450, y0: 150, x1: 560, y1: 170 } },
      { text: 'P<INDKUMAR<<PRIYA<<<<<<<<<<<<<<<<<<<<<<<<<<<', confidence: 95, bbox: { x0: 50, y0: 400, x1: 700, y1: 420 } },
      { text: 'Z3928174<8IND9504128F3009254<<<<<<<<<<<<<<<2', confidence: 95, bbox: { x0: 50, y0: 430, x1: 700, y1: 450 } }
    ]
  };

  const rawText = structuredOcr.lines.map(l => l.text).join('\n');
  const res = extractDocumentFields('passport', rawText, structuredOcr.lines, structuredOcr);

  assert.strictEqual(res.passportNumber, 'Z3928174', `Expected Passport Z3928174, got "${res.passportNumber}"`);
  assert.strictEqual(res.surname, 'KUMAR', `Expected Surname KUMAR, got "${res.surname}"`);
  assert.strictEqual(res.givenName, 'PRIYA', `Expected Given Name PRIYA, got "${res.givenName}"`);
  assert.strictEqual(res.dob, '12/04/1995', `Expected DOB 12/04/1995, got "${res.dob}"`);
  assert.strictEqual(res.gender, 'Female', `Expected Gender Female, got "${res.gender}"`);
  assert.strictEqual(res.expiryDate, '25/09/2030', `Expected Expiry 25/09/2030, got "${res.expiryDate}"`);
});

// ---------------------------------------------------------
// TEST 7: Passport Extraction with Noisy Real-World MRZ & Checksum
// ---------------------------------------------------------
runTest('Passport: Noisy MRZ OCR with pipe prefixes, KK delimiter, and checksum resolution', () => {
  const structuredOcr = {
    lines: [
      { text: 'REPUBLIC OF INDIA', confidence: 96, bbox: { x0: 180, y0: 80, x1: 420, y1: 100 } },
      { text: 'R2072173', confidence: 94, bbox: { x0: 450, y0: 150, x1: 560, y1: 170 } },
      { text: 'PEDDINTI', confidence: 92, bbox: { x0: 150, y0: 200, x1: 300, y1: 220 } },
      { text: 'SRIDIVYA', confidence: 92, bbox: { x0: 150, y0: 240, x1: 300, y1: 260 } },
      { text: 'Place of Birth', confidence: 85, bbox: { x0: 100, y0: 280, x1: 220, y1: 300 } },
      { text: 'en cand RAVULAPALEM, ANDHRA PRABESH =', confidence: 75, bbox: { x0: 100, y0: 310, x1: 450, y1: 330 } },
      { text: '[= 11170972017 10/09/2027', confidence: 80, bbox: { x0: 100, y0: 360, x1: 400, y1: 380 } },
      { text: '| PSINDPEDDINTIKKSRIDIVYA<<LCLLLLLLLLLLLLLLLLL', confidence: 85, bbox: { x0: 50, y0: 400, x1: 700, y1: 420 } },
      { text: '| r2072 173<9INDI312144F2709101<<<<LLLLLLLLLL<h', confidence: 85, bbox: { x0: 50, y0: 430, x1: 700, y1: 450 } }
    ]
  };

  const rawText = structuredOcr.lines.map(l => l.text).join('\n');
  const res = extractDocumentFields('passport', rawText, structuredOcr.lines, structuredOcr);

  assert.strictEqual(res.passportNumber, 'R2072173');
  assert.strictEqual(res.surname, 'PEDDINTI');
  assert.strictEqual(res.givenName, 'SRIDIVYA');
  assert.strictEqual(res.dob, '14/12/1993');
  assert.strictEqual(res.gender, 'Female');
  assert.strictEqual(res.placeOfBirth, 'RAVULAPALEM, ANDHRA PRADESH');
  assert.strictEqual(res.issueDate, '11/09/2017');
  assert.strictEqual(res.expiryDate, '10/09/2027');
});

// ---------------------------------------------------------
// TEST 8: Digital e-Aadhaar PDF Stream Extraction
// ---------------------------------------------------------
runTest('e-Aadhaar PDF: Native vector text stream extracts Name, DOB, and Aadhaar Number', () => {
  const pdfLines = [
    'Unique Identification Authority of India',
    'Government of India',
    'To',
    'Shri Aarav Patel',
    'S/O: Ramesh Patel',
    '42 Green Park New Delhi 110016',
    'भारत सरकार',
    'Government of India',
    'Aarav Patel',
    'जन्म तिथि / DOB: 12/04/1992',
    'पुरुष / Male',
    '3675 9834 5012'
  ];

  const structured = {
    lines: pdfLines.map((l, i) => ({
      text: l,
      confidence: 99,
      lineNum: i + 1,
      bbox: { x0: 50, y0: 50 + i * 25, x1: 500, y1: 75 + i * 25 }
    }))
  };

  const res = extractDocumentFields('aadhaar', pdfLines.join('\n'), pdfLines, structured);

  const name = res.fullName || res.name;
  assert.strictEqual(name, 'Aarav Patel', `Expected Aarav Patel, got "${name}"`);
  assert.strictEqual(res.aadhaarNumber, '3675 9834 5012');
  assert.strictEqual(res.dob, '12/04/1992');
  assert.strictEqual(res.gender, 'Male');
});

// ---------------------------------------------------------
// TEST 9: Real-World e-Aadhaar PDF Download with Multi-lingual Script & Disclaimers
// ---------------------------------------------------------
runTest('Real-World e-Aadhaar PDF: Devanagari script skipping, relation preceding name, and disclaimer filtering', () => {
  const eAadhaarPdfLines = [
    'Unique Identification Authority of India',
    'Enrollment No.: 2045/10294/05938',
    'To / प्रति',
    'राहुल शर्मा',
    'Rahul Sharma',
    'S/O: Suresh Sharma',
    'House 123 Sector 4 Rohini New Delhi 110085',
    'Mobile: 9876543210',
    'Documents to support identity and address should be original and valid.',
    'Guidelines for residents regarding Aadhaar updates are on uidai.gov.in',
    'भारत सरकार',
    'GOVERNMENT OF INDIA',
    'राहुल शर्मा',
    'Rahul Sharma',
    'जन्म तिथि / DOB: 02/09/2006',
    'पुरुष / Male',
    '2100 3598 6207',
    'VID: 9123 2268 6489 4463',
    'मेरा आधार मेरी पहचान'
  ];

  const structured = {
    lines: eAadhaarPdfLines.map((l, i) => ({
      text: l,
      confidence: 99,
      lineNum: i + 1,
      bbox: { x0: 50, y0: 50 + i * 25, x1: 500, y1: 75 + i * 25 }
    }))
  };

  const res = extractDocumentFields('aadhaar', eAadhaarPdfLines.join('\n'), eAadhaarPdfLines, structured);

  // 1. Name must be extracted cleanly from digital PDF stream
  const name = res.fullName || res.name;
  assert.strictEqual(name, 'Rahul Sharma', `Expected name Rahul Sharma, got "${name}"`);

  // 2. Aadhaar Number & VID
  assert.strictEqual(res.aadhaarNumber, '2100 3598 6207', `Expected Aadhaar 2100 3598 6207, got "${res.aadhaarNumber}"`);
  assert.strictEqual(res.vid, '9123 2268 6489 4463', `Expected VID 9123 2268 6489 4463, got "${res.vid}"`);

  // 3. DOB & Gender
  assert.strictEqual(res.dob, '02/09/2006', `Expected DOB 02/09/2006, got "${res.dob}"`);
  assert.strictEqual(res.gender, 'Male', `Expected Gender Male, got "${res.gender}"`);

  // 4. Address must NOT contain disclaimer or guidelines text
  assert.ok(res.addressOrGuardian, 'Address should be extracted');
  assert.ok(!res.addressOrGuardian.includes('support identity'), 'Address must never contain disclaimer instructions');
  assert.ok(!res.addressOrGuardian.includes('Guidelines'), 'Address must never contain guidelines');
  assert.ok(res.addressOrGuardian.includes('Suresh Sharma') || res.addressOrGuardian.includes('Rohini'), 'Address should contain relation or locality');
});

// ---------------------------------------------------------
// TEST 7: Context-Aware OCR Error Correction
// ---------------------------------------------------------
runTest('Context Corrector: PAN, Aadhaar, Passport, and DL character substitutions', () => {
  // PAN: 5 letters, 4 digits, 1 letter. 'O' in digit spot -> '0', '0' in letter spot -> 'O'
  assert.strictEqual(correctPanCandidate('ABCDEO234F').corrected, 'ABCDE0234F', 'Digit O should become 0');
  assert.strictEqual(correctPanCandidate('0BCDE1234F').corrected, 'OBCDE1234F', 'Leading 0 should become O');

  // Aadhaar: 12 digits. 'B' -> 8
  assert.strictEqual(correctAadhaarCandidate('3849 5019 283B').corrected, '3849 5019 2838', 'B in Aadhaar should become 8');

  // DL: 2 alpha state code + 13-15 chars
  const dlRes = correctDrivingLicenseCandidate('UP24 2O23OOO29O2');
  assert.strictEqual(dlRes.corrected, 'UP24 20230002902', 'O in DL number sequence should become 0');

  // Passport: 1 letter + 7 digits
  const passRes = correctPassportCandidate('Z481920O');
  assert.strictEqual(passRes.corrected, 'Z4819200', 'O in Passport trailing position should become 0');

  // Date: DD/MM/YYYY
  const dateRes = correctDateCandidate('O5-O7-1997');
  assert.strictEqual(dateRes.corrected, '05/07/1997', 'O in date tokens should become 0');
});

// ---------------------------------------------------------
// TEST 8: Metadata Reliability Object
// ---------------------------------------------------------
runTest('Field Reliability: Status and confidence metadata attached', () => {
  const structuredOcr = {
    lines: [
      { text: 'UP24 20230002902', confidence: 96, bbox: { x0: 250, y0: 150, x1: 500, y1: 175 } },
      { text: 'Name : ANUJ SHARMA', confidence: 95, bbox: { x0: 160, y0: 300, x1: 450, y1: 320 } }
    ]
  };

  const rawText = structuredOcr.lines.map(l => l.text).join('\n');
  const res = extractDocumentFields('driving_license', rawText, structuredOcr.lines, structuredOcr);

  assert.ok(res._meta, '_meta property must be attached');
  assert.ok(res._meta.dlNumber, 'dlNumber metadata must exist');
  assert.strictEqual(res._meta.dlNumber.status, 'accepted');
  assert.ok(res._meta.dlNumber.confidence >= 0.8, 'DL number confidence must be high');
});

// ---------------------------------------------------------
// TEST 11: Fake PAN Card Rejection (Missing Issuer, Entity Mismatch, Missing DOB)
// ---------------------------------------------------------
runTest('Fake PAN Card Rejection: Synthetic card without ITD issuer and Firm entity mismatch', () => {
  const fakePanText = "PAN CARD\nPermanent Account Number Card\nDPQFS9876K\nName : Balaji Sri Ram\nFather's Name : Sri Ram";
  const fields = {
    panNumber: 'DPQFS9876K',
    fullName: 'Balaji Sri Ram',
    fatherName: 'Sri Ram',
    dob: ''
  };

  const auth = validateDocumentAuthenticity('pan', fields, fakePanText, 0.8);
  assert.strictEqual(auth.isAuthentic, false, 'Fake PAN must not be marked authentic');
  assert.strictEqual(auth.isCriticalFailure, true, 'Fake PAN must trigger critical failure');
  assert.ok(auth.issues.some(i => i.includes('issuing authority')), 'Must flag missing issuing authority');
  assert.ok(auth.issues.some(i => i.includes('Entity Status Mismatch')), 'Must flag entity status mismatch');
});

// ---------------------------------------------------------
// TEST 12: Fake Driving Licence Rejection (Missing State Authority, Missing DOB & Validity)
// ---------------------------------------------------------
runTest('Fake Driving Licence Rejection: Synthetic card without State Transport authority and missing validity', () => {
  const fakeDlText = "DRIVING LICENSE\nDL-1420110012345\nName : Balaji Sri Ram\nFather's Name : Sri Ram";
  const fields = {
    dlNumber: 'DL14 20110012345',
    fullName: 'Balaji Sri Ram',
    dob: '',
    issueDate: '',
    validTill: ''
  };

  const auth = validateDocumentAuthenticity('driving_license', fields, fakeDlText, 0.8);
  assert.strictEqual(auth.isAuthentic, false, 'Fake DL must not be marked authentic');
  assert.strictEqual(auth.isCriticalFailure, true, 'Fake DL must trigger critical failure');
  assert.ok(auth.issues.some(i => i.includes('issuing authority')), 'Must flag missing state transport authority');
  assert.ok(auth.issues.some(i => i.includes('Missing mandatory statutory driving entitlement fields')), 'Must flag missing entitlement fields');
});

// ---------------------------------------------------------
// TEST 13: PAN Card Zoned Disambiguation (Aakash Dhurve)
// ---------------------------------------------------------
runTest('PAN Card: Zoned Cardholder vs Father Name Disambiguation (Aakash Dhurve)', () => {
  const structuredOcr = {
    lines: [
      { text: 'INCOME TAX DEPARTMENT GOVT. OF INDIA', confidence: 95, bbox: { x0: 50, y0: 30, x1: 500, y1: 50 } },
      { text: 'Permanent Account Number Card', confidence: 95, bbox: { x0: 200, y0: 70, x1: 450, y1: 90 } },
      { text: 'CVMPD8571J', confidence: 95, bbox: { x0: 220, y0: 100, x1: 420, y1: 120 } },
      { text: 'Ta! Name as os RTA', confidence: 75, bbox: { x0: 35, y0: 150, x1: 150, y1: 170 } },
      { text: 'AAKASH DHURVE ERE =', confidence: 90, bbox: { x0: 35, y0: 175, x1: 250, y1: 195 } },
      { text: "Tua 1 ATH Father's Name ; — i |", confidence: 80, bbox: { x0: 35, y0: 210, x1: 220, y1: 230 } },
      { text: 'PRAKASH DHURVE', confidence: 95, bbox: { x0: 35, y0: 235, x1: 240, y1: 255 } },
      { text: '2 07102021', confidence: 75, bbox: { x0: 600, y0: 280, x1: 700, y1: 300 } },
      { text: '13/09/1992 FETA Signature', confidence: 85, bbox: { x0: 35, y0: 300, x1: 250, y1: 320 } }
    ]
  };

  const rawText = structuredOcr.lines.map(l => l.text).join('\n');
  const res = extractDocumentFields('pan', rawText, structuredOcr.lines, structuredOcr);

  assert.strictEqual(res.panNumber, 'CVMPD8571J');
  assert.strictEqual(res.fullName, 'AAKASH DHURVE', `Expected fullName AAKASH DHURVE, got "${res.fullName}"`);
  assert.strictEqual(res.fatherName, 'PRAKASH DHURVE', `Expected fatherName PRAKASH DHURVE, got "${res.fatherName}"`);
  assert.strictEqual(res.dob, '13/09/1992', `Expected dob 13/09/1992, got "${res.dob}"`);
});

// ---------------------------------------------------------
// TEST 14: PAN Card Single-Word Name (Samad / Mohd Sajid)
// ---------------------------------------------------------
runTest('PAN Card: Single-Word Name and Issue Date Filtering (Samad / Mohd Sajid)', () => {
  const structuredOcr = {
    lines: [
      { text: 'INCOME TAX DEPARTMENT GOVT. OF INDIA', confidence: 95, bbox: { x0: 50, y0: 30, x1: 500, y1: 50 } },
      { text: 'Permanent Account Number Card', confidence: 95, bbox: { x0: 200, y0: 70, x1: 450, y1: 90 } },
      { text: 'QFVPS0764H', confidence: 95, bbox: { x0: 220, y0: 100, x1: 420, y1: 120 } },
      { text: 'A / Name', confidence: 85, bbox: { x0: 35, y0: 150, x1: 120, y1: 170 } },
      { text: 'SAMAD', confidence: 92, bbox: { x0: 35, y0: 175, x1: 120, y1: 195 } },
      { text: "Father's Name", confidence: 90, bbox: { x0: 35, y0: 210, x1: 180, y1: 230 } },
      { text: 'MOHD SAJID', confidence: 94, bbox: { x0: 35, y0: 235, x1: 200, y1: 255 } },
      { text: '15102022', confidence: 80, bbox: { x0: 600, y0: 280, x1: 700, y1: 300 } },
      { text: 'Date of Birth SAMAD', confidence: 85, bbox: { x0: 35, y0: 300, x1: 200, y1: 320 } },
      { text: '03/02/2004 Signature', confidence: 92, bbox: { x0: 35, y0: 325, x1: 200, y1: 345 } }
    ]
  };

  const rawText = structuredOcr.lines.map(l => l.text).join('\n');
  const res = extractDocumentFields('pan', rawText, structuredOcr.lines, structuredOcr);

  assert.strictEqual(res.panNumber, 'QFVPS0764H');
  assert.strictEqual(res.fullName, 'SAMAD', `Expected fullName SAMAD, got "${res.fullName}"`);
  assert.strictEqual(res.fatherName, 'MOHD SAJID', `Expected fatherName MOHD SAJID, got "${res.fatherName}"`);
  assert.strictEqual(res.dob, '03/02/2004', `Expected dob 03/02/2004, got "${res.dob}"`);
});

// ---------------------------------------------------------
// TEST 15: Fake PAN Rejection: Given Name Initial used instead of Surname (Rohit Kumar BTXPR7396Q)
// ---------------------------------------------------------
runTest('Fake PAN Card Rejection: Surname initial mismatch and English-only layout (Rohit Kumar)', () => {
  const fields = {
    panNumber: 'BTXPR7396Q',
    fullName: 'ROHIT KUMAR',
    fatherName: 'SURESH KUMAR',
    dob: '21/08/2003'
  };
  const rawText = "INCOME TAX DEPARTMENT GOVERNMENT OF INDIA\nPermanent Account Number\nBTXPR7396Q\nName\nROHIT KUMAR\nFather's Name\nSURESH KUMAR\nDate of Birth\n21/08/2003\nSignature\nRohit Kumar";

  const auth = validateDocumentAuthenticity('pan', fields, rawText, 0.95);
  assert.strictEqual(auth.isAuthentic, false, 'Card must be rejected as inauthentic');
  assert.strictEqual(auth.isCriticalFailure, true, 'Must trigger critical failure');
  assert.ok(auth.issues.some(i => i.includes("does not match cardholder surname initial")), 'Must catch surname initial mismatch (R vs K)');
  assert.ok(auth.issues.some(i => i.includes("missing official Devanagari statutory field headers")), 'Must catch English-only template layout anomaly');
});

// ---------------------------------------------------------
// TEST 16: Fake Driving Licence Rejection: Impossible Date, Short Serial, PIN Mismatch, Typo
// ---------------------------------------------------------
runTest('Fake Driving Licence Rejection: Impossible Date 31-02-2003, Short Serial, and Postal Mismatch (Balu Parasa)', () => {
  const fields = {
    dlNumber: 'UP24 2024004578',
    fullName: 'BALU PARASA',
    dob: '31/02/2003',
    issueDate: '15/08/2024',
    validTill: '14/08/2034'
  };
  const rawText = "INDIAN UNION DRIVING LICENCE\nISSUED BY GOVERNMENT OF UTTAR PRADESH\nUP24 2024004578\nIssue Date 15-08-2024 Validity (NT) 14-08-2034 Validity (TR) 14-08-2029\nName : BALU PARASA\nDate Of Birth : 31-02-2003 Blood Group: B+ Organ Donar : Yes\nSon/Daughter/Wife of : SRINU PARASA\nAddress : H.No: 12-34, Kothapeta, Guntur, Uttar Pradesh 522001";

  const auth = validateDocumentAuthenticity('driving_license', fields, rawText, 0.95);
  assert.strictEqual(auth.isAuthentic, false, 'Card must be rejected as inauthentic');
  assert.strictEqual(auth.isCriticalFailure, true, 'Must trigger critical failure');
  assert.ok(auth.issues.some(i => i.includes("Impossible calendar date detected")), 'Must detect impossible 31-02-2003 date');
  assert.ok(auth.issues.some(i => i.includes("only 6 digits in the serial number")), 'Must detect non-standard 6-digit serial');
  assert.ok(auth.issues.some(i => i.includes("Geographic Postal Conflict")), 'Must detect UP vs 522001 Guntur postal mismatch');
  assert.ok(auth.issues.some(i => i.includes("Organ Donar")), 'Must detect Organ Donar typo');
});

// ---------------------------------------------------------
// TEST 17: Fake Passport Rejection: Impossible Date, Dummy Number, MRZ Checksum Failure
// ---------------------------------------------------------
runTest('Fake Passport Rejection: Impossible Date 31/02/2003, Dummy S1234567, and MRZ Checksum Failure (Balu Parasa)', () => {
  const fields = {
    passportNumber: 'S1234567',
    givenName: 'BALU',
    surname: 'PARASA',
    dob: '31/02/2003',
    issueDate: '15/08/2024',
    expiryDate: '14/08/2034'
  };
  const rawText = "REPUBLIC OF INDIA\nPASSPORT P IND S1234567\nPARASA\nBALU\nINDIAN M\n31/02/2003\nVISAKHAPATNAM, ANDHRA PRADESH\n15/08/2024 14/08/2034\nP<INDPARASA<<BALU<<<<<<<<<<<<<<<<<<<<<<<<<<<\nS1234567<2IND0302317M3408145<<<<<<<<<<<<0";

  const auth = validateDocumentAuthenticity('passport', fields, rawText, 0.95);
  assert.strictEqual(auth.isAuthentic, false, 'Card must be rejected as inauthentic');
  assert.strictEqual(auth.isCriticalFailure, true, 'Must trigger critical failure');
  assert.ok(auth.issues.some(i => i.includes("Impossible calendar date detected")), 'Must detect impossible 31/02/2003 date');
  assert.ok(auth.issues.some(i => i.includes("Sequential placeholder passport number")), 'Must detect dummy S1234567 number');
  assert.ok(auth.issues.some(i => i.includes("Date of Birth checksum failure in MRZ")), 'Must detect DOB MRZ checksum failure');
  assert.ok(auth.issues.some(i => i.includes("Expiry date checksum failure in MRZ")), 'Must detect Expiry MRZ checksum failure');
});

// ---------------------------------------------------------
// TEST 18: Camera Scanned Aadhaar Acceptance: Top Header Cropped by Viewfinder
// Verhoeff checksum on 2100 3598 6207, 16-digit VID, and Telugu slogan establish genuine authenticity.
// ---------------------------------------------------------
runTest('Camera Scanned Aadhaar Acceptance: Top Header Cropped by Viewfinder (Parasa Balaji Sri Ram)', () => {
  const rawText = "Parasa Balaji Sri Ram\nDOB: 02/09/2006\nMALE\n2100 3598 6207\nVID: 9123 2268 6489 4463\nనా ఆధార్, నా గుర్తింపు";
  const fields = {
    aadhaarNumber: '2100 3598 6207',
    fullName: 'Parasa Balaji Sri Ram',
    dob: '02/09/2006',
    gender: 'MALE',
    vid: '9123 2268 6489 4463'
  };

  const auth = validateDocumentAuthenticity('aadhaar', fields, rawText, 0.905);
  assert.strictEqual(auth.isAuthentic, true, 'Camera-scanned genuine Aadhaar must be accepted as authentic');
  assert.strictEqual(auth.isCriticalFailure, false, 'Must NOT trigger critical failure when Verhoeff checksum and VID pass');
});

// ---------------------------------------------------------
// TEST 19: Official e-PAN Document Extraction & Authenticity (HPHPP9358M Parasa Balaji Sri Ram)
// ---------------------------------------------------------
runTest('Official e-PAN Document Extraction & Authenticity (Parasa Balaji Sri Ram)', () => {
  const rawText = "INCOME TAX DEPARTMENT GOVT. OF INDIA\n$= TUTE TIE HEH TE\ne - Permanent Account Number (e-PAN) Card\nHPHPP9358M\n7 | Name PARASA BALAJI SRI RAM\nfam = 7m | Father's name KUMAR RAJU PARASA\n= 1 wiv Date of Birth 02/09/2006\nfe 1 Gonder Male\nPermanent Account Number (PAN) facilitates Income Tax Department\nQuoting of PAN is now mandatory under Income Tax Act, 1961 Section 139A Rule 114\nEnhanced QR Code Reader for PAN Card";

  const fields = extractPanFields(rawText);
  assert.strictEqual(fields.panNumber, 'HPHPP9358M', `Expected PAN HPHPP9358M, got "${fields.panNumber}"`);
  assert.strictEqual(fields.fullName, 'PARASA BALAJI SRI RAM', `Expected fullName PARASA BALAJI SRI RAM, got "${fields.fullName}"`);
  assert.strictEqual(fields.fatherName, 'KUMAR RAJU PARASA', `Expected fatherName KUMAR RAJU PARASA, got "${fields.fatherName}"`);
  assert.strictEqual(fields.dob, '02/09/2006', `Expected dob 02/09/2006, got "${fields.dob}"`);

  const auth = validateDocumentAuthenticity('pan', fields, rawText, 0.95);
  assert.strictEqual(auth.isAuthentic, true, 'Official e-PAN must be accepted as authentic');
  assert.strictEqual(auth.isCriticalFailure, false, 'Must NOT trigger critical failure on official e-PAN');
});

// ---------------------------------------------------------
// TEST 20: Fake PAN Card Entity & Surname Mismatch Detection (ABCTP4821F Ravi Kumar Singh)
// ---------------------------------------------------------
runTest('Fake PAN Card Entity & Surname Mismatch Detection (ABCTP4821F Ravi Kumar Singh)', () => {
  const rawText = "आयकर विभाग भारत सरकार\nINCOME TAX DEPARTMENT GOVT. OF INDIA\nई-स्थायी लेखा संख्या कार्ड\ne - Permanent Account Number (e-PAN) Card\nABCTP4821F\nनाम / Name RAVI KUMAR SINGH\nपिता का नाम / Father's name MAHESH PRATAP SINGH\nजन्म की तारीख / Date of Birth 15/08/1999\nलिंग / Gender Male";
  const fields = extractPanFields(rawText);

  assert.strictEqual(fields.panNumber, 'ABCTP4821F', 'Extracted PAN must match ABCTP4821F');
  assert.strictEqual(fields.fullName, 'RAVI KUMAR SINGH', 'Extracted name must match RAVI KUMAR SINGH');

  const auth = validateDocumentAuthenticity('pan', fields, rawText, 0.90);
  assert.strictEqual(auth.isAuthentic, false, 'Fabricated PAN must be flagged as inauthentic');
  assert.strictEqual(auth.isCriticalFailure, true, 'Must trigger critical failure');
  assert.ok(auth.issues.some(i => i.includes("PAN 4th character 'T'")), 'Must detect Trust entity mismatch');
});

// ---------------------------------------------------------
// TEST 21: Cross-Category Mismatch with Fraudulent Document (Selected: DL, Uploaded: Fake PAN)
// ---------------------------------------------------------
runTest('Cross-Category Mismatch with Fraudulent Document (Selected: DL, Uploaded: Fake PAN)', () => {
  const rawText = "आयकर विभाग भारत सरकार\nINCOME TAX DEPARTMENT GOVT. OF INDIA\nई-स्थायी लेखा संख्या कार्ड\ne - Permanent Account Number (e-PAN) Card\nABCTP4821F\nनाम / Name RAVI KUMAR SINGH\nपिता का नाम / Father's name MAHESH PRATAP SINGH\nजन्म की तारीख / Date of Birth 15/08/1999\nलिंग / Gender Male";

  // Simulate multimodal fusion where visual predicted DL (or PAN) and OCR confirmed PAN
  const decision = fuseMultimodalDecision({
    selectedType: 'driving_license',
    visualResult: {
      detectedType: 'driving_license',
      confidence: 0.85,
      probabilities: { driving_license: 0.85, pan: 0.12, aadhaar: 0.02, passport: 0.01 }
    },
    ocrEvidence: {
      pan: {
        score: 95,
        hasStrongIndicator: true,
        strongMatches: ['Permanent Account Number', 'Income Tax Department'],
        supportingMatches: ['Govt. of India', 'Father\'s Name'],
        patterns: ['PAN Format: ABCTP4821F']
      },
      driving_license: { score: 0, hasStrongIndicator: false, strongMatches: [], supportingMatches: [], patterns: [] }
    },
    ocrTextConfidence: 88,
    rawText
  });

  assert.strictEqual(decision.status, 'INVALID_DOCUMENT', 'Must be INVALID_DOCUMENT, not WRONG_DOCUMENT');
  assert.strictEqual(decision.isFake, true, 'Must be marked as fake document');
  assert.strictEqual(decision.detectedType, 'fake_pan', 'Detected type must be fake_pan');
  assert.ok(decision.message.includes('Invalid / Fake PAN Card'), 'Message must report Invalid / Fake PAN Card');
  assert.ok(decision.message.includes('Driving Licence'), 'Message must mention the selected Driving Licence claim');
});

// ---------------------------------------------------------
// TEST 22: Union of India Smart-Card DL & Label-Anchored Slashless Date Fallback
// Ensures 8-digit numbers are only converted to dates when anchored right after Date of Birth / Issue / Validity,
// and never when appearing as arbitrary ID numbers.
// ---------------------------------------------------------
runTest('Union of India Smart-Card DL & Label-Anchored Slashless Date Fallback (AN01 20130003278)', () => {
  const { extractDocumentFields } = require('../src/services/extraction');
  const rawText = [
    'UNION OF INDIA Driving Licence',
    'AN01 20130003278',
    'Ref ID: 12051999',
    'Date of Issue',
    '23/09/2013',
    'Validity',
    '22/09/2033',
    'Date of Birth',
    '20121987',
    'Blood Group A+',
    'Name',
    'ASHRAF ALI',
    'Son/Daughter/Wife of',
    'MOHAMMED ALI'
  ].join('\n');

  const fields = extractDocumentFields('driving_license', rawText, rawText.split('\n'));
  assert.strictEqual(fields.dlNumber, 'AN01 20130003278', 'DL number must match AN01 20130003278');
  assert.strictEqual(fields.fullName, 'ASHRAF ALI', 'Name must match ASHRAF ALI');
  assert.strictEqual(fields.dob, '20/12/1987', 'Label-anchored slashless DOB 20121987 must convert to 20/12/1987');
  assert.strictEqual(fields.issueDate, '23/09/2013', 'Issue date must match 23/09/2013');
  assert.strictEqual(fields.validTill, '22/09/2033', 'Validity date must match 22/09/2033');

  // Verify unanchored 8-digit ID numbers are NOT converted into dates when no date label precedes them
  const unanchoredText = 'UNION OF INDIA Driving Licence\nAN01 20130003278\nCard Ref: 12051999\nName\nASHRAF ALI';
  const unanchoredFields = extractDocumentFields('driving_license', unanchoredText, unanchoredText.split('\n'));
  assert.strictEqual(unanchoredFields.dob, '', 'Unanchored 8-digit ID 12051999 must NOT be converted to DOB');
  assert.strictEqual(unanchoredFields.issueDate, '', 'Unanchored 8-digit ID 12051999 must NOT be converted to Issue Date');
  assert.strictEqual(unanchoredFields.validTill, '', 'Unanchored 8-digit ID 12051999 must NOT be converted to Valid Till');

  const auth = validateDocumentAuthenticity('driving_license', fields, rawText, 0.70);
  assert.strictEqual(auth.isAuthentic, true, 'Authentic Union of India smart-card DL must be accepted');
  assert.strictEqual(auth.isCriticalFailure, false, 'Must NOT trigger critical failure');
});

// ---------------------------------------------------------
// TEST 23: Blurred / Empty-OCR Image vs Readable Other Document
// ---------------------------------------------------------
runTest('Blurred / Empty-OCR Image Returns Blurred Image Instead of Other', () => {
  const emptyOcrDecision = fuseMultimodalDecision({
    selectedType: 'pan',
    visualResult: {
      detectedType: 'pan',
      confidence: 0.88,
      probabilities: { pan: 0.88, aadhaar: 0.06, driving_license: 0.03, passport: 0.03 }
    },
    ocrEvidence: {
      aadhaar: { score: 0, hasStrongIndicator: false, strongMatches: [], supportingMatches: [], patterns: [] },
      pan: { score: 0, hasStrongIndicator: false, strongMatches: [], supportingMatches: [], patterns: [] },
      passport: { score: 0, hasStrongIndicator: false, strongMatches: [], supportingMatches: [], patterns: [] },
      driving_license: { score: 0, hasStrongIndicator: false, strongMatches: [], supportingMatches: [], patterns: [] }
    },
    ocrTextConfidence: 15,
    rawText: '   ',
    imageQuality: { sharpnessScore: 120, avgBrightness: 110, isBlurry: false, isTooDark: false, isGlared: false, isClear: true }
  });

  assert.strictEqual(emptyOcrDecision.status, 'UNABLE_TO_VERIFY', 'Empty OCR must return UNABLE_TO_VERIFY');
  assert.strictEqual(emptyOcrDecision.detectedType, 'blurred_image', 'Detected type must be blurred_image, not other');
  assert.strictEqual(emptyOcrDecision.subStatus, 'BLURRED_IMAGE', 'subStatus must be BLURRED_IMAGE');
  assert.strictEqual(emptyOcrDecision.message, 'Please upload a clear image.', 'Must prompt user to upload a clear image');

  // Clear readable text not belonging to any of the 4 categories -> Other
  const readableOtherDecision = fuseMultimodalDecision({
    selectedType: 'pan',
    visualResult: {
      detectedType: 'pan',
      confidence: 0.40,
      probabilities: { pan: 0.40, aadhaar: 0.25, driving_license: 0.20, passport: 0.15 }
    },
    ocrEvidence: {
      aadhaar: { score: 0, hasStrongIndicator: false, strongMatches: [], supportingMatches: [], patterns: [] },
      pan: { score: 0, hasStrongIndicator: false, strongMatches: [], supportingMatches: [], patterns: [] },
      passport: { score: 0, hasStrongIndicator: false, strongMatches: [], supportingMatches: [], patterns: [] },
      driving_license: { score: 0, hasStrongIndicator: false, strongMatches: [], supportingMatches: [], patterns: [] }
    },
    ocrTextConfidence: 82,
    rawText: 'Monthly Electricity Bill Statement Consumer Number 9845123456 Total Amount Due Rs 1450',
    imageQuality: { sharpnessScore: 450, avgBrightness: 180, isBlurry: false, isTooDark: false, isGlared: false, isClear: true }
  });

  assert.strictEqual(readableOtherDecision.status, 'WRONG_DOCUMENT', 'Clear non-ID document must return WRONG_DOCUMENT');
  assert.strictEqual(readableOtherDecision.detectedType, 'other', 'Clear non-ID document must be classified as other');
});

console.log('\n====================================================');
console.log(`Results: ${passedTests}/${totalTests} tests passed.`);
console.log('====================================================\n');

if (passedTests === totalTests) {
  process.exit(0);
} else {
  process.exit(1);
}
