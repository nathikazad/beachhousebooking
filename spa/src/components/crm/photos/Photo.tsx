import React, { useEffect, useRef } from "react";

export const label = { front: "Front", back: "Back" };

export function Photo({ image, alt }: { image: Blob; alt: string }) {
  const ref = useRef<HTMLImageElement>(null);
  useEffect(() => {
    const el = ref.current!;
    const url = URL.createObjectURL(image);
    el.src = url;
    return () => {
      el.removeAttribute("src");
      URL.revokeObjectURL(url);
    };
  }, [image]);
  // A bearer response or local file must never pass through an image proxy.
  // eslint-disable-next-line @next/next/no-img-element
  return <img ref={ref} alt={alt} />;
}
