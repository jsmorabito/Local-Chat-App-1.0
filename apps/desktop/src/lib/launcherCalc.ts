// The launcher's calculator: sums, percentages, and unit and currency conversion. It reads the
// text itself (nothing is evaluated as code) and answers only when all of it makes sense.

/** How much of each currency one euro buys. */
export type Rates = Record<string, number>;

// Each unit as a factor of its group's base unit.
const UNITS: Record<string, Record<string, number>> = {
  length: { mm: 0.001, cm: 0.01, m: 1, km: 1000, in: 0.0254, ft: 0.3048, yd: 0.9144, mi: 1609.344 },
  mass: { mg: 0.000001, g: 0.001, kg: 1, oz: 0.028349523125, lb: 0.45359237, st: 6.35029318 },
  volume: {
    ml: 0.001,
    l: 1,
    tsp: 0.00492892159375,
    tbsp: 0.01478676478125,
    cup: 0.2365882365,
    pt: 0.473176473,
    qt: 0.946352946,
    gal: 3.785411784,
  },
  speed: { "m/s": 1, "km/h": 1 / 3.6, mph: 0.44704, kn: 1852 / 3600 },
  data: { b: 1, kb: 1e3, mb: 1e6, gb: 1e9, tb: 1e12 },
  time: { s: 1, min: 60, h: 3600, day: 86400, week: 604800 },
};

const ALIASES: Record<string, string> = {
  inch: "in",
  inches: "in",
  foot: "ft",
  feet: "ft",
  yard: "yd",
  yards: "yd",
  mile: "mi",
  miles: "mi",
  meter: "m",
  meters: "m",
  metre: "m",
  metres: "m",
  kilometers: "km",
  kilometres: "km",
  lbs: "lb",
  pound: "lb",
  pounds: "lb",
  ounce: "oz",
  ounces: "oz",
  grams: "g",
  kilos: "kg",
  liter: "l",
  liters: "l",
  litre: "l",
  litres: "l",
  cups: "cup",
  gallon: "gal",
  gallons: "gal",
  kmh: "km/h",
  kph: "km/h",
  knots: "kn",
  sec: "s",
  seconds: "s",
  mins: "min",
  minutes: "min",
  hr: "h",
  hrs: "h",
  hour: "h",
  hours: "h",
  days: "day",
  weeks: "week",
  celsius: "c",
  fahrenheit: "f",
  kelvin: "k",
  "°c": "c",
  "°f": "f",
};

const CURRENCY_SIGNS: Record<string, string> = { $: "usd", "€": "eur", "£": "gbp", "¥": "jpy" };
const CURRENCY_WORDS: Record<string, string> = {
  dollar: "usd",
  dollars: "usd",
  euro: "eur",
  euros: "eur",
  yen: "jpy",
};
const CURRENCIES = new Set(
  (
    "aud bgn brl cad chf cny czk dkk eur gbp hkd huf idr ils inr isk jpy krw mxn myr nok nzd " +
    "php pln ron sek sgd thb try usd zar"
  ).split(" "),
);

/** The value of a sum such as `2 * (3 + 4)^2` or `18% of 240`, or null if it isn't one. */
export function evaluate(text: string): number | null {
  const source = text
    .replace(/(\d),(?=\d{3}\b)/g, "$1")
    .replace(/\bof\b/gi, "*")
    .replace(/[x×]/g, "*")
    .replace(/÷/g, "/");
  const tokens = source.match(/\d+(\.\d*)?|\.\d+|[-+*/^()%]|\S/g) ?? [];
  let at = 0;
  const bad = () => {
    throw new Error("not a sum");
  };
  function sum(): number {
    let value = product();
    while (tokens[at] === "+" || tokens[at] === "-") {
      const sign = tokens[at++] === "+" ? 1 : -1;
      const start = at;
      let next = product();
      // `200 + 10%` adds a tenth of 200, as a pocket calculator does.
      if (at - start === 2 && tokens[at - 1] === "%") next *= value;
      value += sign * next;
    }
    return value;
  }
  function product(): number {
    let value = power();
    while (tokens[at] === "*" || tokens[at] === "/") {
      if (tokens[at++] === "*") value *= power();
      else value /= power();
    }
    return value;
  }
  function power(): number {
    if (tokens[at] === "-") {
      at++;
      return -power();
    }
    let value = single();
    if (tokens[at] === "%") {
      at++;
      value /= 100;
    }
    if (tokens[at] === "^") {
      at++;
      return value ** power();
    }
    return value;
  }
  function single(): number {
    const token = tokens[at++] ?? bad();
    if (token === "(") {
      const value = sum();
      if (tokens[at++] !== ")") bad();
      return value;
    }
    return /^(\d|\.\d)/.test(token) ? Number(token) : bad();
  }
  try {
    const value = sum();
    return at === tokens.length && Number.isFinite(value) ? value : null;
  } catch {
    return null;
  }
}

