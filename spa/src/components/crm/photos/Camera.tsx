import React, { useContext, useEffect, useRef, useState } from "react";
import { FiCamera, FiImage, FiRefreshCw } from "react-icons/fi";
import { imageTypes, maxPhotoBytes } from "../../../utils/lib/crm/photos";
import { TextAction } from "../ui";
import { ModalVisibility } from "../ui/feedback";
import s from "./photos.module.css";

export function Camera({
  onPhoto,
}: {
  onPhoto: (image: Blob) => string | undefined;
}) {
  const visible = useContext(ModalVisibility);
  const video = useRef<HTMLVideoElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [facing, setFacing] = useState<"environment" | "user">("environment");
  const [attempt, setAttempt] = useState(0);
  const [status, setStatus] = useState<
    "starting" | "ready" | "denied" | "unavailable"
  >("starting");
  const [error, setError] = useState<string>();
  const [taking, setTaking] = useState(false);

  useEffect(() => {
    if (!visible) return;
    let current = true;
    let active: MediaStream | undefined;
    const view = video.current!;
    const stop = (stream: MediaStream) =>
      stream.getTracks().forEach((track) => track.stop());
    function close() {
      if (active) stop(active);
      view.srcObject = null;
    }
    async function open() {
      setTaking(false);
      setStatus("starting");
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: facing },
            width: { ideal: 2560 },
            height: { ideal: 1920 },
          },
          audio: false,
        });
        if (!current) return stop(stream);
        active = stream;
        view.srcObject = stream;
        stream.getVideoTracks()[0]?.addEventListener("ended", () => {
          if (current) setStatus("unavailable");
        });
        await view.play();
        if (current) setStatus("ready");
      } catch (e) {
        if (!current) return;
        close();
        setStatus(
          e &&
            typeof e === "object" &&
            "name" in e &&
            e.name === "NotAllowedError"
            ? "denied"
            : "unavailable",
        );
      }
    }
    void open();
    return () => {
      current = false;
      close();
    };
  }, [visible, facing, attempt]);

  function take() {
    const view = video.current;
    if (taking || !view?.videoWidth || !view.videoHeight) return;
    const stream = view.srcObject;
    const canvas = document.createElement("canvas");
    canvas.width = view.videoWidth;
    canvas.height = view.videoHeight;
    const context = canvas.getContext("2d");
    if (!context)
      return setError("Couldn’t take the photo. Choose a file instead.");
    context.drawImage(view, 0, 0);
    setTaking(true);
    function encode(quality: number) {
      canvas.toBlob(
        (blob) => {
          if (!stream || video.current?.srcObject !== stream) return;
          if (blob && blob.size > maxPhotoBytes && quality > 0.7)
            return encode(quality - 0.15);
          setTaking(false);
          setError(
            blob ? onPhoto(blob) : "Couldn’t take the photo. Please try again.",
          );
        },
        "image/jpeg",
        quality,
      );
    }
    encode(0.95);
  }

  const unavailable = status === "denied" || status === "unavailable";
  return (
    <>
      <div className={s.frame}>
        <video
          ref={video}
          muted
          playsInline
          aria-label="Camera preview"
          hidden={unavailable}
        />
        {unavailable && (
          <div className={s.fallback} role="status">
            <FiCamera aria-hidden />
            <strong>
              {status === "denied"
                ? "Camera access is off"
                : "Camera unavailable"}
            </strong>
            <p>
              {status === "denied"
                ? "Allow camera access in your browser or device settings. "
                : ""}
              Choose a photo or enter the details by hand.
            </p>
            <TextAction onClick={() => setAttempt((n) => n + 1)}>
              Try camera again
            </TextAction>
          </div>
        )}
      </div>
      {error && (
        <p className={s.error} role="alert">
          {error}
        </p>
      )}
      <p className={s.hint}>
        {status === "starting"
          ? "Opening camera…"
          : "Keep all four corners in view."}
      </p>
      <input
        hidden
        ref={input}
        type="file"
        aria-label="Choose photo"
        accept={imageTypes.join(",")}
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) setError(onPhoto(file));
        }}
      />
      <div className={s.controls}>
        <button
          type="button"
          disabled={taking}
          onClick={() => input.current?.click()}
        >
          <FiImage aria-hidden />
          Photos
        </button>
        <button
          type="button"
          disabled={taking || status !== "ready"}
          onClick={take}
        >
          <span className={s.shutter} />
          Take photo
        </button>
        <button
          type="button"
          disabled={taking || status !== "ready"}
          onClick={() => setFacing(facing === "user" ? "environment" : "user")}
        >
          <FiRefreshCw aria-hidden />
          Flip
        </button>
      </div>
    </>
  );
}
