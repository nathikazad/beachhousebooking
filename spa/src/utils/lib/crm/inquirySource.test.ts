import { expect, it } from "vitest";
import { chooseSource, sourceChoice, sourceLabel, validSource } from "./inquirySource";

it.each([
  ["Google", "other", "Google"],
  ["WhatsApp", "whatsapp", null],
  ["Walk-in", "walk_in", null],
  ["Phone call", "call", null],
  ["Instagram", "other", "Instagram"],
  ["Referral", "other", "Referral"],
] as const)("round trips %s without inventing a second fact", (choice, channel, referral_source) => {
  const value = chooseSource(choice);
  expect(value).toEqual({ channel, referral_source });
  expect(sourceChoice(value)).toBe(choice);
  expect(sourceLabel(value)).toBe(choice);
});

it("distinguishes newly selected Other from a saved channel without details", () => {
  expect(validSource({ channel: "other", referral_source: null })).toBe(true);
  const draft = chooseSource("Other");
  expect(validSource({ ...draft, referral_source: " " })).toBe(false);
  expect(validSource({ ...draft, referral_source: "Expo" })).toBe(true);
  expect(sourceChoice({ ...draft, referral_source: "Google" })).toBe("Other");
});
