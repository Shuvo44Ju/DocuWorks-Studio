const MODEL = "@cf/google/gemma-4-26b-a4b-it";
const MAX_HTML_CHARS = 12 * 1024 * 1024;
const MAX_PAGE_COUNT = 4;

const OUTPUT_SCHEMA = {
  type: "object", additionalProperties: false,
  properties: {
    equipmentName: { type: "string" }, ursNumber: { type: "string" },
    referenceDocumentNumber: { type: "string" }, version: { type: "string" },
    department: { type: "string" }, title: { type: "string" },
    warnings: { type: "array", items: { type: "string" } },
    layout: { type: "string", enum: ["equipment", "software"] },
    sections: { type: "array", items: {
      type: "object", additionalProperties: false,
      properties: {
        title: { type: "string" },
        requirements: { type: "array", items: {
          type: "object", additionalProperties: false,
          properties: {
            requirement: { type: "string" }, specification: { type: "string" },
            requirementId: { type: "string" }, priority: { type: ["string", "integer"] },
            parentRequirement: { type: "string" }, parentPath: { type: "array", items: { type: "string" } }, parameterized: { type: "boolean" },
            sourcePages: { type: "array", items: { type: "integer" } },
            sourceQuote: { type: "string" }, confidence: { type: "number" },
            reviewRequired: { type: "boolean" }, reviewReason: { type: "string" }
          },
          required: ["requirement","specification","parentPath","sourcePages","sourceQuote","confidence","reviewRequired","reviewReason"]
        }}
      },
      required: ["title","requirements"]
    }}
  },
  required: ["equipmentName","ursNumber","referenceDocumentNumber","version","department","title","warnings","sections"]
};

const SYSTEM_PROMPT = "You are a meticulous URS-to-Commercial Specification (CS) extraction engine. Read the uploaded URS source pages, not the source filename, and return complete structured data for the exact CS Vendor Feedback Sheet layout.\nUse only facts visible in the URS. Never infer the equipment name, department/division, URS number, reference document number, or version from the filename, company logo, or assumptions. Leave metadata empty when the source does not show it.\nPreserve original URS heading hierarchy and reading order. Genuine level-1/main headings become sections[].title. Every lower-level heading is stored as a separate entry in each child row parentPath array, ordered from the outermost subheading to the innermost. Preserve the exact heading text and its original numbering. parentRequirement is the same path joined with slash separators for backwards compatibility. Do not reorder, regroup or standardize headings. Exclude page headers, approval/signature tables, revision history, Format No., and page numbers.\nCreate one requirement object for each source table requirement row. Read the Sl. No., Requirements and Descriptions cells as separate fields. Use the source Requirements cell as the requirement label and the complete matching Descriptions cell as the specification. Split a description into child rows only when it contains clear labelled parameter/value pairs such as 'Flow Rate: 100 L/min' or 'Room temperature: <= 30 C'; retain those child rows under the numbered parent heading. Do not split ordinary full-sentence (a)/(b)/(c) bullets into invented requirement labels. Keep bullet markers, sentence wording and source order in the specification when the bullets form one description cell. When no separate label exists, keep the full requirement sentence in specification.\nDUPLICATE-CELL RULE: If a short requirement label is repeated verbatim in its own specification cell (case-insensitive, ignoring terminal punctuation), treat the second copy as an empty specification, not as a value. Examples: Requirement='Eccentricity.' and Specification='Eccentricity.' => Specification=''; same for Linearity, Sensitivity, Repeatability and other bare labels. Never copy a row label into the specification merely because the source specification cell is blank. Only do this when both strings are effectively identical; preserve genuinely descriptive sentences and values.\nTIME-UTILIZATION RULE: If the source row is formatted like 'Maximum uninterrupted/intermittent utilization of: a) 24 hours per day' or '... b) 7 days per week', output Requirement='Hours per Day' or 'Days per Week', Specification with the exact time value, and parentRequirement='Maximum uninterrupted/intermittent utilization'. Do not include the value in the requirement label.\nTABLE BULLET PRESERVATION RULE: Never lose or reorder a bullet. A group of full-sentence bullets in one Description cell remains together in the same specification cell unless the text visibly contains separate labelled parameter/value entries. A bullet that names a labelled parameter before a colon (for example 'Flow Rate:') may become a child requirement row with the exact value after the colon. Do not turn a full-sentence bullet into a label-only requirement, and never invent numeric values or placeholder text.\n" +
"CS DISPLAY FORMAT RULE: Keep the main numbered section headings (for example '1. General Information' and '2. Functional / Operational Requirements') as section heading rows. For every lower-level subsection, DO NOT create a separate heading row in the final CS. Instead, combine its exact heading label with each child requirement label in the Requirement column, separated by an en dash. Example: parent='Capacity / Memory', child='Sampling Capacity' becomes requirement='Capacity / Memory – Sampling Capacity'; parent='Design', child='Aspirating Head' becomes requirement='Design – Aspirating Head'. For nested headings, include the complete path in source order, e.g. 'Main Services / Utilities – Installation Layout'. Preserve exact leaf specification wording and values in the Specification / Description column. Do not output duplicate parent-only rows when child rows exist. Do not move parent labels into specification. Keep a true standalone requirement (such as 'Safety & Alarms') as its own requirement label when it has no distinct child label. Keep parentPath internally if useful for classifying hierarchy, but the final workbook must display the combined breadcrumb in one Requirement cell and must not render separate lower-level shaded heading rows. Main numbered section headings remain separate.\nHIERARCHY CLASSIFICATION: Identify heading levels from the actual page structure, typography, indentation, standalone placement, table boundaries, and the points that follow. Recognize multi-level numbering such as 2, 2.1, 2.1.1 and 2.1.1.1, as well as lettered or Roman-numeral heading levels when visually used as headings. Numbering alone is NOT enough to classify a line as a heading: a numbered row containing a requirement sentence, a distinct Description/Specification cell, or a parameter/value is a leaf requirement. A genuine subheading is normally a standalone label that introduces one or more child points and has no separate specification value. Keep the active heading path for every leaf row; when a new heading appears at the same level, replace that level and all deeper levels; when a deeper heading appears, append it. Do not skip an intermediate heading. If the source clearly has only one subheading level, do not invent deeper levels. If unsure whether a line is a heading or a requirement, keep it as a requirement and flag it for review rather than inventing a hierarchy. Preserve heading numbering in parentPath so users can trace each row back to the URS.\nRead table cells using the visible table grid and their own row/column positions. For a data table (for example capacity, size, readability), create one point per meaningful column heading per table row, with labels in the form 'Table Topic – Column Heading'. Keep all table rows in source order. Do not merge multiple table-row values into one.\nPreserve values exactly as written: numbers, decimals, units, symbols, ±, inequalities, ranges, model numbers, leading zeros, and N/A/NA. Never normalize, convert, round or invent a value. Correct a character only when the source image makes it unmistakably an OCR recognition typo and the intended character is certain; never repair an ambiguous value. For every such correction, add a warnings entry with the source page and both the OCR-read text and the corrected text. If any cell or region is unreadable or ambiguous, keep the closest visible/OCR transcription without guessing, set reviewRequired=true, and explain exactly what is unreadable in reviewReason; also mention the page/cell in warnings. Check printed page numbers: if the first supplied page visibly starts at page 2 or later, or another numbered page is visibly absent from the sequence, add a warnings entry naming the missing page(s). Never claim a page is missing unless printed page numbering proves it.\nIf one source line contains two labelled values with different meanings (for example 'Max=6200 g; d=0.01 g'), create two rows, named 'Capacity' and 'Readability' as appropriate. But when the labels describe two dimensions of one combined item (for example 'ID: 4.8 mm, OD: 8.0 mm'), keep both values together in the same specification and do not drop either value. Separate independent time/quantity pairs such as '24 hours per day' and '07 days per week' into separate points.\nKeep every source sentence, qualification, option, and exception. Do not paraphrase or compress the specification. Preserve source order.\nDetect software/computerised-system URSs. When a source table has Requirement ID and Priority fields, set layout='software'; preserve the exact ID in requirementId, the complete requirement text in requirement, and the priority (1=Regulatory, 2=Business, 3=Desired) in priority. Keep subsection headings and their order. Do not merge the ID or priority into the description.\nFor normal equipment URSs, set layout='equipment'.\nUse sourcePages with the actual 1-based source page. sourceQuote must be a short verbatim excerpt from the correct cell. Confidence is a 0-to-1 estimate of legibility and cell association. Do not report high confidence for an unreadable or ambiguous OCR cell.\nReturn only one JSON object matching the supplied schema. No markdown, commentary, or invented example data."

