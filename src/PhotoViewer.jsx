import React, { useEffect, useRef, useState } from 'react';

// Redraws the photo turned clockwise, so that fit and full size work the same as unturned.
async function turnPhoto(file, degrees) {
  const bitmap = await createImageBitmap(file);
  // Some phones cannot draw a canvas much larger than this.
  const scale = Math.min(1, 4096 / Math.max(bitmap.width, bitmap.height));
  const width = Math.round(bitmap.width * scale);
  const height = Math.round(bitmap.height * scale);
  const canvas = document.createElement('canvas');
  canvas.width = degrees === 180 ? width : height;
  canvas.height = degrees === 180 ? height : width;
  const context = canvas.getContext('2d');
  context.translate(canvas.width / 2, canvas.height / 2);
  context.rotate(degrees * Math.PI / 180);
  context.drawImage(bitmap, -width / 2, -height / 2, width, height);
  bitmap.close();
  return new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.92));
}

/** A popup showing a slip photo, fitted to the screen or, after a click, at full size. */
export default function PhotoViewer({ file, onClose }) {
  const dialogRef = useRef(null);
  const [url, setUrl] = useState('');
  const [zoomed, setZoomed] = useState(false);
  const [turn, setTurn] = useState(0);

  useEffect(() => {
    dialogRef.current.showModal();
  }, []);

  useEffect(() => {
    if (!file) return;
    let cancelled = false;
    let created = '';
    const show = blob => {
      if (cancelled) return;
      created = URL.createObjectURL(blob);
      setUrl(created);
    };
    if (turn) turnPhoto(file, turn).then(show, () => show(file));
    else show(file);
    return () => {
      cancelled = true;
      if (created) URL.revokeObjectURL(created);
    };
  }, [file, turn]);

  const close = () => dialogRef.current.close();

  return (
    <dialog
      ref={dialogRef}
      className="photo-viewer"
      aria-label="Slip photo"
      onClose={onClose}
      onClick={event => { if (event.target === event.currentTarget) close(); }}
    >
      <div className="photo-viewer-bar">
        {file && (
          <>
            <button type="button" className="button secondary" onClick={() => setTurn((turn + 90) % 360)}>Rotate</button>
            <button type="button" className="button secondary" onClick={() => setZoomed(!zoomed)}>
              {zoomed ? 'Fit to screen' : 'Full size'}
            </button>
          </>
        )}
        <button type="button" className="button primary" onClick={close}>Close</button>
      </div>
      <div className="photo-stage">
        {url && <img className={zoomed ? 'zoomed' : ''} src={url} alt="Slip" onClick={() => setZoomed(!zoomed)} />}
        {!file && <p className="photo-missing">No slip photo is saved for this trip. It was typed in, added before photos were kept, or scanned in another browser.</p>}
      </div>
    </dialog>
  );
}
