import React, { useState } from "react";
import { FiLogOut } from "react-icons/fi";
import { staffLabel } from "../../utils/lib/crm/workspace";
import { useCrmSession } from "./session";
import { IconButton } from "./ui";
import { Modal } from "./ui/feedback";
import s from "./account.module.css";

export function Account() {
  const { staff, avatarUrl, phoneEnding, signOut } = useCrmSession();
  const [open, setOpen] = useState(false);
  const [failed, setFailed] = useState<string>();
  const name = staffLabel(staff.display_name).trim() || "Staff";
  const avatar = (
    <span className={s.avatar} aria-hidden>
      {avatarUrl && avatarUrl !== failed ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img alt="" src={avatarUrl} referrerPolicy="no-referrer" onError={() => setFailed(avatarUrl)} />
      ) : (
        name
          .split(/\s+/)
          .slice(0, 2)
          .map((part) => Array.from(part)[0])
          .join("")
          .toUpperCase()
      )}
    </span>
  );
  const close = () => setOpen(false);
  return (
    <>
      <button
        type="button"
        className={s.trigger}
        aria-label="Account"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={(event) => {
          event.currentTarget.focus({ preventScroll: true });
          setOpen(true);
        }}
      >
        {avatar}
      </button>
      {open && (
        <Modal
          className={s.panel}
          aria-label="Staff account"
          onCancel={(event) => {
            event.preventDefault();
            close();
          }}
          onClick={(event) => {
            if (event.target === event.currentTarget) close();
          }}
        >
          <div className={s.profile}>
            {avatar}
            <div>
              <h2>{name}</h2>
              <p>{phoneEnding ? "+91 •••••• " + phoneEnding : "Staff account"}</p>
            </div>
            <IconButton icon="close" label="Close" onClick={close} />
          </div>
          <div className={s.actions}>
            <button type="button" onClick={signOut}>
              <FiLogOut aria-hidden />
              Sign out
            </button>
          </div>
        </Modal>
      )}
    </>
  );
}
