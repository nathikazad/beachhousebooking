import { fields, priceFields } from "./scan";

function record(properties: Record<string, unknown>) {
  return { type: "object", properties, required: Object.keys(properties), additionalProperties: false };
}

function answers(group: keyof typeof fields) {
  return Object.fromEntries(Object.keys(fields[group]).map((key) => [key, { $ref: "#/$defs/answer" }]));
}

function rows(group: keyof typeof fields, nested = {}) {
  return { type: "array", items: record({ ...answers(group), ...nested }) };
}

const page = { type: "string", enum: ["read", "unreadable"] };
const answer = record({
  side: { type: "string", enum: ["front", "back"] },
  uncertain: { type: "boolean" },
  raw: { type: "string" },
});

// OpenAI strict output requires every property. Null means no answer,
// while an explicit No is a transcribed cell with its own provenance.
export const openAIFormat = {
  type: "json_schema",
  json_schema: {
    name: "event_intake",
    strict: true,
    schema: {
      ...record({
        pages: record({ front: page, back: page }),
        inquiry: record(answers("inquiry")),
        contacts: rows("contacts"),
        functions: rows("functions", { stays: rows("stays") }),
        quotes: rows("quotes"),
        next_steps: rows("next_steps"),
        progress: rows("progress"),
      }),
      $defs: { answer: { anyOf: [answer, { type: "null" }] } },
    },
  },
};

const answerKeys = new Set(Object.values(fields).flatMap((group) => Object.keys(group)));

// The current paper has unlabelled corner references and service marks.
// The model also confidently read a covered price and a disputed stay tick.
// Hold these fields for staff even if the model reports a clear reading.
const comparisonOnly = new Set([...priceFields, "stay_requested", "form_number", "service_notes"]);

// JSON reviver for this provider only. parseReading still checks the full result.
export function openAIAnswer(key: string, value: unknown) {
  if (value === null && answerKeys.has(key)) return undefined;
  if (
    comparisonOnly.has(key) &&
    value &&
    typeof value === "object" &&
    "uncertain" in value &&
    value.uncertain === false
  ) {
    return { ...value, uncertain: true };
  }
  return value;
}
