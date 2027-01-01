import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';

// PDF.js fetches these by name to decode scanned pages, so they cannot be hashed.
const DECODERS = ['jbig2.wasm', 'jbig2_nowasm_fallback.js', 'openjpeg.wasm', 'openjpeg_nowasm_fallback.js'];

export default defineConfig({
  plugins: [{
    name: 'pdf-decoders',
    generateBundle() {
      for (const name of DECODERS) {
        this.emitFile({
          type: 'asset',
          fileName: `pdf-wasm/${name}`,
          source: readFileSync(new URL(`./node_modules/pdfjs-dist/wasm/${name}`, import.meta.url)),
        });
      }
    },
  }],
});
