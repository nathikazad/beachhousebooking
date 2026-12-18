import { expect, it } from "vitest";
import { readSignInPhone } from "./signInPhone";

it.each([
  ["9000000002", "IN", "+919000000002", "90000 00002", "IN"],
  ["+91 90000 00002", "US", "+919000000002", "90000 00002", "IN"],
  ["4155550123", "US", "+14155550123", "(415) 555-0123", "US"],
  ["(415) 555-0123", "US", "+14155550123", "(415) 555-0123", "US"],
  ["1 415 555 0123", "US", "+14155550123", "(415) 555-0123", "US"],
  ["+1 415-555-0123", "IN", "+14155550123", "(415) 555-0123", "US"],
] as const)("reads %s", (value, country, phone, display, picked) => {
  expect(readSignInPhone(value, country)).toEqual({ phone, display, country: picked });
});

it.each([
  ["5000000000", "IN"],
  ["4155550123", "IN"],
  ["9000000002", "US"],
  ["1155550123", "US"],
  ["4151550123", "US"],
  ["+44 9000000002", "IN"],
  ["415555012", "US"],
] as const)("rejects %s for %s", (value, country) => {
  expect(readSignInPhone(value, country).phone).toBeNull();
});
