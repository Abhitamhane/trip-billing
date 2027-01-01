import React, { useEffect, useRef, useState } from 'react';

/** A popup showing a slip photo, fitted to the screen or, after a click, at full size. */
export default function PhotoViewer({ file, onClose }) {
  const dialogRef = useRef(null);
  const [url, setUrl] = useState('');
  const [zoomed, setZoomed] = useState(false);

  useEffect(() => {
    dialogRef.current.showModal();
  }, []);

  useEffect(() => {
    const created = URL.createObjectURL(file);
    setUrl(created);
    return () => URL.revokeObjectURL(created);
  }, [file]);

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
        <button type="button" className="button secondary" onClick={() => setZoomed(!zoomed)}>
          {zoomed ? 'Fit to screen' : 'Full size'}
        </button>
        <button type="button" className="button primary" onClick={close}>Close</button>
      </div>
      <div className="photo-stage">
        {url && <img className={zoomed ? 'zoomed' : ''} src={url} alt="Slip" onClick={() => setZoomed(!zoomed)} />}
      </div>
    </dialog>
  );
}
