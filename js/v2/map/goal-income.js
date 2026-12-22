/**
 * Keep the card's quoted rate separate from the goal star's annual estimate.
 */

/** @typedef {{ city?: string, region?: string, country?: string, raw?: string }} GoalLocation */

const ROLE_BANDS = [
  { test: /\b(dentist|orthodont)\b/i, low: 120000, high: 210000 },
  { test: /\b(dental|hygienist)\b/i, low: 38000, high: 62000 },
  { test: /\b(registered nurse|rn\b|nurse practitioner)\b/i, low: 70000, high: 120000 },
  { test: /\b(nurs|cna|lpn)\b/i, low: 36000, high: 68000 },
  { test: /\b(software|engineer|developer|programmer|coder)\b/i, low: 85000, high: 145000 },
  { test: /\b(data|analyst|scientist)\b/i, low: 65000, high: 115000 },
  { test: /\b(teacher|teaching|educator)\b/i, low: 42000, high: 72000 },
  { test: /\b(truck|cdl|driver)\b/i, low: 42000, high: 78000 },
  { test: /\b(electric|plumber|hvac|carpenter|welder|trade)\b/i, low: 48000, high: 88000 },
  { test: /\b(clean|janitor|custod|housekeep)\b/i, low: 28000, high: 46000 },
  { test: /\b(cook|chef|restaurant|food)\b/i, low: 30000, high: 52000 },
  { test: /\b(retail|cashier|store)\b/i, low: 26000, high: 40000 },
  { test: /\b(sales|account exec)\b/i, low: 45000, high: 95000 },
  { test: /\b(design|ux|ui|product)\b/i, low: 55000, high: 110000 },
  { test: /\b(writer|edit|content)\b/i, low: 38000, high: 72000 },
  { test: /\b(assist|admin|office|reception)\b/i, low: 32000, high: 52000 },
  { test: /\b(business|own|founder|startup)\b/i, low: 35000, high: 90000 }
];

const DEFAULT_BAND = { low: 36000, high: 64000 };

/** Number with optional thousands commas and decimals. */
const MONEY_NUM = String.raw`\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?`;
const CURRENCY = String.raw`(?:\$|£|€|A\$|C\$|NZ\$)`;
/** Dash or the word "to" between amounts. */
const RANGE_SEP = String.raw`(?:[–—-]|\s+to\s+)`;
const UNIT_TOKEN = String.raw`(?:(?:/|per\s*|an?\s+)\s*(?:hours?|hrs?|day|weeks?|wks?|months?|mos?|years?|yrs?)\b|hourly|daily|weekly|monthly|yearly|annually)`;

/**
 * @param {string} role
 * @returns {{ low: number, high: number }}
 */
export function rolePayBand(role) {
  const text = String(role || "");
  const match = ROLE_BANDS.find((entry) => entry.test.test(text));
  return { ...(match || DEFAULT_BAND) };
}

/**
 * @param {GoalLocation | null | undefined} location
 */
export function locationPayContext(location) {
  const blob = [location?.city, location?.region, location?.country, location?.raw]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
  if (/\b(united kingdom|great britain|\buk\b|england|scotland|wales)\b/.test(blob)) {
    return { currency: "£", scale: 0.78, col: cityCol(blob, 1.18) };
  }
  if (/\b(australia|\bau\b)\b/.test(blob)) {
    return { currency: "A$", scale: 1.12, col: cityCol(blob, 1.12) };
  }
  if (/\b(new zealand|\bnz\b)\b/.test(blob)) {
    return { currency: "NZ$", scale: 1.2, col: cityCol(blob, 1.08) };
  }
  if (/\b(canada|\bca\b|ontario|quebec|british columbia)\b/.test(blob)) {
    return { currency: "C$", scale: 1.18, col: cityCol(blob, 1.12) };
  }
  if (/\b(ireland|\bie\b)\b/.test(blob) || /\b(germany|france|spain|italy|netherlands|sweden|norway|denmark|finland|austria|belgium|portugal)\b/.test(blob)) {
    return { currency: "€", scale: 0.92, col: cityCol(blob, 1.1) };
  }
  return { currency: "$", scale: 1, col: cityCol(blob, 1.22) };
}

/**
 * @param {string} blob
 * @param {number} highCol
 */
function cityCol(blob, highCol) {
  if (
    /\b(new york|nyc|san francisco|bay area|seattle|boston|los angeles|washington|dc|london|sydney|toronto|vancouver)\b/.test(
      blob
    )
  ) {
    return highCol;
  }
  return 1;
}

