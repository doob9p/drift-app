/** A picked photo, shrunk to a JPEG: smaller to send, and its location data stays on the phone. */
const MAX_SIDE = 2048;

export type Photo = { url: string; data: string };

export async function shrinkPhoto(file: File): Promise<Photo> {
  const source = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = source;
    await img.decode();
    const scale = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(img.naturalWidth * scale);
    canvas.height = Math.round(img.naturalHeight * scale);
    const ctx = canvas.getContext("2d")!;
    // JPEG has no transparency; without this a screenshot's clear parts turn black.
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const url = canvas.toDataURL("image/jpeg", 0.85);
    return { url, data: url.slice(url.indexOf(",") + 1) };
  } finally {
    URL.revokeObjectURL(source);
  }
}
