import React from "react";
import { useRouter } from "next/router";
import { useCrmSession } from "../../components/crm/session";
import { Intake } from "../../components/crm/intake/Intake";
import { SaveHandoff } from "../../components/crm/intake/handoff";

export default function NewEventPage() {
  const { client, staff, recheck, listVersion } = useCrmSession();
  const router = useRouter();
  const handoff = React.useContext(SaveHandoff);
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
      onSaved={async (id, prompt) => {
        const result = { id, prompt };
        if (handoff) handoff.current = result;
        try {
          if (!(await router.replace({ pathname: "/crm/event", query: { id } }))) throw Error("Navigation cancelled");
        } catch (error) {
          if (handoff?.current === result) handoff.current = undefined;
          throw error;
        }
      }}
    />
  );
}
