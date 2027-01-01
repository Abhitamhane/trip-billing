// Turns an RGBA image clockwise by 0, 90, 180 or 270 degrees.
export function rotateImage({ data, width, height }, degrees) {
  if (!degrees) return { data, width, height };
  const outWidth = degrees === 180 ? width : height;
  const outHeight = degrees === 180 ? height : width;
  const output = new Uint8ClampedArray(data.length);
  const source = new Uint32Array(data.buffer, data.byteOffset, width * height);
  const target = new Uint32Array(output.buffer);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const toX = degrees === 90 ? height - 1 - y : degrees === 270 ? y : width - 1 - x;
      const toY = degrees === 90 ? x : degrees === 270 ? width - 1 - x : height - 1 - y;
      target[toY * outWidth + toX] = source[y * width + x];
    }
  }
  return { data: output, width: outWidth, height: outHeight };
}

// Bicubic resize. Canvas smoothing differs between browsers and gave less accurate OCR.
export function resizeImage({ data, width, height }, outWidth) {
  if (outWidth === width) return { data, width, height };
  const outHeight = Math.max(1, Math.round(height * outWidth / width));
  const taps = (size, outSize) => Array.from({ length: outSize }, (_, i) => {
    const position = (i + 0.5) * size / outSize - 0.5;
    const base = Math.floor(position);
    const t = position - base;
    return {
      at: [-1, 0, 1, 2].map(step => Math.min(size - 1, Math.max(0, base + step))),
      weight: [
        ((-t + 2) * t - 1) * t / 2, ((3 * t - 5) * t * t + 2) / 2,
        ((-3 * t + 4) * t + 1) * t / 2, (t - 1) * t * t / 2,
      ],
    };
  });
  const apply = (source, { at, weight }, index) =>
    source[index(at[0])] * weight[0] + source[index(at[1])] * weight[1] +
    source[index(at[2])] * weight[2] + source[index(at[3])] * weight[3];

  const columns = taps(width, outWidth);
  const rows = taps(height, outHeight);
  const wide = new Float32Array(outWidth * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < outWidth; x++) {
      for (let c = 0; c < 4; c++) {
        wide[(y * outWidth + x) * 4 + c] = apply(data, columns[x], from => (y * width + from) * 4 + c);
      }
    }
  }
  const output = new Uint8ClampedArray(outWidth * outHeight * 4);
  for (let y = 0; y < outHeight; y++) {
    for (let x = 0; x < outWidth; x++) {
      for (let c = 0; c < 4; c++) {
        output[(y * outWidth + x) * 4 + c] = apply(wide, rows[y], from => (from * outWidth + x) * 4 + c);
      }
    }
  }
  return { data: output, width: outWidth, height: outHeight };
}

// Cuts out an area and surrounds it with a white margin, which helps OCR.
export function cropImage({ data, width, height }, area, margin = 20) {
  const left = Math.max(0, Math.floor(area.x0));
  const top = Math.max(0, Math.floor(area.y0));
  const right = Math.max(left + 1, Math.min(width, Math.ceil(area.x1)));
  const bottom = Math.max(top + 1, Math.min(height, Math.ceil(area.y1)));
  const outWidth = right - left + margin * 2;
  const outHeight = bottom - top + margin * 2;
  const output = new Uint8ClampedArray(outWidth * outHeight * 4).fill(255);
  for (let y = top; y < bottom; y++) {
    output.set(data.subarray((y * width + left) * 4, (y * width + right) * 4),
      ((y - top + margin) * outWidth + margin) * 4);
  }
  return { data: output, width: outWidth, height: outHeight };
}

// Converts a photo to black text on white and erases table borders, which confuse OCR.
export function cleanTableImage(rgba, width, height) {
  const gray = new Uint8Array(width * height);
  for (let i = 0; i < gray.length; i++) {
    gray[i] = (rgba[i * 4] * 299 + rgba[i * 4 + 1] * 587 + rgba[i * 4 + 2] * 114) / 1000;
  }

  // Compare each pixel with its neighbourhood so shadows and glare do not matter.
  const stride = width + 1;
  const sums = new Float64Array(stride * (height + 1));
  for (let y = 0; y < height; y++) {
    let row = 0;
    for (let x = 0; x < width; x++) {
      row += gray[y * width + x];
      sums[(y + 1) * stride + x + 1] = sums[y * stride + x + 1] + row;
    }
  }
  const radius = Math.max(8, Math.round(width / 100));
  const ink = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    const top = Math.max(0, y - radius);
    const bottom = Math.min(height, y + radius + 1);
    for (let x = 0; x < width; x++) {
      const left = Math.max(0, x - radius);
      const right = Math.min(width, x + radius + 1);
      const total = sums[bottom * stride + right] - sums[top * stride + right] -
        sums[bottom * stride + left] + sums[top * stride + left];
      const mean = total / ((bottom - top) * (right - left));
      if (gray[y * width + x] < mean * 0.85) ink[y * width + x] = 1;
    }
  }

  // Runs longer than any letter stroke are table borders. Looking one pixel to either
  // side keeps a run going when the border is slightly tilted.
  const lines = new Uint8Array(width * height);
  const markRuns = (count, length, indexOf, minRun) => {
    for (let outer = 0; outer < count; outer++) {
      const before = Math.max(0, outer - 1);
      const after = Math.min(count - 1, outer + 1);
      let start = 0;
      for (let inner = 0; inner <= length; inner++) {
        if (inner < length && (ink[indexOf(before, inner)] || ink[indexOf(outer, inner)] ||
          ink[indexOf(after, inner)])) continue;
        if (inner - start >= minRun) {
          for (let i = start; i < inner; i++) lines[indexOf(outer, i)] = 1;
        }
        start = inner + 1;
      }
    }
  };
  markRuns(height, width, (y, x) => y * width + x, Math.max(24, Math.round(width / 40)));
  // Borders between cells can be short, but are still taller than the text.
  markRuns(width, height, (x, y) => y * width + x, Math.max(24, Math.round(width / 64)));

  const output = new Uint8ClampedArray(rgba.length);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      // Also clear the ragged pixel on either side of a removed border.
      const border = lines[i] || (x > 0 && lines[i - 1]) || (x < width - 1 && lines[i + 1]) ||
        (y > 0 && lines[i - width]) || (y < height - 1 && lines[i + width]);
      const value = ink[i] && !border ? 0 : 255;
      output[i * 4] = output[i * 4 + 1] = output[i * 4 + 2] = value;
      output[i * 4 + 3] = 255;
    }
  }
  return output;
}
