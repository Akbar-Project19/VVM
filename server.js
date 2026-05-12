import express from "express";
import cors from "cors";
import dotenv from "dotenv";
import axios from "axios";

dotenv.config();

const app = express();
app.use(cors());
app.use(express.json());

// ── Text helpers ────────────────────────────────────────────────────────────

function cleanText(text) {
  return String(text || "")
    .replace(/\+62\s?\d+/g, "")
    .replace(/\*/g, "")
    .replace(/\t/g, " ")
    .trim();
}

function cleanCompanyLabel(value) {
  return String(value || "")
    .replace(/\*/g, "")
    .replace(/\s+/g, " ")
    .replace(/\s*:\s*$/, "")
    .trim();
}

function normalizeWhatsAppLines(text) {
  return String(text || "")
    .replace(/\r/g, "")
    .split("\n")
    .map((line) => cleanCompanyLabel(line))
    .filter(Boolean);
}

function cleanPersonName(value) {
  return String(value || "")
    .replace(/^\d+\.\s*/g, "")
    .replace(/^[-•]\s*/g, "")
    .replace(/\(.*?\)/g, "")
    .replace(/\/.*$/, "")
    .replace(/^bpk\.?\s*/i, "")
    .replace(/^ibu\.?\s*/i, "")
    .replace(/\s+/g, " ")
    .trim();
}

function looksLikeTeamHeading(line) {
  const text = cleanCompanyLabel(line);
  if (!text) return false;
  if (/^(team|tim)\s+/i.test(text)) return true;
  if (/^agenda(?:\s+kegiatan)?\s*[:\-]/i.test(text)) return false;
  if (/^\d+\.\s*/.test(text)) return false;
  if (/^(dengan hormat|selamat|mohon izin|demikian|salam hormat)/i.test(text)) return false;
  if (/^mv\.?\s+/i.test(text)) return false;
  if (/[:*]$/.test(text)) return true;
  return /^[A-Za-z][A-Za-z\s.&/-]{2,}$/i.test(text) && /[/-]/.test(text);
}

function extractTeamSections(text) {
  const lines = normalizeWhatsAppLines(text);
  const sections = [];
  let currentSection = null;
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    if (/^(demikian|mohon izin|selamat|capt\.?|pak\b)/i.test(line) && !currentSection) continue;
    if (looksLikeTeamHeading(line)) {
      currentSection = { team: line.replace(/\s*:\s*$/, "").trim(), persons: [], agendas: [] };
      sections.push(currentSection);
      continue;
    }
    if (!currentSection) continue;
    const agendaMatch = line.match(/^agenda(?:\s+kegiatan)?\s*[:\-]\s*(.+)$/i);
    if (agendaMatch) { currentSection.agendas.push(agendaMatch[1].trim()); continue; }
    if (/^\d+\.\s*/.test(line) || /^[-•]\s*/.test(line)) {
      const person = cleanPersonName(line);
      if (person) currentSection.persons.push(person);
    }
  }
  return sections.filter((s) => s.team);
}

function extractCompany(text) {
  const sections = extractTeamSections(text);
  if (sections.length > 0) return sections.map((s) => s.team).join(" | ");
  const lines = normalizeWhatsAppLines(text);
  for (const line of lines) {
    if (/^tim\s+kp$/i.test(line)) return "Tim KP";
  }
  for (const line of lines) {
    if (/^(team|tim)\s+/i.test(line)) return line;
    if (/(department|dept|divisi|operasional|operational|fleet)/i.test(line)) return line;
  }
  return "";
}

function extractPersons(text) {
  const sections = extractTeamSections(text);
  if (sections.length > 0) {
    return [...new Set(sections.flatMap((s) => s.persons).filter(Boolean))];
  }
  return [...cleanText(text).matchAll(/\d+\.\s*([^\n]+)/g)]
    .map((m) => cleanPersonName(m[1]))
    .filter(Boolean);
}

function extractDate(text) {
  const match = cleanText(text).match(
    /(\d{1,2}\s*(januari|februari|maret|april|mei|juni|juli|agustus|september|oktober|november|desember)\s*\d{2,4})/i
  );
  return match?.[1] || "";
}