function format(value: number): string {
  // Twelve digits hides the noise of binary fractions (0.1 + 0.2).
  // Whole numbers are exact, so they are left alone.
  return String(Number.isSafeInteger(value) ? value : Number(value.toPrecision(12)));
}

function money(value: number): string {
  return value.toFixed(2);
}

interface Conversion {
  amount: number;
  from: string;
  to: string;
}

function unit(word: string): string {
  const lower = word.toLowerCase();
  return ALIASES[lower] ?? CURRENCY_WORDS[lower] ?? CURRENCY_SIGNS[lower] ?? lower;
}

/** `5 km in mi`, `$20 to eur`. */
function conversion(text: string): Conversion | null {
  const match = /^([$€£¥])?\s*(.*?\d[\d.,)%]*)\s*([^\d\s()]*?)\s+(?:in|to)\s+(\S+)$/i.exec(
    text.trim(),
  );
  if (!match) return null;
  const [, sign, sum = "", word = "", target = ""] = match;
  const amount = evaluate(sum);
  let from = unit(sign ?? word);
  let to = unit(target);
  // "Pounds" is money when the other side is money.
  if (/^pounds?$/i.test(word) && CURRENCIES.has(to)) from = "gbp";
  if (/^pounds?$/i.test(target) && CURRENCIES.has(from)) to = "gbp";
  return amount === null || !from ? null : { amount, from, to };
}

/** Whether answering `text` needs the currency rates. */
export function needsRates(text: string): boolean {
  const c = conversion(text);
  return !!c && CURRENCIES.has(c.from) && CURRENCIES.has(c.to);
}

const TEMPERATURES = ["c", "f", "k"];

function temperature({ amount, from, to }: Conversion): number {
  const celsius = from === "f" ? ((amount - 32) * 5) / 9 : from === "k" ? amount - 273.15 : amount;
  return to === "f" ? (celsius * 9) / 5 + 32 : to === "k" ? celsius + 273.15 : celsius;
}

export interface Answer {
  /** What the row shows. */
  label: string;
  /** What Enter copies. */
  copy: string;
}

/** The answer to what is in the box, or null if it isn't a sum or a conversion. */
export function calculate(text: string, rates: Rates | null = null): Answer | null {
  const c = conversion(text);
  if (c) {
    if (TEMPERATURES.includes(c.from) && TEMPERATURES.includes(c.to)) {
      const value = format(temperature(c));
      return { label: `= ${value} °${c.to.toUpperCase()}`, copy: value };
    }
    const group = Object.values(UNITS).find((g) => c.from in g && c.to in g);
    if (group) {
      const value = format((c.amount * group[c.from]!) / group[c.to]!);
      return { label: `= ${value} ${c.to}`, copy: value };
    }
    const from = rates?.[c.from.toUpperCase()];
    const to = rates?.[c.to.toUpperCase()];
    if (from && to) {
      const value = money((c.amount / from) * to);
      return { label: `= ${value} ${c.to.toUpperCase()}`, copy: value };
    }
    return null;
  }
  // A lone number or a date-like word isn't worth a row: it needs an operator.
  if (!/[\d)%]\s*([-+*/^x×÷]|of\b)\s*[\d(.-]|\d%$/i.test(text)) return null;
  // Dates, phone numbers and hex look like sums but aren't.
  const notSum = /^(\d{4}-\d\d-\d\d|\d{1,2}\/\d{1,2}\/\d{2,4}|(\d{3}-)?\d{3}-\d{4})$|\b0x[\da-f]/i;
  if (notSum.test(text.trim())) return null;
  const value = evaluate(text);
  return value === null ? null : { label: `= ${format(value)}`, copy: format(value) };
}