/**
 * @param {number} value
 * @param {string} currency
 */
export function formatPayAmount(value, currency = "$") {
  const rounded = Math.max(1000, Math.round(value / 1000) * 1000);
  const thousands = Math.round(rounded / 1000);
  return `${currency}${thousands}k`;
}

/**
 * @param {number} low
 * @param {number} high
 * @param {string} [currency]
 */
export function formatYearlyIncomeRange(low, high, currency = "$") {
  let a = Number(low);
  let b = Number(high);
  if (!Number.isFinite(a) || !Number.isFinite(b)) {
    a = DEFAULT_BAND.low;
    b = DEFAULT_BAND.high;
  }
  if (a > b) [a, b] = [b, a];
  if (a === b) {
    a = Math.max(1000, a * 0.85);
    b = b * 1.15;
  }
  return `${formatPayAmount(a, currency)}–${formatPayAmount(b, currency)}/yr`;
}

/**
 * @param {number} n
 */
function formatPlainAmount(n) {
  const value = Number.isInteger(n) ? n : Math.round(n * 100) / 100;
  return value.toLocaleString("en-US");
}

/**
 * @param {number} low
 * @param {number} high
 * @param {string} currency
 * @param {string} suffix  e.g. "/hr", "/mo", "/wk", "/yr"
 */
function formatUnitIncomeRange(low, high, currency, suffix) {
  let a = Number(low);
  let b = Number(high);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return "";
  if (a > b) [a, b] = [b, a];
  if (a === b) return `${currency}${formatPlainAmount(a)}${suffix}`;
  return `${currency}${formatPlainAmount(a)}–${currency}${formatPlainAmount(b)}${suffix}`;
}

/**
 * @param {string} token
 * @returns {"hour" | "day" | "month" | "week" | "year" | ""}
 */
function unitFromToken(token) {
  const text = String(token || "");
  if (!text) return "";
  if (/hour|hr/i.test(text)) return "hour";
  if (/day|daily/i.test(text)) return "day";
  if (/mo/i.test(text)) return "month";
  if (/week|wk/i.test(text)) return "week";
  if (/year|yr|annual/i.test(text)) return "year";
  return "";
}

/**
 * Detect pay period from unit markers on the amount (/hr, an hour, per hour, …).
 * Do not treat bare words like "hours" as the pay unit — those are often duration.
 * @param {string} raw
 * @returns {"hour" | "day" | "month" | "week" | "year" | ""}
 */
function detectIncomeUnit(raw) {
  const text = String(raw || "");
  /* Prefer a unit attached to a currency amount / range. */
  const nearMoney = text.match(
    new RegExp(
      `${CURRENCY}\\s*(?:${MONEY_NUM})(?:\\s*(?:k)?\\s*${RANGE_SEP}\\s*${CURRENCY}?\\s*(?:${MONEY_NUM})\\s*(?:k)?)?\\s*(${UNIT_TOKEN})?`,
      "i"
    )
  );
  const fromMoney = unitFromToken(nearMoney?.[1] || "");
  if (fromMoney) return fromMoney;

  return unitFromToken(text.match(new RegExp(UNIT_TOKEN, "i"))?.[0]);
}

/**
 * Prefer currency-marked amounts so "20 hours … $18/hr" keeps $18, not 20.
 * @param {string} raw
 */
