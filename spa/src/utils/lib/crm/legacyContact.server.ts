import { CrmInputError } from "./contracts";

// Older tabs can still send this field. Keep its old trim/blank semantics only
// for comparing submission hashes. All other keys go through strict validation.
export function splitLegacyContact(input: unknown) {
  if (!input || typeof input !== "object" || Array.isArray(input) || !("responsibilities" in input))
    return { contact: input, retired: undefined };
  const { responsibilities, ...contact } = input;
  if (responsibilities !== null && typeof responsibilities !== "string")
    throw new CrmInputError("responsibilities");
  return { contact, retired: responsibilities?.trim() || null };
}