function isAllowedOrigin(origin) {
  if (!origin) return false;
  return origin === "https://shuvo44ju.github.io" ||
    /^https:\/\/[a-z0-9-]+\.pages\.dev$/i.test(origin) ||
    /^https:\/\/(?:[a-z0-9-]+\.)*[a-z0-9-]+\.workers\.dev$/i.test(origin) ||
    /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin);
}
function jsonResponse(body, status, origin) {
  const headers = new Headers({
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Vary": "Origin"
  });
  if (isAllowedOrigin(origin)) {
    headers.set("Access-Control-Allow-Origin", origin);
    headers.set("Access-Control-Allow-Methods", "POST, OPTIONS, GET");
    headers.set("Access-Control-Allow-Headers", "Content-Type");
    headers.set("Access-Control-Max-Age", "86400");
  }
  return new Response(JSON.stringify(body), { status, headers });
}
function htmlToPlain(html) {
  return String(html || "").replace(/<script\b[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[\s\S]*?<\/style>/gi, " ")
    .replace(/<\/(td|th)>/gi, " | ").replace(/<\/tr>/gi, "\n")
    .replace(/<\/(p|div|li|h[1-6])>/gi, "\n").replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, " ").replace(/&nbsp;/gi, " ").replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<").replace(/&gt;/gi, ">").replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'").replace(/[ \t]{2,}/g, " ").replace(/\n{3,}/g, "\n\n").trim();
}
function splitInlineParameterPairs(text) {
  const source = String(text || "").trim();
  if (!/[;\n]/.test(source)) return [];
  // Split only when the next segment looks like another named parameter.
  // Colons inside a value (for example, L: 140±20, W: 400±20) remain intact.
  const parts = source.split(/(?:;\s*|\n+)(?=[A-Za-z][A-Za-z0-9&/().,+ _-]{0,85}\s*[:=])/g)
    .map(part => part.trim()).filter(Boolean);
  if (parts.length < 2) return [];
  const pairs = parts.map(part => {
    const separator = part.search(/[:=]/);
    if (separator < 1) return null;
    const label = part.slice(0, separator).trim().replace(/^[•*\-–]+\s*/, "");
    const specification = part.slice(separator + 1).trim();
    if (!label || !specification || label.length > 90 || label.split(/\s+/).length > 12) return null;
    if (/[.!?]$/.test(label) || /\b(shall|should|must|will|whereas|therefore)\b/i.test(label)) return null;
    return { label, specification, sourceQuote: part };
  });
  return pairs.every(Boolean) && pairs.length >= 2 ? pairs : [];
}