function matchPayAmounts(raw) {
  const moneyRange = raw.match(
    new RegExp(
      `(${CURRENCY})\\s*(${MONEY_NUM})\\s*(k)?\\s*${RANGE_SEP}\\s*(${CURRENCY})?\\s*(${MONEY_NUM})\\s*(k)?`,
      "i"
    )
  );
  if (moneyRange) {
    return {
      currency: moneyRange[1] || moneyRange[4] || "$",
      lowRaw: Number(String(moneyRange[2]).replace(/,/g, "")),
      highRaw: Number(String(moneyRange[5]).replace(/,/g, "")),
      lowIsK: Boolean(moneyRange[3]),
      highIsK: Boolean(moneyRange[6])
    };
  }

  const moneySingle = raw.match(new RegExp(`(${CURRENCY})\\s*(${MONEY_NUM})\\s*(k)?`, "i"));
  if (moneySingle) {
    const n = Number(String(moneySingle[2]).replace(/,/g, ""));
    return {
      currency: moneySingle[1] || "$",
      lowRaw: n,
      highRaw: n,
      lowIsK: Boolean(moneySingle[3]),
      highIsK: Boolean(moneySingle[3])
    };
  }

  /* Bare numbers must be attached to a pay unit, not a timeline or hours commitment. */
  const bareRange = raw.match(
    new RegExp(`(${MONEY_NUM})\\s*(k)?\\s*${RANGE_SEP}\\s*(${MONEY_NUM})\\s*(?:(k)\\b|${UNIT_TOKEN})`, "i")
  );
  if (bareRange) {
    return {
      currency: "$",
      lowRaw: Number(String(bareRange[1]).replace(/,/g, "")),
      highRaw: Number(String(bareRange[3]).replace(/,/g, "")),
      lowIsK: Boolean(bareRange[2]),
      highIsK: Boolean(bareRange[4])
    };
  }
  const bare = raw.match(new RegExp(`(${MONEY_NUM})\\s*(k)?\\s*${UNIT_TOKEN}`, "i"));
  if (!bare) return null;
  const n = Number(bare[1].replace(/,/g, ""));
  return { currency: "$", lowRaw: n, highRaw: n, lowIsK: !!bare[2], highIsK: !!bare[2] };
}

function readRate(text) {
  const raw = String(text || "").trim();
  if (!raw || /\b(?:savings?|saved|costs?|expenses?|one[- ]time|unpaid)\b/i.test(raw)) return null;
  const amounts = matchPayAmounts(raw);
  if (!amounts) return null;
  const { currency, lowRaw, highRaw, lowIsK, highIsK } = amounts;
  if (!Number.isFinite(lowRaw) || !Number.isFinite(highRaw) || highRaw <= 0) return null;
  const unit = detectIncomeUnit(raw) || (lowIsK || highIsK || lowRaw >= 10000 ? "year" : "");
  if (!unit) return null;
  const expand = (n, hasK) => (hasK || ((lowIsK || highIsK) && n < 1000) ? n * 1000 : n);
  return { currency, unit, low: expand(lowRaw, lowIsK), high: expand(highRaw, highIsK) };
}

/** Card rates keep their original unit. */
export function readExistingIncomeRange(text) {
  const rate = readRate(text);
  if (!rate) return "";
  const { low, high, currency, unit } = rate;
  if (unit === "year" && low !== high) return formatYearlyIncomeRange(low, high, currency);
  const suffix = { hour: "/hr", day: "/day", week: "/wk", month: "/mo", year: "/yr" };
  return formatUnitIncomeRange(low, high, currency, suffix[unit]);
}

/** Show the work schedule behind an estimate, never a generic salary for a non-pay goal. */
export function annualGoal(role, location) {
  const raw = role?.income || "";
  const rate = readRate(raw);
  if (!rate) {
    if (raw || (role?.ideaType && !/^employment$/i.test(role.ideaType))) return null;
    const band = rolePayBand(`${role?.title || ""} ${role?.label || ""}`);
    if (!band.test) return null;
    const { currency, scale, col } = locationPayContext(location);
    return { amount: formatYearlyIncomeRange(band.low * scale * col, band.high * scale * col, currency), basis: "Role estimate" };
  }
  const { low, high, currency, unit } = rate;
  let factor = { year: 1, month: 12, week: 52 }[unit];
  let basis = "";
  if (unit === "hour" || unit === "day") {
    const hourly = unit === "hour";
    const schedule = hourly ? /(\d+)\s*(?:hours?|hrs?|h)\s*(?:\/|per |a )\s*(?:week|wk)/i
      : /(\d+)\s*days?\s*(?:\/|per |a )\s*(?:week|wk)/i;
    const given = Number(raw.match(schedule)?.[1]);
    const count = given || (hourly ? 40 : 5);
    if (count > (hourly ? 168 : 7)) return null;
    factor = count * 52;
    basis = `${count} ${hourly ? "hr" : "days"}/wk`;
  }
  const format = (value) => {
    const yearly = Math.round(value * factor);
    return yearly < 10000 ? `${currency}${formatPlainAmount(yearly)}` : `${currency}${Math.round(yearly / 100) / 10}k`;
  };
  const a = format(Math.min(low, high));
  const b = format(Math.max(low, high));
  return { amount: `${a === b ? a : `${a}–${b}`}/yr`, basis };
}

export function goalIncomeRange(role, location) {
  return annualGoal(role, location)?.amount || "";
}
