import { imageTypes, maxPhotoBytes } from "../../../utils/lib/crm/photos";

// Phone cameras save 5–15 MB photos, but the host rejects uploads over about
// 4.5 MB. A lossless copy would be larger still, so re-save the photo at full
// resolution and near-maximum quality, which looks the same. Only a photo that
// still doesn't fit steps down, never below 2,400 px on the long side.
const EDGES = [4096, 3200, 2400];
const QUALITIES = [0.92, 0.85];

function encode(canvas: HTMLCanvasElement, quality: number) {
  return new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
}

export const fits = (image: Blob) => !!image.size && image.size <= maxPhotoBytes && imageTypes.includes(image.type);

/** The photo itself when it already fits, a smaller JPEG copy, or null if it can't be read or shrunk. */
export async function fitPhoto(image: Blob): Promise<Blob | null> {
  if (fits(image)) return image;
  let bitmap: ImageBitmap;
  try {
    // Apply the camera's rotation, since the re-encoded copy has no EXIF.
    bitmap = await createImageBitmap(image, { imageOrientation: "from-image" });
  } catch {
    return null;
  }
  try {
    const longest = Math.max(bitmap.width, bitmap.height);
    for (const edge of EDGES) {
      const scale = Math.min(1, edge / longest);
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      const context = canvas.getContext("2d");
      if (!context) return null;
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      for (const quality of QUALITIES) {
        const blob = await encode(canvas, quality);
        if (blob && blob.size <= maxPhotoBytes) return blob;
      }
    }
    return null;
  } finally {
    bitmap.close();
  }
}