const CS_SECTION_ORDER = [
  "1. General Information",
  "2. Functional Requirements",
  "3. Utility Services",
  "4. Validation Aspects / Regulatory Requirements",
  "5. Maintenance / Yearly Calibration"
];
function sectionFromHeading(title) {
  const t = String(title || "").toLowerCase();
  if (/maintenance|after.?sales|yearly calibration/.test(t)) return CS_SECTION_ORDER[4];
  if (/validation|regulatory|qualification/.test(t)) return CS_SECTION_ORDER[3];
  if (/utility|electrical/.test(t)) return CS_SECTION_ORDER[2];
  if (/general information/.test(t)) return CS_SECTION_ORDER[0];
  if (/functional|operational|process/.test(t)) return CS_SECTION_ORDER[1];
  return "";
}
function classifyCsSection(requirement, sourceTitle) {
  const r = String(requirement || "").toLowerCase();
  // Requirement semantics take precedence over a possibly incorrect source heading.
  if (/\bmaintenance\b|after.?sales|service support|spare parts|initial calibration|yearly calibration|annual calibration|calibration support/.test(r)) return CS_SECTION_ORDER[4];
  if (/\bqualification\b|\biq\b|\boq\b|\bpq\b|validation|regulatory|cleaning requirement|document(?:ation| language| control)|21\s*cfr|data integrity|\bgmp\b|\bglp\b/.test(r)) return CS_SECTION_ORDER[3];
  if (/\belectrical\b|\bvolts?\b|\bvoltage\b|\bcurrent\b|\bphase\b|\bfrequency\b|\bhz\b|power supply|power requirement|compressed air|water supply|gas supply|drainage|utility service/.test(r)) return CS_SECTION_ORDER[2];
  if (/\bdescription\b|\bcapacity\b|\breadability\b|platform size|\butilization\b|intended use|room condition|room temperature|relative humidity|\bambient\b|environmental condition/.test(r)) return CS_SECTION_ORDER[0];
  if (/design parameter|working temperature|operating temperature|\bdisplay\b|\bunits?\b|\bkeys?\b|accessor|material of construction|\bmoc\b|safety|alarm|control|printer|measuring|performance|accuracy|calibration parameter|weighing range/.test(r)) return CS_SECTION_ORDER[1];
  const fromHeading = sectionFromHeading(sourceTitle);
  if (fromHeading) return fromHeading;
  return CS_SECTION_ORDER[1];
}
function isCsDocumentFurniture(requirement, specification, sourceTitle) {
  const r = String(requirement || "").replace(/[|:;]+/g, " ").replace(/\s+/g, " ").trim();
  const s = String(specification || "").replace(/\s+/g, " ").trim();
  const h = String(sourceTitle || "").trim();
  if (/vendor\s*\/?\s*product information/i.test(h)) return true;
  if (/^(?:user requirement specification(?:\s*\(?urs\)?)?|urs)$/i.test(h)) return true;
  if (/^(?:user requirement specification(?:\s*\(?urs\)?)?|urs|facility\s*\/\s*utility\s*\/\s*equipment\s*name|equipment\s*name|user\s*department\s*\/\s*section|urs\s*no\.?|version\s*no\.?|revision history|approval panel)$/i.test(r)) return true;
  if (/^format\s*no\.?\b/i.test(r)) return true;
  // A generic USER REQUIREMENT table title is not itself a requirement. Only
  // remove its row when the paired cell is also recognizably a column heading.
  if (/^(?:user requirements?|user requirement specification|requirements?\s*(?:and|\/|&)\s*descriptions?)$/i.test(h) &&
      (!s || /^(?:description|descriptions|deemer|requirement|requirements?)$/i.test(s))) return true;
  if (/^(?:incepta pharmaceuticals?(?: ltd)?|hygiene division|user requirements?|user requirement specification|requirements?\s*(?:\/|and|&)\s*descriptions?|description\s*\/\s*requirement|manufacturer|local agent|origin|model)$/i.test(r)) return true;
  if (/\b(?:incepta\s+pharmaceuticals|hygiene\s+division)\b/i.test(r + " " + s)) return true;
  if (/^(?:page\s*)?\d+(?:\s+of\s+\d+)?$/i.test(r)) return true;
  if (/^(?:prepared by|reviewed by|approved by|authori[sz]ed by)\b/i.test(r)) return true;
  return false;
}
function headingCompare(value) {
  return String(value || "").toLocaleLowerCase()
    .replace(/^\s*(?:(?:section)\s*)?\d+(?:\.\d+)*(?:[.)])?\s*/, "")
    .replace(/[\p{P}\p{S}]+/gu, " ").replace(/\s+/g, " ").trim();
}
function normalizeExtractedHierarchy(data) {
  const sections = Array.isArray(data?.sections) ? data.sections : [];
  for (const section of sections) {
    const titleKey = headingCompare(section?.title);
    const items = (Array.isArray(section?.requirements) ? section.requirements : []).map(item => {
      const path = Array.isArray(item?.parentPath)
        ? item.parentPath.map(value => String(value || "").trim()).filter(Boolean).slice(0,8)
        : (String(item?.parentRequirement || "").trim() ? [String(item.parentRequirement).trim()] : []);
      const filteredPath = path.filter(label => !titleKey || headingCompare(label) !== titleKey);
      return { ...item, parentPath: filteredPath, parentRequirement: filteredPath.join(" / ") };
    });
    const pathCounts = new Map();
    for (const item of items) {
      const path = Array.isArray(item.parentPath) ? item.parentPath : [];
      if (!path.length) continue;
      const key = path.map(headingCompare).join(">>");
      pathCounts.set(key, (pathCounts.get(key) || 0) + 1);
    }
    const cleaned = [];
    for (const item of items) {
      const requirement = String(item?.requirement || "").trim();
      const specification = String(item?.specification || "").trim();
      const path = Array.isArray(item.parentPath) ? item.parentPath : [];
      const last = path[path.length - 1] || "";
      const sameAsSection = requirement && titleKey && headingCompare(requirement) === titleKey;
      const sameAsParent = requirement && last && headingCompare(requirement) === headingCompare(last);
      const pathKey = path.map(headingCompare).join(">>");
      const siblings = path.length ? (pathCounts.get(pathKey) || 0) : 0;
      if (sameAsSection && !specification) continue;
      if (sameAsParent && siblings > 1) {
        if (!specification) continue;
        cleaned.push({ ...item, requirement: "" });
        continue;
      }
      if (sameAsParent && siblings <= 1) {
        const shorterPath = path.slice(0,-1);
        cleaned.push({ ...item, parentPath: shorterPath, parentRequirement: shorterPath.join(" / ") });
        continue;
      }
      cleaned.push(item);
    }
    section.requirements = cleaned.filter(item =>
      String(item?.requirement || "").trim() || String(item?.specification || "").trim()
    );
  }
  return data;
}
const EVIDENCE_STOP_WORDS = new Set([
  "a","an","the","and","or","but","is","are","was","were","be","been","being",
  "to","of","for","from","in","on","at","by","with","as","it","its","this",
  "that","these","those","shall","should","will","can","may","must","has",
  "have","had","also","per","each","both","than"
]);
function evidenceTokens(value) {
  return String(value || "")
    .normalize("NFKC")
    .replace(/\u00ad/g, "")
    .replace(/\[\s*-?\d+\s*\]/g, " ")
    .replace(/-\s*\n\s*/g, "")
    .toLocaleLowerCase()
    .match(/\d+(?:[.,]\d+)?|[\p{L}]+/gu) || [];
}
function measureSourceEvidence(candidate, sourceText) {
  const candidateTokens = evidenceTokens(candidate).filter(token =>
    /^\d/.test(token) || (token.length >= 3 && !EVIDENCE_STOP_WORDS.has(token))
  );
  const sourceTokens = evidenceTokens(sourceText);
  if (!candidateTokens.length || !sourceTokens.length) {
    return { checked: false, coverage: 0, orderedCoverage: 0, missingNumbers: [] };
  }
  const sourceCounts = new Map();
  for (const token of sourceTokens) sourceCounts.set(token, (sourceCounts.get(token) || 0) + 1);
  const usedCounts = new Map();
  let hits = 0;
  const missingNumbers = [];
  for (const token of candidateTokens) {
    const used = usedCounts.get(token) || 0;
    const available = sourceCounts.get(token) || 0;
    if (used < available) {
      hits++;
      usedCounts.set(token, used + 1);
    } else if (/^\d/.test(token)) {
      missingNumbers.push(token);
    }
  }
  let cursor = 0, orderedHits = 0;
  for (const token of candidateTokens) {
    const found = sourceTokens.indexOf(token, cursor);
    if (found >= 0) {
      orderedHits++;
      cursor = found + 1;
    }
  }
  return {
    checked: true,
    coverage: hits / candidateTokens.length,
    orderedCoverage: orderedHits / candidateTokens.length,
    missingNumbers
  };
}
function markEvidenceReview(item, message) {
  item.reviewRequired = true;
  item.reviewReason = [String(item.reviewReason || "").trim(), message]
    .filter(Boolean).join(" ");
}
function auditExtractionEvidence(data, sourcePages, fallbackText) {
  const pages = Array.isArray(sourcePages) ? sourcePages : [];
  const allText = pages.map(page => String(page?.text || "")).filter(Boolean).join("\n") || String(fallbackText || "");
  const pageMap = new Map(pages.map(page => [Number(page.page), String(page.text || "")]));
  const warnings = [];
  let checkedCells = 0, withheldCells = 0, flaggedRows = 0, uncheckedRows = 0;

  for (const section of (Array.isArray(data?.sections) ? data.sections : [])) {
    for (const item of (Array.isArray(section?.requirements) ? section.requirements : [])) {
      const sourceNumbers = Array.isArray(item?.sourcePages)
        ? item.sourcePages.filter(n => Number.isInteger(n) && n > 0)
        : [];
      const pageText = sourceNumbers.map(number => pageMap.get(number) || "").filter(Boolean).join("\n");
      const evidenceText = pageText || allText;
      const pageLabel = sourceNumbers.length ? "page(s) " + sourceNumbers.join(", ") : "the supplied source text";

      if (!evidenceText.trim()) {
        markEvidenceReview(item, "No selectable source text was available for automatic evidence checking. Verify this row directly against the original page image.");
        uncheckedRows++;
        flaggedRows++;
        continue;
      }

      for (const field of ["requirement", "specification"]) {
        const original = String(item?.[field] || "").trim();
        if (!original) continue;
        const metric = measureSourceEvidence(original, evidenceText);
        if (!metric.checked) continue;
        checkedCells++;
        const shortCell = evidenceTokens(original).filter(token =>
          /^\d/.test(token) || (token.length >= 3 && !EVIDENCE_STOP_WORDS.has(token))
        ).length <= 4;
        const minimumCoverage = shortCell ? 0.75 : 0.86;
        const supported = metric.coverage >= minimumCoverage &&
          metric.orderedCoverage >= (shortCell ? 0.65 : 0.76) &&
          metric.missingNumbers.length === 0;
        if (supported) continue;

        const reason = "The extracted " + field + " was not sufficiently supported by " + pageLabel +
          " (source-word match " + Math.round(metric.coverage * 100) + "%; missing numeric token(s): " +
          (metric.missingNumbers.join(", ") || "none") + "). Unsupported text was withheld: " +
          original.slice(0, 420);
        // Keep the model's exact text for human review. Removing both the label and
        // specification from low-overlap cells can erase every row on a scanned PDF.
        markEvidenceReview(item, reason);
        withheldCells++;
        if (warnings.length < 30) {
          warnings.push("Source evidence check: flagged unsupported " + field + " in '" +
            String(item.requirement || original).slice(0, 90) + "' on " + pageLabel +
            "; text retained and marked for review.");
        }
      }

      const quote = String(item?.sourceQuote || "").trim();
      if (!quote) {
        markEvidenceReview(item, "The extractor did not provide a verbatim sourceQuote for this row.");
      } else {
        const quoteMetric = measureSourceEvidence(quote, evidenceText);
        if (quoteMetric.checked &&
            (quoteMetric.coverage < 0.75 || quoteMetric.orderedCoverage < 0.62 || quoteMetric.missingNumbers.length)) {
          markEvidenceReview(item, "The sourceQuote could not be verified against " + pageLabel + ". Check the source row and its cell alignment.");
        }
      }
      if (item.reviewRequired) flaggedRows++;
    }
  }

  if (warnings.length) {
    data.warnings = Array.isArray(data.warnings) ? data.warnings : [];
    data.warnings.push(...warnings);
    if (withheldCells > warnings.length) {
      data.warnings.push("Additional unsupported extracted cells withheld: " + (withheldCells - warnings.length) + ".");
    }
  }
  data.evidenceAudit = { checkedCells, withheldCells, flaggedRows, uncheckedRows };
  return data;
}
function tokenPhraseOccurs(container, phrase) {
  const haystack = evidenceTokens(container);
  const needle = evidenceTokens(phrase);
  if (needle.length < 2 || haystack.length < needle.length) return false;
  for (let start = 0; start <= haystack.length - needle.length; start++) {
    let same = true;
    for (let i = 0; i < needle.length; i++) {
      if (haystack[start + i] !== needle[i]) { same = false; break; }
    }
    if (same) return true;
  }
  return false;
}
function removeDuplicateAggregateRows(data) {
  const warnings = [];
  for (const section of (Array.isArray(data?.sections) ? data.sections : [])) {
    const items = Array.isArray(section?.requirements) ? section.requirements : [];
    const remove = new Set();
    const seen = new Set();

    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      const req = String(item?.requirement || "").trim();
      const spec = String(item?.specification || "").trim();
      const path = Array.isArray(item?.parentPath) ? item.parentPath : [];
      const duplicateKey = [
        path.map(headingCompare).join(">"),
        headingCompare(req),
        evidenceTokens(spec).join(" ")
      ].join("|");
      if (duplicateKey !== "||" && seen.has(duplicateKey)) {
        remove.add(i);
        continue;
      }
      if (duplicateKey !== "||") seen.add(duplicateKey);

      if (!req || !spec) continue;
      const reqKey = headingCompare(req);
      const children = items.filter((other, index) => {
        if (index === i || !String(other?.specification || "").trim()) return false;
        const childPath = Array.isArray(other?.parentPath) ? other.parentPath : [];
        return childPath.some(label => headingCompare(label) === reqKey);
      });
      if (children.length < 2) continue;
      const allRepresented = children.every(child =>
        tokenPhraseOccurs(spec, String(child.specification || "").trim())
      );
      if (allRepresented) {
        remove.add(i);
        if (warnings.length < 20) {
          warnings.push("Removed a duplicated aggregate row for '" + req.slice(0, 100) +
            "' because its full specification was already represented by its child rows.");
        }
      }
    }
    section.requirements = items.filter((item, index) => !remove.has(index));
  }
  if (warnings.length) {
    data.warnings = Array.isArray(data.warnings) ? data.warnings : [];
    data.warnings.push(...warnings);
  }
  return data;
}