function extractVessel(text) {
  const match = cleanText(text).match(/mv\s+[a-z0-9]+(\s+[a-z0-9]+)?/i);
  return match ? match[0].replace(/posisi.*/i, "").trim() : "";
}

function extractActivity(text) {
  const sections = extractTeamSections(text);
  if (sections.length > 0) {
    const agendaSections = sections
      .filter((s) => s.agendas.length > 0)
      .map((s) => ({ team: s.team, agenda: s.agendas.join("; ") }));
    if (agendaSections.length === 1) return agendaSections[0].agenda;
    if (agendaSections.length > 1) return agendaSections.map((s) => `${s.team}: ${s.agenda}`).join("\n");
  }
  const agendaMatch = cleanText(text).match(/agenda(?:\s+kegiatan)?[:\-]\s*([^\n]+)/i);
  if (agendaMatch) return agendaMatch[1].trim();
  const persiapanMatch = cleanText(text).match(/(persiapan[^\n]+)/i);
  return persiapanMatch ? persiapanMatch[1].trim() : "";
}

function ruleParser(text) {
  const cleaned = cleanText(text);
  const sections = extractTeamSections(text);
  return {
    date: extractDate(cleaned),
    vessel: extractVessel(cleaned),
    company: extractCompany(cleaned),
    persons: extractPersons(cleaned),
    activity: extractActivity(cleaned),
    sections,
  };
}

async function aiParser(text) {
  if (!process.env.OPENROUTER_API_KEY) return null;
  try {
    const response = await axios.post(
      "https://openrouter.ai/api/v1/chat/completions",
      {
        model: "openai/gpt-3.5-turbo",
        messages: [
          {
            role: "system",
            content: `Extract structured JSON from messy WhatsApp report. Return ONLY JSON:
{"date":"","vessel":"","company":"","activity":"","persons":[],"sections":[{"team":"","persons":[],"agendas":[]}]}
Rules: Preserve exact team name. Persons = names only. company = all teams joined by " | ". activity = all agendas, one line per team.`,
          },
          { role: "user", content: text },
        ],
      },
      { headers: { Authorization: `Bearer ${process.env.OPENROUTER_API_KEY}`, "Content-Type": "application/json" } }
    );
    const content = String(response.data?.choices?.[0]?.message?.content || "").replace(/```json|```/g, "").trim();
    return JSON.parse(content);
  } catch (error) {
    console.log("AI parser fallback to rules:", error.message);
    return null;
  }
}

function mergeResult(ruleResult, aiResult) {
  const exactCompany = ruleResult.company;
  const ruleSections = Array.isArray(ruleResult.sections) ? ruleResult.sections : [];
  const aiSections = Array.isArray(aiResult?.sections) ? aiResult.sections : [];
  const sections = ruleSections.length > 0 ? ruleSections : aiSections;
  const flattenedPersons =
    sections.length > 0
      ? [...new Set(sections.flatMap((s) => (Array.isArray(s.persons) ? s.persons : [])).filter(Boolean))]
      : [];
  const sectionAgendas = sections
    .filter((s) => Array.isArray(s.agendas) && s.agendas.length > 0)
    .map((s) => ({ team: s.team, agenda: s.agendas.join("; ") }));
  const activityFromSections =
    sectionAgendas.length === 1
      ? sectionAgendas[0].agenda
      : sectionAgendas.length > 1
        ? sectionAgendas.map((s) => `${s.team}: ${s.agenda}`).join("\n")
        : "";
  return {
    date: aiResult?.date || ruleResult.date || "",
    vessel: aiResult?.vessel || ruleResult.vessel || "",
    company: exactCompany || aiResult?.company || "",
    activity: activityFromSections || aiResult?.activity || ruleResult.activity || "",
    persons:
      flattenedPersons.length > 0
        ? flattenedPersons
        : Array.isArray(aiResult?.persons) && aiResult.persons.length
          ? aiResult.persons
          : ruleResult.persons,
    sections,
  };
}

