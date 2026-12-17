import React, { useEffect, useState } from "react";
import s from "./photos.module.css";

export const label = { front: "Front", back: "Back" };

export function Photo({ image, alt }: { image: Blob; alt: string }) {
  const [source, setSource] = useState<{ image: Blob; url: string }>();
  useEffect(() => {
    const url = URL.createObjectURL(image);
    setSource({ image, url });
    return () => URL.revokeObjectURL(url);
  }, [image]);
  // Never carry a previous side's preview or decode result over to a new blob.
  if (source?.image !== image) return null;
  return <Preview key={source.url} url={source.url} alt={alt} />;
}

function Preview({ url, alt }: { url: string; alt: string }) {
  const [status, setStatus] = useState<"loading" | "visible" | "unavailable">("loading");
  // The browser can fail to decode an original the server accepts. Thumbnails
  // already have a text label on the button that opens the original.
  if (status === "unavailable") {
    return alt ? <p className={s.fallback} role="status">Preview unavailable on this device.</p> : null;
  }
  // A bearer response or local file must never pass through an image proxy.
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={url}
      alt={alt}
      hidden={status !== "visible"}
      onLoad={() => setStatus("visible")}
      onError={() => setStatus("unavailable")}
    />
  );
}
