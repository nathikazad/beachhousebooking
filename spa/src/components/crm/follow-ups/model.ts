import type { CrmRows } from "../../../utils/lib/crm/database.types";
import type { useCrmSession } from "../session";

export type Staff = CrmRows["crm_staff"];
export type Session = Pick<ReturnType<typeof useCrmSession>, "client" | "staff" | "recheck" | "listVersion">;