app.post("/parse", async (req, res) => {
  try {
    const text = cleanText(req.body?.text || "");
    const ruleResult = ruleParser(text);
    const aiResult = await aiParser(text);
    const merged = mergeResult(ruleResult, aiResult);
    res.json({
      date: merged.date || "",
      vessel: merged.vessel || "",
      company: merged.company || "",
      activity: merged.activity || "",
      persons: Array.isArray(merged.persons) ? merged.persons : [],
      sections: Array.isArray(merged.sections) ? merged.sections : [],
    });
  } catch (error) {
    res.status(500).json({ error: error.message || "Failed to parse chat" });
  }
});

app.get("/", (_req, res) => res.send("WA parser ready"));

// ── Schedule / Voyages ──────────────────────────────────────────────────────

const GOOGLE_SHEETS_API_KEY = process.env.GOOGLE_SHEETS_API_KEY || "AIzaSyDOb1SAL7BtGeQUAjmMhAHztEB3eTci8T4";
const GOOGLE_SHEET_ID = process.env.GOOGLE_SHEET_ID || "1ygmsKW6MtSd5CmEjaVu-Fvs0TAHYV9tky059YYB_h18";

function parseSheetDate(value) {
  if (!value) return null;
  const text = String(value).trim();
  if (!text) return null;
  const direct = new Date(text);
  if (!Number.isNaN(direct.getTime())) return direct.toISOString();
  const slashMatch = text.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/);
  if (slashMatch) {
    const [, month, day, year, hour = "0", minute = "0", second = "0"] = slashMatch;
    const normalizedYear = year.length === 2 ? `20${year}` : year;
    const parsed = new Date(Number(normalizedYear), Number(month) - 1, Number(day), Number(hour), Number(minute), Number(second));
    return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
  }
  return null;
}

function getDelayDays(eta, ata) {
  if (!eta || !ata) return 0;
  const diffMs = new Date(ata).getTime() - new Date(eta).getTime();
  return diffMs > 0 ? Number((diffMs / 86400000).toFixed(2)) : 0;
}

function getDurationHours(start, end) {
  if (!start || !end) return 0;
  const diffMs = new Date(end).getTime() - new Date(start).getTime();
  return diffMs > 0 ? Number((diffMs / 3600000).toFixed(2)) : 0;
}

function sanitizeCell(value) {
  return String(value || "").replace(/\s+/g, " ").trim();
}

function extractSheetTitles(metadata) {
  return (metadata?.sheets || [])
    .map((sheet) => sanitizeCell(sheet?.properties?.title))
    .filter(Boolean);
}

function extractVesselName(values, sheetName) {
  const headerCells = values
    .slice(0, 6)
    .flatMap((row) => row || [])
    .map((cell) => sanitizeCell(cell))
    .filter(Boolean);
  return headerCells.find((cell) => /^(mv|mt|km|tk)\.?\s+/i.test(cell)) || sheetName;
}

function isVesselSheet(values) {
  return Boolean(extractVesselName(values, ""));
}

function getDataRows(values, sheetName) {
  const normalizedSheet = sanitizeCell(sheetName).toUpperCase();
  const firstDataIndex = values.findIndex((row) => {
    const c0 = sanitizeCell(row?.[0]);
    const c1 = sanitizeCell(row?.[1]);
    // Data row: col0 looks like "CPT-256" or col1 is a pure integer voyage number
    const c0IsVesselCode = c0.includes("-") && /^[A-Z]+-\d+$/i.test(c0);
    const c0StartsWithSheet = c0.toUpperCase().startsWith(`${normalizedSheet}-`);
    const c1IsVoyageNum = /^\d+$/.test(c1) && c1.length <= 4; // voyage numbers are short
    return c0IsVesselCode || c0StartsWithSheet || c1IsVoyageNum;
  });
  return firstDataIndex >= 0 ? values.slice(firstDataIndex) : values.slice(2);
}

function buildItemId(sheetName, suffix, index) {
  return `${sheetName}-${suffix}-${index + 1}`;
}

