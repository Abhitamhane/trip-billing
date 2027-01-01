// The legacy build also runs on older phone browsers.
import { GlobalWorkerOptions, OPS, getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';

GlobalWorkerOptions.workerSrc = workerUrl;

// Image decoders for scanned pages; vite.config.js copies them into the build.
const wasmUrl = import.meta.env.DEV
  ? '/node_modules/pdfjs-dist/wasm/'
  : new URL(`${import.meta.env.BASE_URL}pdf-wasm/`, window.location.href).href;

// Enlarging a scan while rendering it causes misreads, so keep the resolution of the image on the page.
async function longSide(page) {
  const { fnArray, argsArray } = await page.getOperatorList();
  const sizes = fnArray.flatMap((operator, index) => {
    if (operator === OPS.paintImageXObject) return [Math.max(argsArray[index][1], argsArray[index][2])];
    if (operator === OPS.paintImageMaskXObject) return [Math.max(argsArray[index][0].width, argsArray[index][0].height)];
    return [];
  });
  // Pages without images are typed PDFs, which stay sharp at any size.
  return sizes.length ? Math.min(3200, Math.max(1600, ...sizes)) : 2400;
}

/** Turns each page of a PDF into a JPEG file that is read like a slip photo. */
export async function pdfToImages(file, onPage = () => {}) {
  const task = getDocument({ data: await file.arrayBuffer(), wasmUrl });
  try {
    const pdf = await task.promise;
    const images = [];
    for (let number = 1; number <= pdf.numPages; number++) {
      onPage(number, pdf.numPages);
      const page = await pdf.getPage(number);
      const size = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: await longSide(page) / Math.max(size.width, size.height) });
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(viewport.width);
      canvas.height = Math.round(viewport.height);
      await page.render({ canvas, viewport }).promise;
      const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.92));
      if (!blob) throw new Error(`Unable to prepare page ${number}`);
      images.push(new File([blob], `${file.name} - page ${number}.jpg`, { type: 'image/jpeg' }));
      page.cleanup();
    }
    return images;
  } finally {
    await task.destroy();
  }
}