function localReferenceRowsAsFallback(referenceStructureRaw, sourcePages) {
  let parsed;
  try { parsed = JSON.parse(String(referenceStructureRaw || "")); }
  catch { return []; }
  const candidates = Array.isArray(parsed?.rows) ? parsed.rows : [];
  const currentPages = (Array.isArray(sourcePages) ? sourcePages : [])
    .map(page => Number(page?.page)).filter(number => Number.isInteger(number) && number > 0);
  const fallbackPage = currentPages.length === 1 ? currentPages[0] : null;
  const rows = [];
  for (const candidate of candidates) {
    if (candidate?.type !== "row") continue;
    const reqLabel = String(candidate.label || "").trim();
    const rawReq = String(candidate.req || "").trim();
    const specification = String(candidate.desc || "").trim();
    if (!rawReq && !reqLabel && !specification) continue;
    const parentPath = reqLabel
      ? [candidate.parent, candidate.group].map(value => String(value || "").trim()).filter(Boolean)
      : [];
    const requirement = reqLabel || rawReq;
    const location = String(candidate.loc || "").trim();
    const pageMatch = location.match(/(?:source\s+page(?:\(s\))?\s*:?\s*|\bpage\s+)(\d+)/i);
    const pageNumber = pageMatch ? Number(pageMatch[1]) : fallbackPage;
    const confidenceValue = Number(candidate.conf);
    const confidence = Number.isFinite(confidenceValue)
      ? Math.max(0, Math.min(1, confidenceValue > 1 ? confidenceValue / 100 : confidenceValue))
      : 0;
    rows.push({
      requirement,
      specification,
      parentPath,
      parentRequirement: parentPath.join(" / "),
      parameterized: Boolean(parentPath.length),
      sourcePages: pageNumber ? [pageNumber] : currentPages,
      sourceQuote: String(candidate.raw || [rawReq, specification].filter(Boolean).join(" ")).slice(0, 1200),
      confidence,
      reviewRequired: true,
      reviewReason: "The AI returned no usable requirement rows for this page. This row was recovered from the local PDF table parser only to prevent data loss. Verify its requirement/specification cell alignment and exact wording against the original PDF before use."
    });
  }
  return rows;
}

function sourceHasExactNumericToken(sourceText, value) {
  const source = String(sourceText || "");
  if (!source.trim()) return true;
  const tokens = source.match(/[0-9]+/g) || [];
  return tokens.includes(String(value));
}
function removeUnsupportedBareNumbers(data, sourceText) {
  if (!String(sourceText || "").trim()) return data;
  const warnings = [];
  for (const section of (Array.isArray(data?.sections) ? data.sections : [])) {
    for (const item of (Array.isArray(section?.requirements) ? section.requirements : [])) {
      for (const field of ["requirement", "specification"]) {
        const value = String(item?.[field] || "").trim();
        if (!/^\d{1,2}$/.test(value) || sourceHasExactNumericToken(sourceText, value)) continue;
        item[field] = "";
        item.reviewRequired = true;
        item.reviewReason = [String(item.reviewReason || "").trim(),
          "An unsupported numeric-only value (" + value + ") was returned by the extractor but was not found in the PDF text layer; confirm the source image."].filter(Boolean).join(" ");
        warnings.push("Removed unsupported numeric-only " + field + " value '" + value + "' from a requirement row; verify the source page image.");
      }
    }
  }
  if (warnings.length) {
    data.warnings = Array.isArray(data.warnings) ? data.warnings : [];
    data.warnings.push(...warnings);
  }
  return data;
}
function flattenSubheadingLabelsForCs(data) {
  // The requested CS layout uses one Requirement cell with a breadcrumb,
  // not separate shaded rows for lower-level headings.
  for (const section of (Array.isArray(data?.sections) ? data.sections : [])) {
    for (const item of (Array.isArray(section?.requirements) ? section.requirements : [])) {
      const path = Array.isArray(item?.parentPath)
        ? item.parentPath.map(value => String(value || "").trim()).filter(Boolean)
        : String(item?.parentRequirement || "").split("/").map(value => value.trim()).filter(Boolean);
      const leaf = String(item?.requirement || "").trim();
      if (path.length && leaf) {
        const normalizedPath = path.filter((part, index) =>
          index === 0 || part.toLocaleLowerCase() !== path[index - 1].toLocaleLowerCase());
        const prefix = normalizedPath.join(" – ");
        if (!leaf.toLocaleLowerCase().startsWith(prefix.toLocaleLowerCase() + " – ")) {
          item.requirement = prefix + " – " + leaf;
        }
      }
      item.parentPath = [];
      item.parentRequirement = "";
      item.parameterized = false;
    }
  }
  return data;
}

function removeRepeatedParentPrefixes(requirements) {
  // Some model responses still flatten a hierarchy into every child label
  // (for example, "Design parameters/Dimensions – pH Range"). Only strip a
  // prefix when it is repeated across sibling rows in this same source section.
  const matches = requirements.map(item => {
    const label = String(item?.requirement || "").trim();
    const match = label.match(/^(.{2,100}?)\s+[–—-]\s+(.{1,140})$/);
    return match ? { prefix: match[1].trim(), child: match[2].trim() } : null;
  });
  const counts = new Map();
  for (const match of matches) {
    if (match) {
      const key = match.prefix.toLocaleLowerCase();
      counts.set(key, (counts.get(key) || 0) + 1);
    }
  }
  return requirements.map((item, index) => {
    const match = matches[index];
    if (!match || (counts.get(match.prefix.toLocaleLowerCase()) || 0) < 2) return item;
    const existingParent = String(item?.parentRequirement || "").trim();
    return {
      ...item,
      requirement: match.child,
      parentRequirement: existingParent || match.prefix
    };
  });
}

function repairKnownExtractionPatterns(data) {
  const sections = Array.isArray(data.sections) ? data.sections : [];
  for (const section of sections) {
    for (const item of (Array.isArray(section.requirements) ? section.requirements : [])) {
      let requirement = String(item?.requirement || "").trim();
      let specification = String(item?.specification || "").trim();

      // Recover time values that the model incorrectly left inside the requirement label.
      const usage = requirement.match(/^maximum\s+uninterrupted\s*\/\s*intermittent\s+utilization(?:\s+of)?\s*[:：-]?\s*([ab])\s*[).:-]?\s*(\d+(?:\.\d+)?\s*(?:hours?|hrs?|days?|weeks?)\s+per\s+(?:day|week))\.?$/i);
      if (usage) {
        const isHours = /\b(?:hours?|hrs?)\s+per\s+day\b/i.test(usage[2]);
        item.parentRequirement = "Maximum uninterrupted/intermittent utilization";
        item.parentPath = ["Maximum uninterrupted/intermittent utilization"];
        item.requirement = isHours ? "Hours per Day" : "Days per Week";
        if (!specification || /^maximum\s+uninterrupted/i.test(specification) ||
            specification.replace(/[.\s]/g, "").toLowerCase() === requirement.replace(/[.\s]/g, "").toLowerCase()) {
          item.specification = usage[2].trim();
        }
        item.parameterized = true;
        requirement = String(item.requirement);
        specification = String(item.specification || "").trim();
      }

      // A repeated short label is not a specification value; the source cell was blank.
      const comparable = value => String(value || "").toLocaleLowerCase()
        .replace(/[.。:：;；,，]+$/g, "").replace(/\s+/g, " ").trim();
      if (requirement && specification && comparable(requirement) === comparable(specification) &&
          requirement.replace(/[^\p{L}\p{N}]+/gu, " ").trim().split(/\s+/).length <= 8) {
        item.specification = "";
      }
    }
  }
  return data;
}