function isBunkeringActivity(activity) {
  return /bunker/i.test(sanitizeCell(activity));
}

/**
 * Auto-detect column positions by scanning the header rows just above the data.
 * Strategy: find the "Actual" and "Estimated" group header cells, then read
 * sub-headers (Arrival/Berthed/Departure) relative to those anchor positions.
 * Falls back to hardcoded positions if detection fails.
 */
function detectColumnMap(values, dataStartIdx) {
  const headerRows = values.slice(Math.max(0, dataStartIdx - 4), dataStartIdx);

  // Build a map: colIndex → array of cell texts from all header rows (lowercased)
  const colTexts = {}; // colIndex → joined string of all header labels for that col
  for (const row of headerRows) {
    (row || []).forEach((cell, colIdx) => {
      const label = sanitizeCell(cell).toLowerCase();
      if (label) colTexts[colIdx] = ((colTexts[colIdx] || "") + " " + label).trim();
    });
  }

  const entries = Object.entries(colTexts).map(([k, v]) => [Number(k), v]);

  // Find a col that contains ALL given keywords
  const findAll = (...kws) => {
    const found = entries.find(([, label]) => kws.every((kw) => label.includes(kw)));
    return found ? found[0] : -1;
  };

  // Find first col containing any of the given keywords
  const findAny = (...kws) => {
    for (const kw of kws) {
      const found = entries.find(([, label]) => label.includes(kw));
      if (found) return found[0];
    }
    return -1;
  };

  // Find the "Actual" group anchor — col that has "actual" but not "estimated"
  const actualGroupCol = entries.find(([, l]) => l.includes("actual") && !l.includes("estimated"))?.[0] ?? -1;
  // Find "Estimated" group anchor
  const estGroupCol = entries.find(([, l]) => l.includes("estimated"))?.[0] ?? -1;
  // Find "Formula" col (to skip)
  const formulaCol = findAny("formula");

  // Within the actual group, find arrival/berthed/departure by looking at cols
  // that also have those sub-labels. We look for cols > actualGroupCol && < estGroupCol.
  const inActual = (col) => actualGroupCol >= 0
    ? (col > actualGroupCol && (estGroupCol < 0 || col < estGroupCol) && col !== formulaCol)
    : true;

  const inEst = (col) => estGroupCol >= 0
    ? (col >= estGroupCol && col !== formulaCol && (formulaCol < 0 || col !== formulaCol))
    : false;

  // Actual timestamps: find arrival/berthed/departure cols in the actual group zone
  const allArrival  = entries.filter(([c, l]) => l.includes("arrival")).map(([c]) => c);
  const allBerthed  = entries.filter(([c, l]) => l.includes("berthed")).map(([c]) => c);
  const allDepart   = entries.filter(([c, l]) => l.includes("departure")).map(([c]) => c);

  const ataCol = allArrival.find(inActual) ?? allArrival[0] ?? 5;
  const abCol  = allBerthed.find(inActual) ?? allBerthed[0] ?? 6;
  const atdCol = allDepart.find(inActual)  ?? allDepart[0]  ?? 7;

  const etaCol = allArrival.find(inEst) ?? (allArrival[1] ?? 9);
  const ebCol  = allBerthed.find(inEst) ?? (allBerthed[1] ?? 10);
  const etdCol = allDepart.find(inEst)  ?? (allDepart[1]  ?? 11);

  // Duration cols — come after estimated group
  const afterEst = etdCol + 1;
  const anchorCol  = findAny("anchor")  >= 0 ? findAny("anchor")  : afterEst;
  const portDurCol = findAll("at port") >= 0 ? findAll("at port") : afterEst + 1;
  const sailingCol = findAny("sailing") >= 0 ? findAny("sailing") : afterEst + 2;
  const voyDaysCol = findAll("voyage") >= 0   ? findAll("voyage")  : afterEst + 3;
  const remarksCol = findAny("remarks", "remark", "catatan") >= 0
    ? findAny("remarks", "remark", "catatan")
    : afterEst + 4;

  return {
    ata:              ataCol,
    actualBerthed:    abCol,
    atd:              atdCol,
    eta:              etaCol,
    estimatedBerthed: ebCol,
    etd:              etdCol,
    durationAnchor:   anchorCol,
    durationPort:     portDurCol,
    durationSailing:  sailingCol,
    voyageDays:       voyDaysCol,
    remarks:          remarksCol,
  };
}

