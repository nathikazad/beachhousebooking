// Staff sign in with an Indian or US mobile number. India stays the default.
export const COUNTRIES = {
  IN: {
    name: "India",
    flag: "🇮🇳",
    code: "+91",
    mobile: /^[6-9]\d{9}$/,
    format: (digits: string) => digits.slice(0, 5) + " " + digits.slice(5),
  },
  US: {
    name: "United States",
    flag: "🇺🇸",
    code: "+1",
    // North American numbers: neither the area code nor the exchange starts with 0 or 1.
    mobile: /^[2-9]\d{2}[2-9]\d{6}$/,
    format: (digits: string) => `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}`,
  },
} as const;
export type Country = keyof typeof COUNTRIES;

export function isCountry(value: unknown): value is Country {
  return value === "IN" || value === "US";
}

/** Read typed, pasted or autofilled text. A +91 or +1 prefix picks its country. */
export function readSignInPhone(value: string, country: Country) {
  const compact = value.replace(/[\s().-]/g, "");
  let digits = compact;
  if (compact.startsWith("+91")) [country, digits] = ["IN", compact.slice(3)];
  else if (compact.startsWith("+1")) [country, digits] = ["US", compact.slice(2)];
  else if (country === "US" && /^1\d{10}$/.test(compact)) digits = compact.slice(1);
  const { code, mobile, format } = COUNTRIES[country];
  if (!mobile.test(digits)) {
    // Keep what was typed so nothing is lost, minus a recognised prefix.
    const known = /^\s*\+(91|1)(?=[\s(]|\d)[\s-]*/;
    return { country, phone: null, display: known.test(value) ? value.replace(known, "") : value };
  }
  return { country, phone: code + digits, display: format(digits) };
}