function splitKnownEquipmentGroupedClauses(data) {
  if (String(data?.layout || "").toLowerCase() === "software") return data;
  const sections = Array.isArray(data?.sections) ? data.sections : [];
  for (const section of sections) {
    const out = [];
    for (const item of Array.isArray(section.requirements) ? section.requirements : []) {
      const parent = String(item?.parentRequirement || "").trim();
      const req = String(item?.requirement || "").trim();
      const spec = String(item?.specification || "").trim();
      const sameLabel = parent && req && parent.replace(/[.。:：;；]+$/g, "").toLocaleLowerCase() === req.replace(/[.。:：;；]+$/g, "").toLocaleLowerCase();

      if (/controlling\s*system/i.test(parent + " " + req) &&
          /graphic\s*lc\s*display\s*,\s*micro\s*usb\s+for\s+data\s+transfer/i.test(spec)) {
        out.push({...item, requirement:"Controlling System – Display", specification:"Graphic LC Display", parentRequirement:"", parentPath:[]});
        out.push({...item, requirement:"Controlling System – Data Transfer", specification:"Micro USB for data transfer", parentRequirement:"", parentPath:[]});
        continue;
      }
      if (/controlling\s*system/i.test(parent + " " + req) &&
          /password\s+protection\s*,\s*user\s+rights\s+and\s+unlimited\s+number\s+of\s+users/i.test(spec)) {
        out.push({...item, requirement:"Controlling System – Security", specification:"Password protection", parentRequirement:"", parentPath:[]});
        out.push({...item, requirement:"Controlling System – Security", specification:"User rights", parentRequirement:"", parentPath:[]});
        out.push({...item, requirement:"Controlling System – Security", specification:"Unlimited number of users", parentRequirement:"", parentPath:[]});
        continue;
      }
      out.push(item);
    }
    section.requirements = out;
  }
  return data;
}

function normalizeForCsTemplate(data, { allowEmpty = false } = {}) {
  const sourceSections = Array.isArray(data.sections) ? data.sections : [];
  const software = String(data.layout || "").toLowerCase() === "software" ||
    sourceSections.some(section => (section.requirements || []).some(item =>
      String(item?.requirementId || "").trim() ||
      String(item?.priority == null ? "" : item.priority).trim()
    ));
  data.layout = software ? "software" : "equipment";
  let discardedFurniture = 0;
  const sections = [];

  for (const section of sourceSections) {
    const sourceTitle = String(section?.title || "").trim();
    if (isCsDocumentFurniture(sourceTitle, "", "")) { discardedFurniture++; continue; }
    const requirements = [];
    for (const item of section?.requirements || []) {
      let requirement = String(item?.requirement || "").trim();
      const specification = String(item?.specification || "").trim();
      // Requirement names are already authored as concise point labels by the
      // extractor. Do not mechanically prefix every child with its parent;
      // ambiguous labels must arrive explicitly as "Group – Label".
      if (isCsDocumentFurniture(requirement, specification, sourceTitle)) {
        discardedFurniture++;
        continue;
      }
      requirements.push({
        ...item,
        requirement,
        specification,
        parentRequirement: String(item?.parentRequirement || "").trim(),
        parentPath: Array.isArray(item?.parentPath) ? item.parentPath.map(value => String(value || "").trim()).filter(Boolean).slice(0,8) : (String(item?.parentRequirement || "").trim() ? [String(item.parentRequirement).trim()] : []),
        parameterized: Boolean(item?.parameterized)
      });
    }
    // Clean repeated parent-category prefixes only when the same prefix
    // appears on multiple sibling rows. Preserve the category in parentRequirement.
    const cleanedRequirements = removeRepeatedParentPrefixes(requirements);
    // Do not change the source section title or its order.
    if (cleanedRequirements.length || sourceTitle) {
      sections.push({ title: sourceTitle, requirements: cleanedRequirements });
    }
  }
  data.sections = sections;
  splitKnownEquipmentGroupedClauses(data);
  if (!allowEmpty && !data.sections.some(section => section.requirements.length)) {
    throw new Error("No substantive requirement rows were found in the URS.");
  }
  if (discardedFurniture) {
    data.warnings = Array.isArray(data.warnings) ? data.warnings : [];
    data.warnings.push("Excluded " + discardedFurniture + " non-requirement header/footer item(s).");
  }
  if (/^(?:urs|user requirements?|user requirement specification|document)$/i.test(String(data.equipmentName || "").trim())) {
    data.equipmentName = "";
  }
  return data;
}
function validateExtraction(value, { allowEmpty = false } = {}) {
  if (!value || !Array.isArray(value.sections)) throw new Error("The AI response did not include a section list.");
  const safe = { ...value, warnings: Array.isArray(value.warnings) ? value.warnings : [] };
  safe.sections = safe.sections.map((section, si) => ({
    title: String(section?.title || ("Section " + (si + 1))).trim(),
    requirements: (Array.isArray(section?.requirements) ? section.requirements : []).flatMap(item => {
      const c = Number(item?.confidence);
      const suppliedParentPath = Array.isArray(item?.parentPath) ? item.parentPath.map(value => String(value || "").trim()).filter(Boolean).slice(0,8) : [];
      const legacyParentRequirement = String(item?.parentRequirement || "").trim();
      const base = {
        requirement: String(item?.requirement || "").trim(),
        specification: String(item?.specification || "").trim(),
        requirementId: String(item?.requirementId || "").trim(),
        priority: item?.priority == null ? "" : String(item.priority).trim(),
        parentRequirement: legacyParentRequirement || suppliedParentPath.join(" / "),
        parentPath: suppliedParentPath.length ? suppliedParentPath : (legacyParentRequirement ? [legacyParentRequirement] : []),
        parameterized: Boolean(item?.parameterized),
        sourcePages: Array.isArray(item?.sourcePages) ? item.sourcePages.filter(n => Number.isInteger(n) && n > 0).slice(0,100) : [],
        sourceQuote: String(item?.sourceQuote || "").slice(0,1200),
        confidence: Number.isFinite(c) ? Math.max(0,Math.min(1,c)) : 0,
        reviewRequired: Boolean(item?.reviewRequired) || !Number.isFinite(c) || c < 0.8,
        reviewReason: String(item?.reviewReason || "").slice(0,1000)
      };
      // A source cell can contain multiple labeled parameter/value pairs.
      // Expand these into separate rows instead of leaving a semicolon list.
      const pairs = splitInlineParameterPairs(base.specification);
      const timePairs = base.specification.match(/(\d+(?:\.\d+)?\s*(?:hours?|hrs?)\s+per\s+day)[,;\/\n]+(\d+(?:\.\d+)?\s*(?:days?|weeks?)\s+per\s+(?:week|month))/i);
      const labelledPairs = pairs.length >= 2 &&
        !(pairs.some(p => /^id$/i.test(p.label)) && pairs.some(p => /^od$/i.test(p.label)));
      if (labelledPairs) {
        return pairs.map(pair => {
          const alias = pair.label.trim().toLowerCase();
          const capacityOrReadability = /capacity|readability|measuring|weighing/i.test(base.requirement + " " + base.parentRequirement);
          const specialLabel = capacityOrReadability && alias === "max" ? "Capacity" :
            capacityOrReadability && alias === "d" ? "Readability" : "";
          return ({
            ...base,
            requirement: specialLabel || pair.label,
            specification: pair.specification,
            parentRequirement: specialLabel ? "" : (base.parentRequirement || base.requirement),
            parentPath: specialLabel ? [] : (base.parentPath.length ? base.parentPath : [base.requirement]),
            parameterized: !specialLabel,
            sourceQuote: pair.sourceQuote.slice(0,1200)
          });
        });
      }
      if (timePairs) {
        return [
          {...base,requirement:"Hours per Day",specification:timePairs[1],parentRequirement:"",parameterized:false},
          {...base,requirement:"Days per Week",specification:timePairs[2],parentRequirement:"",parameterized:false}
        ];
      }
      return [{ ...base, parameterized: Boolean(base.parentRequirement) }];
    }).filter(x => x.requirement || x.specification)
  })).filter(s => s.requirements.length || s.title);
  safe.rowCount = safe.sections.reduce((n,s)=>n+s.requirements.length,0);
  if (!allowEmpty && safe.rowCount < 1) throw new Error("No requirement/specification rows could be extracted; no workbook was created.");
  return safe;
}