function transformSheet(sheetName, values) {
  if (!values || values.length < 3) return [];
  const fullVesselName = extractVesselName(values, sheetName);
  if (!fullVesselName || fullVesselName === sheetName) return [];

  const rows = getDataRows(values, sheetName);

  // Find where data starts so we can scan headers above it
  const normalizedSheet = sanitizeCell(sheetName).toUpperCase();
  const dataStartIdx = values.findIndex((row) => {
    const c0 = sanitizeCell(row?.[0]);
    const c1 = sanitizeCell(row?.[1]);
    return c0.includes("-") || c0.toUpperCase().startsWith(`${normalizedSheet}-`) || /^\d+$/.test(c1);
  });

  // Auto-detect column positions from headers
  const cols = detectColumnMap(values, dataStartIdx >= 0 ? dataStartIdx : 2);

  const parsedRows = rows
    .map((row, index) => {
      if (!row || row.every((cell) => String(cell || "").trim() === "")) return null;

      const rawVessel    = row[0] || sheetName;
      const voyageNumber = row[1] || `V-${index + 1}`;
      const vesselCode   = sanitizeCell(String(rawVessel).split("-")[0]).toUpperCase() || sanitizeCell(sheetName).toUpperCase();
      const port         = row[2] || "";
      const destination  = row[3] || "";
      const activity     = row[4] || "";

      const ata              = parseSheetDate(row[cols.ata]);
      const actualBerthed    = parseSheetDate(row[cols.actualBerthed]);
      const atd              = parseSheetDate(row[cols.atd]);
      const eta              = parseSheetDate(row[cols.eta]);
      const estimatedBerthed = parseSheetDate(row[cols.estimatedBerthed]);
      const etd              = parseSheetDate(row[cols.etd]);

      const durationAnchorHr  = sanitizeCell(row[cols.durationAnchor]  || "");
      const durationPortHr    = sanitizeCell(row[cols.durationPort]    || "");
      const durationSailingHr = sanitizeCell(row[cols.durationSailing] || "");
      const voyageDurationDays = sanitizeCell(row[cols.voyageDays]     || "");
      const remarks            = sanitizeCell(row[cols.remarks]         || "");

      // voyageNumber from col1: could be "256" (pure number) or fallback
      const voyageRaw = sanitizeCell(String(voyageNumber));
      // Accept pure numeric voyage numbers (e.g. "256") or short alphanumeric
      if (!sanitizeCell(port) || !sanitizeCell(activity) || !voyageRaw || !/^\d{1,6}$/.test(voyageRaw)) return null;

      return {
        row_index: index,
        vessel: fullVesselName,
        vessel_code: vesselCode,
        voyage_number: String(voyageNumber).trim(),
        port: String(port).trim(),
        destination: String(destination).trim(),
        activity: String(activity).trim(),
        planned_departure: etd,
        planned_arrival: eta,
        etd, atd, eta, ata,
        actual_berthed: actualBerthed,
        estimated_berthed: estimatedBerthed,
        duration: { anchor: durationAnchorHr, port: durationPortHr, sailing: durationSailingHr },
        voyage_duration_days: voyageDurationDays,
        remarks,
        source_sheet: sheetName,
      };
    })
    .filter(Boolean)
    .sort((l, r) => {
      const ls = new Date(l.ata || l.eta || l.atd || l.etd || 0).getTime();
      const rs = new Date(r.ata || r.eta || r.atd || r.etd || 0).getTime();
      return ls - rs;
    });

  const segments = [];
  const now = Date.now();

  parsedRows.forEach((item, index) => {
    const nextItem = parsedRows[index + 1];
    const hasActualArrival   = Boolean(item.ata);
    const hasActualBerth     = Boolean(item.actual_berthed);
    const hasActualDeparture = Boolean(item.atd);

    const berthedTime   = item.actual_berthed || item.estimated_berthed || null;
    const arrivalTime   = item.ata  || item.eta  || null;
    const departureTime = item.atd  || item.etd  || null;

    // ANCHORED
    if (berthedTime && arrivalTime) {
      const aStartMs = new Date(arrivalTime).getTime();
      const aEndMs   = new Date(berthedTime).getTime();
      if (!Number.isNaN(aStartMs) && !Number.isNaN(aEndMs) && aEndMs > aStartMs) {
        let status;
        if (aEndMs < now && (hasActualArrival || hasActualBerth)) status = "Completed";
        else if (hasActualArrival || hasActualBerth)               status = "Anchored";
        else                                                        status = "Planned";
        segments.push({
          id: buildItemId(sheetName, "anchored", index),
          vessel: item.vessel, vessel_code: item.vessel_code, voyage_number: item.voyage_number,
          port: item.port, destination: nextItem?.port || item.destination,
          activity: "Anchored", planned_departure: item.planned_departure, planned_arrival: item.planned_arrival,
          etd: item.etd, atd: item.atd, eta: item.eta, ata: item.ata, status,
          segment_type: "Anchored", start: arrivalTime, end: berthedTime,
          label: `Anchorage - ${item.port}`,
          delay_days: getDelayDays(item.eta, item.ata), is_delayed: getDelayDays(item.eta, item.ata) > 0,
          segment_duration_hours: getDurationHours(arrivalTime, berthedTime),
          actual_berthed: item.actual_berthed || null, estimated_berthed: item.estimated_berthed || null,
          duration: item.duration, voyage_duration_days: item.voyage_duration_days || "", remarks: item.remarks || "",
          source_sheet: sheetName,
        });
      }
    }

    // PORT CALL
    const pcStart = berthedTime ?? arrivalTime;
    const pcEnd   = departureTime;
    if (pcStart && pcEnd) {
      const pcStartMs = new Date(pcStart).getTime();
      const pcEndMs   = new Date(pcEnd).getTime();
      if (!Number.isNaN(pcStartMs) && !Number.isNaN(pcEndMs) && pcEndMs > pcStartMs) {
        let status;
        if (pcEndMs < now && (hasActualBerth || hasActualDeparture || hasActualArrival)) status = "Completed";
        else if (hasActualBerth || hasActualDeparture || hasActualArrival)               status = "Port Call";
        else                                                                              status = "Planned";
        const rawActivity = sanitizeCell(item.activity);
        const normalisedActivity = /berthing/i.test(rawActivity) ? "Port Call" : rawActivity;
        const isBunker = isBunkeringActivity(normalisedActivity);
        segments.push({
          id: buildItemId(sheetName, "portcall", index),
          vessel: item.vessel, vessel_code: item.vessel_code, voyage_number: item.voyage_number,
          port: item.port, destination: nextItem?.port || item.destination,
          activity: normalisedActivity, planned_departure: item.planned_departure, planned_arrival: item.planned_arrival,
          etd: item.etd, atd: item.atd, eta: item.eta, ata: item.ata, status,
          segment_type: "Port Call", start: pcStart, end: pcEnd,
          label: isBunker ? `Bunkering - ${item.port}` : `Port Call - ${item.port}`,
          delay_days: getDelayDays(item.eta, item.ata), is_delayed: getDelayDays(item.eta, item.ata) > 0,
          segment_duration_hours: getDurationHours(pcStart, pcEnd),
          actual_berthed: item.actual_berthed || null, estimated_berthed: item.estimated_berthed || null,
          duration: item.duration, voyage_duration_days: item.voyage_duration_days || "", remarks: item.remarks || "",
          source_sheet: sheetName,
        });
      }
    }

    // SAILING
    if (!nextItem) return;
    const sailStart = item.atd || item.etd;
    const sailEnd   = nextItem.ata || nextItem.eta;
    if (!sailStart || !sailEnd) return;
    const sailStartMs = new Date(sailStart).getTime();
    const sailEndMs   = new Date(sailEnd).getTime();
    if (Number.isNaN(sailStartMs) || Number.isNaN(sailEndMs) || sailEndMs <= sailStartMs) return;
    let sailStatus;
    if (sailEndMs < now && (item.atd || nextItem.ata))  sailStatus = "Completed";
    else if (item.atd || nextItem.ata)                   sailStatus = "Sailing";
    else                                                  sailStatus = "Planned";
    segments.push({
      id: buildItemId(sheetName, "sailing", index),
      vessel: item.vessel, vessel_code: item.vessel_code, voyage_number: item.voyage_number,
      port: item.port, destination: nextItem.port,
      activity: "Voyage", planned_departure: item.planned_departure, planned_arrival: nextItem.planned_arrival,
      etd: item.etd, atd: item.atd, eta: nextItem.eta, ata: nextItem.ata, status: sailStatus,
      segment_type: "Sailing", start: sailStart, end: sailEnd,
      label: `Voyage - ${nextItem.port}`,
      delay_days: getDelayDays(nextItem.eta, nextItem.ata), is_delayed: getDelayDays(nextItem.eta, nextItem.ata) > 0,
      segment_duration_hours: getDurationHours(sailStart, sailEnd),
      duration: { anchor: "", port: "", sailing: item.duration?.sailing || "" },
      actual_berthed: null, estimated_berthed: null,
      voyage_duration_days: item.voyage_duration_days || "", remarks: item.remarks || "",
      source_sheet: sheetName,
    });
  });

  return segments.sort((l, r) => new Date(l.start).getTime() - new Date(r.start).getTime());
}

