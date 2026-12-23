export async function prepareInvoice(file: File) {
  if (
    !["image/png", "image/jpeg", "image/webp"].includes(file.type) ||
    file.size > 16 * 1024 * 1024
  )
    throw new Error("Elegí una foto JPG, PNG o WebP de hasta 16 MB.");
  const image = await createImageBitmap(file);
  try {
    const scale = Math.min(1, 2100 / Math.max(image.width, image.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(image.width * scale));
    canvas.height = Math.max(1, Math.round(image.height * scale));
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    let data = canvas.toDataURL("image/jpeg", 0.88);
    if (data.length > 3350000) data = canvas.toDataURL("image/jpeg", 0.75);
    if (data.length > 3350000)
      throw new Error("Recortá el borde de la foto y volvé a intentar.");
    return data;
  } finally {
    image.close();
  }
}
export async function recognizePhoto(url: string, signal: AbortSignal) {
  const { createWorker, OEM, PSM } = await import("tesseract.js");
  signal.throwIfAborted();
  const base = location.origin + "/ocr-v6";
  const worker = await createWorker("spa", OEM.LSTM_ONLY, {
    workerPath: base + "/worker.min.js",
    corePath: base + "/tesseract-core-lstm.wasm.js",
    langPath: base,
    workerBlobURL: false,
    errorHandler: () => {},
  });
  let started = false;
  const cancel = () => {
    void worker.terminate();
  };
  try {
    signal.throwIfAborted();
    started = true;
    signal.addEventListener("abort", cancel, { once: true });
    await worker.setParameters({
      tessedit_pageseg_mode: PSM.SINGLE_BLOCK,
      preserve_interword_spaces: "1",
    });
    return (await worker.recognize(url)).data.text;
  } finally {
    signal.removeEventListener("abort", cancel);
    if (!signal.aborted || !started) await worker.terminate();
  }
}
