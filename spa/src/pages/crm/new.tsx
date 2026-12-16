import React from "react";
import { useRouter } from "next/router";
import { useCrmSession } from "../../components/crm/session";
import { Intake } from "../../components/crm/intake/Intake";
import { confirmSave } from "../../components/crm/intake/SaveConfirmation";

export default function NewEventPage() {
  const { client, staff, recheck, listVersion } = useCrmSession();
  const router = useRouter();
  if (!router.isReady) return null;
  return (
    <Intake
      scan={router.query.scan === "1"}
      client={client}
      staff={staff}
      recheck={recheck}
      listVersion={listVersion}
      router={router}
      onCancel={() => void router.replace(router.query.from === "today" ? "/crm" : "/crm/events")}
      onOpen={(id) => void router.replace({ pathname: "/crm/event", query: { id } })}
      onSaved={async (id) => {
        confirmSave(staff.id,id);
        if (!(await router.replace("/crm/events"))) throw Error("Navigation cancelled");
      }}
    />
  );
}