// ── Voyages endpoint (calendar) ─────────────────────────────────────────────
app.get("/voyages", async (_req, res) => {
  try {
    const metadataResponse = await axios.get(
      `https://sheets.googleapis.com/v4/spreadsheets/${GOOGLE_SHEET_ID}?fields=sheets.properties.title&key=${GOOGLE_SHEETS_API_KEY}`
    );
    const sheetTitles = extractSheetTitles(metadataResponse.data);
    const responses = await Promise.all(
      sheetTitles.map(async (sheet) => {
        try {
          const response = await axios.get(
            `https://sheets.googleapis.com/v4/spreadsheets/${GOOGLE_SHEET_ID}/values/${encodeURIComponent(sheet)}?key=${GOOGLE_SHEETS_API_KEY}`
          );
          return { sheet, values: response.data.values || [] };
        } catch (error) {
          console.warn(`Skipping sheet ${sheet}:`, error.message);
          return null;
        }
      })
    );
    let allData = [];
    responses.filter((r) => r && isVesselSheet(r.values)).forEach((r) => {
      allData = [...allData, ...transformSheet(r.sheet, r.values)];
    });
    res.json(allData);
  } catch (err) {
    console.error("VOYAGE ERROR:", err.message);
    res.status(500).json({ error: "Failed to fetch sheet data" });
  }
});