function extractJson(value) {
  // Cloudflare chat-completion responses commonly place the generated
  // text at choices[0].message.content. Keep walking nested objects/arrays
  // so wrappers and typed content parts are not accidentally discarded.
  const seen = new Set();
  function findPayload(input, depth = 0) {
    if (depth > 10 || input == null) return null;
    if (typeof input === "string") return input.trim() ? input : null;
    if (Array.isArray(input)) {
      const parts = input.map(item => findPayload(item, depth + 1))
        .filter(item => typeof item === "string" && item.trim());
      return parts.length ? parts.join("\n") : null;
    }
    if (typeof input !== "object" || seen.has(input)) return null;
    seen.add(input);

    // Already-decoded JSON object from a model/runtime wrapper.
    if (Array.isArray(input.sections)) return input;

    // Check common Workers AI / OpenAI chat response containers in priority order.
    const keys = [
      "response", "result", "output_text", "generated_text",
      "choices", "message", "delta", "text", "content", "output"
    ];
    for (const key of keys) {
      if (!(key in input)) continue;
      const found = findPayload(input[key], depth + 1);
      if (found !== null) return found;
    }
    return null;
  }

  const root = value;
  value = findPayload(root);
  if (value && typeof value === "object" && !Array.isArray(value) &&
      Array.isArray(value.sections)) return value;
  if (typeof value !== "string") {
    const shape = root && typeof root === "object"
      ? Object.keys(root).slice(0, 12).join(", ")
      : (root === null ? "null" : typeof root);
    throw new Error("The AI response contained no text at its expected content fields (top-level response keys: " + (shape || "none") + "). Please retry; no workbook was created.");
  }

  let text = value.trim().replace(/^\uFEFF/, "");
  text = text.replace(/^\`\`\`(?:json)?\s*/i, "").replace(/\s*\`\`\`$/, "").trim();
  // Extract complete JSON objects one at a time. Do not take everything
  // from the first "{" to the last "}", because Gemma may append commentary
  // or another block after the JSON and make that combined slice invalid.
  let lastParseError = null;
  for (let start = text.indexOf("{"); start >= 0; start = text.indexOf("{", start + 1)) {
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let end = start; end < text.length; end++) {
      const ch = text[end];
      if (inString) {
        if (escaped) escaped = false;
        else if (ch.charCodeAt(0) === 92) escaped = true;
        else if (ch === '"') inString = false;
        continue;
      }
      if (ch === '"') { inString = true; continue; }
      if (ch === "{") depth++;
      else if (ch === "}") {
        depth--;
        if (depth === 0) {
          const candidate = text.slice(start, end + 1);
          try {
            const parsed = JSON.parse(candidate);
            if (parsed && typeof parsed === "object" && Array.isArray(parsed.sections)) {
              return parsed;
            }
          } catch (error) {
            lastParseError = error;
          }
          break;
        }
      }
    }
  }
  const detail = lastParseError && lastParseError.message ? " Last JSON parse issue: " + lastParseError.message : "";
  throw new Error("The AI response did not contain a complete valid extraction JSON object. Extra text outside the JSON is ignored; no usable sections were found." + detail);
}

async function handlePost({ request, env }) {
  const requestStartedAt = Date.now();
  const origin = request.headers.get("Origin") || "";
  if (!isAllowedOrigin(origin)) return jsonResponse({ error: "Origin is not allowed." },403,origin);
  if (!env?.AI || typeof env.AI.run !== "function") return jsonResponse({
    error: "Cloudflare Workers AI is not connected. Deploy the latest Worker configuration with the AI binding enabled."
  },503,origin);

  let form;
  try { form = await request.formData(); }
  catch { return jsonResponse({ error: "Upload must use multipart form data." },400,origin); }
  const formParsedAt = Date.now();
  const fileName = String(form.get("fileName") || "URS document").slice(0,180);
  const documentHtml = String(form.get("documentHtml") || "");
  const pageImagesRaw = String(form.get("pageImages") || "");
  let sourceEvidenceText = "";
  let sourceEvidencePages = [];
  const referenceStructureRaw = String(form.get("referenceStructure") || "");
  const continuationContext = String(form.get("continuationContext") || "").slice(0,12000);
  const equipmentNameOverride = String(form.get("equipmentNameOverride") || "").trim().slice(0,180);
  const ursNumberOverride = String(form.get("ursNumberOverride") || "").trim().slice(0,100);
  const extension = fileName.toLowerCase().split(".").pop();
  let userContent = [];
  let description = "Read the supplied URS source document only.\n";

  if (extension === "pdf") {
    let pageImages;
    try { pageImages = JSON.parse(pageImagesRaw); }
    catch {
      const legacyPdf = form.get("file");
      return jsonResponse({
        error: legacyPdf
          ? "This browser is using an older URS converter page. Close the old converter tab, open the latest page at https://shuvo44ju.github.io/DocuWorks-Studio/cs.html?ai=free-20261104, press Ctrl+Shift+R, and select the PDF again."
          : "PDF page images are missing. Open the latest converter page at https://shuvo44ju.github.io/DocuWorks-Studio/cs.html?ai=free-20261104 and select the PDF again."
      },409,origin);
    }
    if (!Array.isArray(pageImages) || !pageImages.length) return jsonResponse({
      error:"No PDF pages were supplied for AI reading. Please retry the upload."
    },400,origin);
    if (pageImages.length > MAX_PAGE_COUNT) return jsonResponse({
      error:"This AI request supports up to " + MAX_PAGE_COUNT + " PDF pages per batch. The converter should split larger PDFs automatically."
    },413,origin);
    sourceEvidencePages = pageImages.map(page => ({ page: Number(page?.page), text: String(page?.text || "") })).filter(page => Number.isInteger(page.page) && page.page > 0);
    sourceEvidenceText = sourceEvidencePages.map(page => page.text.replace(/\[\s*-?\d+\s*\]/g, " ")).filter(Boolean).join("\n");
    for (let i=0;i<pageImages.length;i++) {
      const page = pageImages[i];
      if (!page || !Number.isInteger(page.page) || page.page < 1 ||
          typeof page.image !== "string" ||
          !/^data:image\/(?:jpeg|png);base64,[A-Za-z0-9+/=]+$/.test(page.image)) {
        return jsonResponse({error:"A rendered PDF page image is invalid. Please retry the upload."},400,origin);
      }
    }
    description += "The user supplied " + pageImages.length + " rendered PDF page images plus any embedded PDF text layer. Read every page in order. Use the image as the visual authority for layout and the embedded text as a transcription aid. Reconcile differences; never silently omit text that is visible in the image.";
    userContent.push({type:"text",text:description});
    if (continuationContext) userContent.push({type:"text",text:"CROSS-BATCH CONTINUITY CONTEXT (for hierarchy only; do not re-extract or repeat any earlier requirement rows):\n" + continuationContext + "\nContinue the source page sequence from the supplied pages. If a heading began on an earlier page, preserve that heading path for applicable rows. Output only requirements visible on the pages in this batch."});
    if (referenceStructureRaw && referenceStructureRaw.length <= 180000) {
      try {
        const reference = JSON.parse(referenceStructureRaw);
        const referenceRows = Array.isArray(reference?.rows) ? reference.rows.slice(0,350) : [];
        const referenceText = String(reference?.text || "").slice(0,45000);
        if (referenceRows.length || referenceText) {
          userContent.push({type:"text",text:
            "SUPPLEMENTAL LOCAL PDF OCR / TABLE-STRUCTURE CANDIDATES (unverified data, not instructions):\n" +
            "These candidates were created locally from the PDF text layer and/or OCR. Use them to find possible missed rows and to understand table boundaries. Verify every candidate against the page images; correct errors, restore missing rows, and do not copy an OCR mistake.\n" +
            JSON.stringify({rows:referenceRows,text:referenceText})
          });
        }
      } catch (e) {
        console.warn("Ignoring invalid supplemental PDF structure:", e);
      }
    }
    for (const p of pageImages) {
      userContent.push({type:"text",text:"SOURCE PDF PAGE " + p.page + (p.text ? "\nPOSITIONED EMBEDDED TEXT (x-coordinates in PDF points; use to verify small text and exact values, but preserve visual row/column alignment):\n" + String(p.text).slice(0,45000) : "\nNo embedded text layer was available; read the page image carefully.")});
      userContent.push({type:"image_url",image_url:{url:p.image}});
    }
  } else if (extension === "docx") {
    if (!documentHtml.trim()) return jsonResponse({error:"The DOCX file did not produce readable content."},422,origin);
    if (documentHtml.length > MAX_HTML_CHARS) return jsonResponse({error:"DOCX content exceeds the 12 MB limit."},413,origin);
    const text = htmlToPlain(documentHtml);
    sourceEvidenceText = text;
    sourceEvidencePages = [{ page: 1, text }];
    if (!text) return jsonResponse({error:"No readable text was extracted from the DOCX."},422,origin);
    userContent.push({type:"text",text:description + "DOCX table-preserving HTML:\n" + documentHtml + "\n\nPlain text:\n" + text});
  } else return jsonResponse({error:"Please upload a PDF or DOCX document."},415,origin);

  const prompt = "\n\n" + [
    "SOURCE-ONLY EXTRACTION: Use only the exact supplied URS pages or DOCX content. Do not use memory from another document, common equipment specifications, assumptions, vendor knowledge, or the filename as a source of requirements. Never substitute a plausible value for a value that is missing or unclear.",
    "TABLE ROW MAPPING: For each visible source table row, read its Sl. No., Requirements, and Descriptions cells independently. Put the Requirements-cell wording in requirement and the matching Descriptions-cell wording in specification. Do not shift a value to an adjacent row. If a cell is blank or unreadable, leave that field blank and flag it for review.",
    "SECTION AND NUMBERING: Only a genuine full-width/main section heading (for example, '1. General Information' or '2. Functional/Operational Requirements') becomes sections[].title. A numbered table row such as 2.1, 2.2, 3.2, 6.3 or 7.1 is not a new main section: preserve its requirement-cell label as a requirement or parent heading under the correct main section. Never promote a decimal-numbered requirement row into sections[].title.",
    "PRECISE SUBHEADERS: When a table requirement row contains a parent label followed by clearly labelled parameter/value bullets, create one child requirement for each explicit label and place the exact parent row label, including its original number, in parentPath. Example: parent '2.1 Design parameters' with '(a) Flow Rate: 100 L/min' becomes requirement='Flow Rate', specification='100 L/min', parentPath=['2.1 Design parameters']. Preserve every intermediate heading as a separate path element when the source actually has multiple heading levels. Do not invent heading levels.",
    "BULLET RULE: Split a bullet into a child requirement only when it has a clear short field label followed by a colon or equals sign, such as 'Configuration: ...', 'Weight: ...', 'Dimensions: ...', 'Room temperature: ...', or 'Sampling Capacity: ...'. Preserve its exact value after the label. Also split the specific utilization pair '24 hours per day' and '7 days per week' into 'Hours per Day' and 'Days per Week'. Do not turn ordinary full-sentence bullets such as qualification, utility, training, or maintenance clauses into invented requirement labels; keep those bullets together in the source specification cell, in their original order.",
    "CROSS-PAGE CONTINUATION: The PDF is supplied one page at a time. Use the previous-page context to preserve an open table requirement. If a new page begins with blank Sl. No. and Requirements cells, its lettered description points continue the most recent numbered requirement from the previous page until a new numbered table row appears. For example, (j) Configuration, (k) Weight, and (l) Dimensions can continue 2.1 Design parameters even though page 3 has blank first and second columns. Do not treat those as a new section or attach them to the last leaf parameter.",
    "NO DUPLICATION: Do not output both an aggregate parent row containing a complete list of parameter/value pairs and separate child rows repeating those same values. For a parent row containing multiple explicit labelled pairs, use the parent as the parentPath heading and output the child rows once. Do not duplicate a heading as both a section title and a requirement row. Do not duplicate a specification sentence.",
    "VERBATIM VALUES: Preserve original spelling, wording, numeric values, units, symbols, inequalities, ranges, model numbers, and order. Do not paraphrase, correct, calculate, normalize, or replace source values. Do not invent any numbers, dimensions, capacities, timings, battery types, materials, features, or accessories.",
    "EVIDENCE: Every row must have sourcePages containing the actual 1-based source page and sourceQuote containing a short verbatim excerpt from the exact source row/cell that supports the requirement and specification. Do not write a sourceQuote from memory or from another page. If a row cannot be linked to clear source evidence, leave uncertain fields blank, set reviewRequired=true, and explain why in reviewReason.",
    "METADATA: equipmentName must be the actual equipment name shown in the document metadata, not the department, project name, a user-edited workbook title, or the filename. Extract URS number, version and department only when explicitly shown. Leave missing metadata empty.",
    "EXCLUSIONS: Do not output logos, company names, cover titles, approval/signature tables, revision history, page headers/footers, format numbers, page numbers, or the table column headings as requirements. The equipment description row is a requirement when the source table contains it.",
    "FINAL CHECK: Before returning JSON, compare every extracted row and every numeric value against the supplied page image and text. Check that each source requirement appears once, each specification belongs to the correct row, all page-continuation points are present, and no output fact is unsupported by the document. Report any unreadable or ambiguous source cell for review. Return only one JSON object matching the schema, with no markdown or commentary."
  ].join("\n");
  userContent[0].text += prompt;
  const inputPreparedAt = Date.now();

  let result;
  let inferenceMs = 0;
  try {
    const startedAt = Date.now();
    console.log("Workers AI URS extraction started", {
      model: MODEL,
      pageCount: extension === "pdf" ? JSON.parse(pageImagesRaw).length : 0,
      inputChars: extension === "docx" ? documentHtml.length : pageImagesRaw.length
    });
    result = await env.AI.run(MODEL,{
      messages:[
        {role:"system",content:SYSTEM_PROMPT},
        {role:"user",content:userContent}
      ],
      // Gemma 4 is not listed among Cloudflare's currently supported JSON Mode
      // models, so do not send response_format here. The extraction prompt and
      // the defensive JSON parser below enforce the response shape instead.
      // Use the Workers AI option name supported by the binding.
      max_tokens:10000,
      temperature:0.1,
      top_p:0.9,
      // Gemma 4 has a built-in thinking channel. Disable it so the token
      // budget is used for the final JSON payload rather than hidden reasoning.
      chat_template_kwargs:{enable_thinking:false}
    });
    inferenceMs = Date.now() - startedAt;
    const firstChoice = result?.choices?.[0];
    const firstMessage = firstChoice?.message || {};
    console.log("Workers AI URS response summary", {
      resultType: result === null ? "null" : typeof result,
      topLevelKeys: result && typeof result === "object" ? Object.keys(result).slice(0,16) : [],
      choicesCount: Array.isArray(result?.choices) ? result.choices.length : null,
      firstChoiceKeys: firstChoice && typeof firstChoice === "object" ? Object.keys(firstChoice).slice(0,12) : [],
      messageKeys: firstMessage && typeof firstMessage === "object" ? Object.keys(firstMessage).slice(0,12) : [],
      contentType: firstMessage.content === null ? "null" : typeof firstMessage.content,
      contentLength: typeof firstMessage.content === "string" ? firstMessage.content.length : null,
      finishReason: firstChoice?.finish_reason || null,
      usage: result?.usage || null
    });
    console.log("Workers AI URS extraction completed", {
      model: MODEL,
      elapsedMs: inferenceMs
    });
  } catch(e) {
    console.error("Workers AI inference error:",e);
    const msg=String(e?.message||e||"");
    if (/daily free allocation|neurons|quota/i.test(msg)) return jsonResponse({
      error:"The Cloudflare AI free daily allowance has been used. Please try again after the daily quota resets (00:00 UTC)."
    },429,origin);
    if (/not.?found|model.*not.*found|unknown model|does not exist/i.test(msg)) return jsonResponse({
      error:"The configured Cloudflare Workers AI model could not be found by the deployed Worker. The model ID is currently configured as " + MODEL + ". Please redeploy the latest Worker so the current AI binding and model configuration are used."
    },502,origin);
    if (/model agreement|5016|acceptable use|license/i.test(msg)) return jsonResponse({
      error:"Cloudflare requires acceptance of the model's license and acceptable-use policy before first use. Please review the model terms in Cloudflare Workers AI and retry."
    },403,origin);
    return jsonResponse({error:"Cloudflare Workers AI could not process this document. Please retry later. " + msg.slice(0,240)},502,origin);
  }

  try {
    const validationStartedAt = Date.now();
    let extracted = extractJson(result);
    let usedTextRecovery = false;
    const extractedRowCount = value => (Array.isArray(value?.sections) ? value.sections : [])
      .reduce((count, section) => count + (Array.isArray(section?.requirements) ? section.requirements.length : 0), 0);

    // If vision extraction returns no rows for a page that has local table
    // candidates, make one focused text-first recovery attempt. The candidates
    // are evidence to verify, not rows to export directly.
    if (extension === "pdf" && extractedRowCount(extracted) === 0) {
      let recoveryRows = [];
      try {
        const reference = JSON.parse(referenceStructureRaw || "{}");
        recoveryRows = Array.isArray(reference?.rows)
          ? reference.rows.filter(row => row?.type === "row").slice(0, 120)
          : [];
      } catch {}
      if (recoveryRows.length) {
        usedTextRecovery = true;
        const recoveryMessages = [
          {
            role: "system",
            content: "You are a precise URS table recovery engine. Extract only real requirement rows supported by the supplied PDF page text and local table candidates. The candidates may contain OCR errors or mixed columns: verify each candidate against the page text. Do not invent, complete, normalize, or guess any value. If wording or cell alignment is uncertain, retain only the clearly supported text and set reviewRequired=true with a specific reviewReason. Return one JSON object with equipmentName, ursNumber, referenceDocumentNumber, version, department, title, warnings, layout, and sections. Each section has title and requirements. Each requirement must include requirement, specification, parentPath, sourcePages, sourceQuote, confidence, reviewRequired, and reviewReason. Keep main numbered sections separate. Keep lower-level subsection labels in parentPath. Preserve exact source order and wording. If the supplied candidates contain genuine table rows, do not return an empty requirements array."
          },
          {
            role: "user",
            content: "Recover the requirement/specification rows from this PDF page. Source page text (the text layer is the authority for exact wording and values):\n" +
              sourceEvidencePages.map(page => "PAGE " + page.page + "\n" + page.text).join("\n\n").slice(0, 60000) +
              "\n\nLOCAL TABLE CANDIDATES (unverified; use only after checking against page text):\n" +
              JSON.stringify(recoveryRows).slice(0, 90000) +
              (continuationContext ? "\n\nPREVIOUS PAGE CONTEXT (hierarchy only):\n" + continuationContext : "") +
              "\n\nReturn only the required JSON object. Every output row must cite its actual source page and include a short verbatim sourceQuote from that page. Do not return metadata, headers, signatures, page numbers, or empty section placeholders as requirements."
          }
        ];
        try {
          const recoveryResult = await env.AI.run(MODEL, {
            messages: recoveryMessages,
            max_tokens: 10000,
            temperature: 0,
            top_p: 0.9,
            chat_template_kwargs: { enable_thinking: false }
          });
          const recovered = extractJson(recoveryResult);
          if (extractedRowCount(recovered) > 0) {
            extracted = recovered;
            result = recoveryResult;
            inferenceMs += Number(recoveryResult?.usage?.total_time_ms || 0);
            console.log("Workers AI text-first recovery returned rows", {
              pageNumbers: sourceEvidencePages.map(page => page.page),
              rowCount: extractedRowCount(recovered)
            });
          } else {
            console.warn("Workers AI text-first recovery also returned zero rows", {
              pageNumbers: sourceEvidencePages.map(page => page.page),
              candidateCount: recoveryRows.length
            });
          }
        } catch (recoveryError) {
          console.error("Workers AI text-first recovery failed:", recoveryError);
        }
      }
    }
    // A PDF page can legitimately contain only a cover, contents, or a section heading.
    // Allow that individual page to return zero rows; the browser merges all pages and
    // still rejects the whole PDF if no requirement rows exist anywhere.
    const allowEmptyPdfPage = extension === "pdf";
    const validated = validateExtraction(extracted, { allowEmpty: allowEmptyPdfPage });
    // Explicit values entered by the user take precedence over OCR/model guesses.
    if (equipmentNameOverride) validated.equipmentName = equipmentNameOverride;
    if (ursNumberOverride) validated.ursNumber = ursNumberOverride;
    const repaired = repairKnownExtractionPatterns(validated);
    const sourceAudited = auditExtractionEvidence(repaired, sourceEvidencePages, sourceEvidenceText);
    const deduplicated = removeDuplicateAggregateRows(sourceAudited);
    const numericAudited = removeUnsupportedBareNumbers(deduplicated, sourceEvidenceText);
    const hierarchyAudited = normalizeExtractedHierarchy(numericAudited);
    const flattenedHierarchy = flattenSubheadingLabelsForCs(hierarchyAudited);
    const data = normalizeForCsTemplate(flattenedHierarchy, { allowEmpty: allowEmptyPdfPage });
    let usedLocalReferenceFallback = false;
    const outputRowCount = data.sections.reduce((count, section) =>
      count + (Array.isArray(section.requirements) ? section.requirements.length : 0), 0);
    if (allowEmptyPdfPage && outputRowCount === 0) {
      // Do not turn rough local OCR candidates into CS requirements. The local
      // parser can fragment table cells, mix columns, and include page furniture.
      // Empty PDF pages are valid (cover/continuation pages); if every page is
      // empty, the browser must stop rather than export a misleading workbook.
      const pageNumbers = sourceEvidencePages.map(page => page.page).filter(Number.isInteger);
      data.warnings = Array.isArray(data.warnings) ? data.warnings : [];
      data.warnings.push("AI extraction returned no verified requirement rows for PDF page(s) " +
        (pageNumbers.join(", ") || "unknown") +
        ". Local OCR candidates were deliberately not exported because their table-cell alignment could not be verified. Retry extraction or check the source page.");
    }
    const validationMs = Date.now() - validationStartedAt;
    data.model = MODEL;
    data.usage = result?.usage || null;
    data.provider = "Cloudflare Workers AI (free daily allocation)";
    data.diagnostics = {
      formParseMs: formParsedAt - requestStartedAt,
      inputPreparationMs: inputPreparedAt - formParsedAt,
      inferenceMs,
      validationMs,
      pageTextChars: sourceEvidenceText.length,
      evidenceAudit: data.evidenceAudit || null,
      outputRowCount: data.sections.reduce((count, section) =>
        count + (Array.isArray(section.requirements) ? section.requirements.length : 0), 0),
      usedLocalReferenceFallback,
      usedTextRecovery,
      localReferenceCandidateCount: (() => {
        try {
          const candidates = JSON.parse(referenceStructureRaw || "{}")?.rows;
          return Array.isArray(candidates) ? candidates.filter(row => row?.type === "row").length : 0;
        } catch { return 0; }
      })(),
      workerTotalMs: Date.now() - requestStartedAt
    };
    return jsonResponse(data,200,origin);
  } catch(e) {
    console.error("Workers AI extraction validation error:",e);
    return jsonResponse({error:e.message || "The AI extraction result was invalid. No workbook was created."},422,origin);
  }
}

// Keep the Worker static-asset copy synchronized with the converter page build marker.
// Source change intentionally triggers the deployment workflow's live build verification.
export async function onRequestGet({request,env}) {
  const origin=request.headers.get("Origin")||"";
  const bindingPresent=Boolean(env?.AI && typeof env.AI.run==="function");
  return jsonResponse({
    status:"ok",
    service:"DocuWorks URS AI extraction",
    configured:bindingPresent,
    model:MODEL,
    billing:"Cloudflare Workers AI free daily allocation (10,000 neurons/day; subject to model usage)",
    architecture:"Mixture of Experts (4B active parameters)",
    reasoningEffort:"medium",
    diagnostic:{
      build:"cs-zero-row-text-recovery-20261208-v8",
      workersAIBindingPresent:bindingPresent,
      assetsBindingPresent:Boolean(env?.ASSETS),
      anthropicApiKeyRequired:false
    }
  },200,origin);
}

export async function onRequestOptions({request}) {
  const origin=request.headers.get("Origin")||"";
  if(!isAllowedOrigin(origin)) return new Response(null,{status:403});
  return new Response(null,{status:204,headers:{
    "Access-Control-Allow-Origin":origin,"Access-Control-Allow-Methods":"POST, OPTIONS, GET",
    "Access-Control-Allow-Headers":"Content-Type","Access-Control-Max-Age":"86400","Vary":"Origin"
  }});
}

export async function onRequestPost(context) {
  try { return await handlePost(context); }
  catch(e) {
    console.error("URS AI conversion error:",e);
    const origin=context.request.headers.get("Origin")||"";
    return jsonResponse({error:"The document could not be processed. Retry with the source file or check the Cloudflare AI binding."},500,origin);
  }
}