// ── Raw sheet data (movement table) ─────────────────────────────────────────
app.get("/sheet-data", async (_req, res) => {
  try {
    const metaRes = await axios.get(
      `https://sheets.googleapis.com/v4/spreadsheets/${GOOGLE_SHEET_ID}?fields=sheets.properties.title&key=${GOOGLE_SHEETS_API_KEY}`
    );
    const titles = extractSheetTitles(metaRes.data);
    const allVessels = [];
    for (const sheet of titles) {
      try {
        const r = await axios.get(
          `https://sheets.googleapis.com/v4/spreadsheets/${GOOGLE_SHEET_ID}/values/${encodeURIComponent(sheet)}?key=${GOOGLE_SHEETS_API_KEY}`
        );
        const values = r.data.values || [];
        if (!isVesselSheet(values)) continue;
        const vesselName = extractVesselName(values, sheet);
        const dataStartIdx = values.findIndex((row) => {
          const c0 = sanitizeCell(row?.[0]);
          const c1 = sanitizeCell(row?.[1]);
          return c0.includes("-") || c0.toUpperCase().startsWith(sanitizeCell(sheet).toUpperCase() + "-") || /^\d+$/.test(c1);
        });
        const headerRows = dataStartIdx > 0 ? values.slice(Math.max(0, dataStartIdx - 2), dataStartIdx) : [];
        const colMap = detectColumnMap(values, dataStartIdx >= 0 ? dataStartIdx : 2);
        const dataRows = (dataStartIdx >= 0 ? values.slice(dataStartIdx) : values.slice(2))
          .filter((row) => row && row.some((c) => String(c || "").trim() !== ""))
          .map((row) => {
            const padded = [...row];
            while (padded.length < 17) padded.push("");
            return padded.map((c) => String(c || "").trim());
          });
        allVessels.push({ vessel: vesselName, sheet, headerRows, colMap, rows: dataRows });
      } catch (e) {
        console.warn(`Skipping sheet ${sheet}:`, e.message);
      }
    }
    res.json(allVessels);
  } catch (err) {
    console.error("SHEET-DATA ERROR:", err.message);
    res.status(500).json({ error: "Failed to fetch sheet data" });
  }
});

// ── Debug: list all sheets with vessel detection info ───────────────────────
app.get("/debug/sheets", async (_req, res) => {
  try {
    const meta = await axios.get(
      `https://sheets.googleapis.com/v4/spreadsheets/${GOOGLE_SHEET_ID}?fields=sheets.properties.title&key=${GOOGLE_SHEETS_API_KEY}`
    );
    const titles = extractSheetTitles(meta.data);
    const results = [];
    for (const sheet of titles) {
      try {
        const r = await axios.get(
          `https://sheets.googleapis.com/v4/spreadsheets/${GOOGLE_SHEET_ID}/values/${encodeURIComponent(sheet)}?key=${GOOGLE_SHEETS_API_KEY}`
        );
        const values = r.data.values || [];
        const vesselName = extractVesselName(values, sheet);
        const isVessel = isVesselSheet(values);
        const headerPreview = values.slice(0, 6).map((row) =>
          (row || []).slice(0, 8).map((c) => String(c || "").trim())
        );
        results.push({ sheet, isVessel, vesselName, headerPreview });
      } catch (e) {
        results.push({ sheet, error: e.message });
      }
    }
    res.json(results);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── Debug: raw column mapping for a specific sheet ──────────────────────────
app.get("/debug/raw", async (req, res) => {
  try {
    const filterVessel = String(req.query.vessel || "").toLowerCase();
    const meta = await axios.get(
      `https://sheets.googleapis.com/v4/spreadsheets/${GOOGLE_SHEET_ID}?fields=sheets.properties.title&key=${GOOGLE_SHEETS_API_KEY}`
    );
    const titles = extractSheetTitles(meta.data);
    const out = [];
    for (const sheet of titles) {
      if (filterVessel && !sheet.toLowerCase().includes(filterVessel)) continue;
      try {
        const r = await axios.get(
          `https://sheets.googleapis.com/v4/spreadsheets/${GOOGLE_SHEET_ID}/values/${encodeURIComponent(sheet)}?key=${GOOGLE_SHEETS_API_KEY}`
        );
        const values = r.data.values || [];
        const dataStartIdx = values.findIndex((row) => {
          const firstCell = sanitizeCell(row?.[0]);
          const secondCell = sanitizeCell(row?.[1]);
          return firstCell.includes("-") || /^\d+$/.test(secondCell);
        });
        const headerRows = values.slice(0, Math.max(dataStartIdx, 0));
        const dataRows = getDataRows(values, sheet).slice(0, 5);
        const mappedData = dataRows.map((row, i) => {
          const obj = { _rowIndex: i };
          (row || []).forEach((val, colIdx) => { obj[`col_${colIdx}`] = val || null; });
          return obj;
        });
        out.push({ sheet, dataStartIdx, headerRows, firstDataRows: mappedData });
      } catch (e) { out.push({ sheet, error: e.message }); }
    }
    res.json(out);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

app.listen(3001, () => {
  console.log("Server running on http://localhost:3001");
});