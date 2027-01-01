import React, { useEffect, useMemo, useRef, useState } from 'react';
import { DEFAULT_CUSTOMER, EMPTY_TRIP } from './config';
import { amountInWords, buildBillCsv } from './export';
import { scanImage } from './ocr';

const STORAGE_KEY = 'trip-billing-register-v1';

function downloadFile(content, name, type) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = name;
  anchor.click();
  URL.revokeObjectURL(url);
}

export default function App() {
  const [saved] = useState(() => {
    try {
      const data = JSON.parse(localStorage.getItem(STORAGE_KEY));
      return { trips: Array.isArray(data?.trips) ? data.trips : [], customer: data?.customer || DEFAULT_CUSTOMER, error: '' };
    } catch {
      return { trips: [], customer: '', error: 'Saved data could not be restored. Restore a backup before adding trips.' };
    }
  });
  const [trips, setTrips] = useState(saved.trips);
  const [form, setForm] = useState({ ...EMPTY_TRIP });
  const [queue, setQueue] = useState([]);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [ocrText, setOcrText] = useState('');
  const [progress, setProgress] = useState(0);
  const [status, setStatus] = useState(saved.error);
  const [storageError, setStorageError] = useState(Boolean(saved.error));
  const [customer, setCustomer] = useState(saved.customer);
  const [billDate, setBillDate] = useState(new Date().toISOString().slice(0, 10).split('-').reverse().join('-'));
  const [isReadingAll, setIsReadingAll] = useState(false);
  const [previewUrl, setPreviewUrl] = useState('');
  const cameraRef = useRef(null);
  const pendingCount = queue.filter(item => item.status === 'Waiting').length;
  const activeFile = queue[activeIndex]?.file;

  useEffect(() => {
    if (!activeFile) {
      setPreviewUrl('');
      return;
    }
    const url = URL.createObjectURL(activeFile);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [activeFile]);

  useEffect(() => {
    if (storageError) return;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ trips, customer }));
    } catch {
      setStatus('Changes could not be saved in this browser. Download a backup.');
    }
  }, [trips, customer, storageError]);

  const totals = useMemo(() => trips.reduce((sum, trip) => ({
    freight: sum.freight + (Number(trip.freight) || 0),
    advance: sum.advance + (Number(trip.advance) || 0),
    balance: sum.balance + (Number(trip.balance) || 0),
  }), { freight: 0, advance: 0, balance: 0 }), [trips]);

  function updateField(field, value) {
    setForm(previous => {
      const next = { ...previous, [field]: value };
      if (field === 'freight' || field === 'advance') {
        next.balance = next.freight && next.advance !== ''
          ? String(Number((Number(next.freight) - Number(next.advance)).toFixed(2)))
          : '';
      }
      return next;
    });
  }

  function addTrip(event) {
    event?.preventDefault();
    if (!form.thcNumber && !form.vehicleNumber) {
      setStatus('Enter at least a manifest number or vehicle number.');
      return;
    }
    setTrips(previous => [...previous, { ...form }]);
    setForm({ ...EMPTY_TRIP });
    setStatus('Trip added to the register.');
  }

  function removeTrip(index) {
    setTrips(previous => previous.filter((_, tripIndex) => tripIndex !== index));
  }

  async function processFiles(files) {
    const images = Array.from(files).filter(file => file.type.startsWith('image/'));
    if (!images.length) return;
    const items = images.map(file => ({ file, name: file.name, status: 'Waiting', progress: 0 }));
    const firstNewIndex = queue.length;
    setQueue(previous => [...previous, ...items]);
    if (activeIndex < 0) {
      setActiveIndex(firstNewIndex);
      setForm({ ...EMPTY_TRIP });
      setOcrText('');
    }
  }

  function selectPhoto(index) {
    if (index === activeIndex) return;
    if (activeIndex >= 0) {
      setQueue(previous => previous.map((entry, entryIndex) =>
        entryIndex === activeIndex && entry.status !== 'Added' ? { ...entry, fields: form } : entry
      ));
    }
    setActiveIndex(index);
    setForm({ ...EMPTY_TRIP, ...queue[index].fields });
    setOcrText(queue[index].text || '');
    setStatus(queue[index].error || queue[index].warnings?.join('; ') || '');
  }

  async function readAllPhotos() {
    if (!pendingCount || isReadingAll) return;
    setIsReadingAll(true);
    if (activeIndex >= 0 && queue[activeIndex].status !== 'Added') {
      setQueue(previous => previous.map((entry, index) =>
        index === activeIndex ? { ...entry, fields: form } : entry
      ));
    }
    let addedCount = 0;
    let firstReview = null;
    const items = queue.map((item, index) => ({ ...item, index })).filter(item => item.status === 'Waiting');

    for (const [position, item] of items.entries()) {
      const { index } = item;
      setProgress(0);
      setStatus(`Reading ${position + 1} of ${items.length}: ${item.name}`);
      setQueue(previous => previous.map((entry, entryIndex) =>
        entryIndex === index ? { ...entry, status: 'Scanning', progress: 0 } : entry
      ));

      try {
        const result = await scanImage(item.file, value => setProgress(value));
        const trip = { ...EMPTY_TRIP, ...result.fields };
        const complete = result.warnings.length === 0;
        if (complete) {
          setTrips(previous => [...previous, trip]);
          addedCount++;
        } else if (!firstReview) {
          firstReview = { index, ...result, fields: trip };
        }
        setQueue(previous => previous.map((entry, entryIndex) =>
          entryIndex === index
            ? { ...entry, status: complete ? 'Added' : 'Needs review', fields: trip, text: result.text, warnings: result.warnings, progress: 100 }
            : entry
        ));
      } catch (error) {
        const message = `Scan failed for ${item.name}: ${error.message}`;
        if (!firstReview) firstReview = { index, fields: { ...EMPTY_TRIP }, text: '', error: message };
        setQueue(previous => previous.map((entry, entryIndex) =>
          entryIndex === index ? { ...entry, status: 'Failed', error: message } : entry
        ));
      }
    }

    setProgress(100);
    setIsReadingAll(false);
    if (firstReview) {
      setActiveIndex(firstReview.index);
      setForm(firstReview.fields);
      setOcrText(firstReview.text);
      setStatus(`${addedCount} trip(s) added. ${firstReview.error || firstReview.warnings.join('; ')}`);
    } else {
      setActiveIndex(-1);
      setForm({ ...EMPTY_TRIP });
      setOcrText('');
      setStatus(`${addedCount} trip(s) added to the register.`);
    }
  }

  async function scanCurrent() {
    if (activeIndex < 0 || activeIndex >= queue.length || queue[activeIndex].status === 'Added') return;
    const item = queue[activeIndex];
    setIsReadingAll(true);
    setQueue(previous => previous.map((entry, index) => index === activeIndex ? { ...entry, status: 'Scanning' } : entry));
    setProgress(0);
    setStatus(`Reading ${item.name}...`);
    try {
      const result = await scanImage(item.file, value => setProgress(value));
      setOcrText(result.text);
      const fields = { ...EMPTY_TRIP, ...result.fields };
      setForm(fields);
      setQueue(previous => previous.map((entry, index) => index === activeIndex
        ? { ...entry, status: 'Needs review', fields, text: result.text, warnings: result.warnings, error: '', progress: 100 }
        : entry));
      setStatus(result.warnings.length ? result.warnings.join('; ') : 'Review the extracted values before saving.');
    } catch (error) {
      const message = `Scan failed for ${item.name}: ${error.message}`;
      setQueue(previous => previous.map((entry, index) => index === activeIndex ? { ...entry, status: 'Failed', error: message } : entry));
      setStatus(message);
    } finally {
      setIsReadingAll(false);
    }
  }

  function nextPhoto(items = queue) {
    if (items === queue && activeIndex >= 0 && queue[activeIndex].status !== 'Added') {
      items = queue.map((entry, index) => index === activeIndex ? { ...entry, fields: form } : entry);
      setQueue(items);
    }
    const next = items.findIndex((entry, index) => index !== activeIndex && entry.status !== 'Added');
    if (next >= 0) {
      setActiveIndex(next);
      setForm({ ...EMPTY_TRIP, ...items[next].fields });
      setOcrText(items[next].text || '');
      setStatus(items[next].error || items[next].warnings?.join('; ') || '');
    } else {
      setActiveIndex(-1);
      setForm({ ...EMPTY_TRIP });
      setOcrText('');
      setStatus('Photo queue complete.');
    }
  }

  function saveAndNext() {
    if (queue[activeIndex]?.status === 'Added') return;
    if (!form.thcNumber && !form.vehicleNumber) {
      setStatus('Review and enter at least a manifest number or vehicle number.');
      return;
    }
    setTrips(previous => [...previous, { ...form }]);
    const items = queue.map((entry, index) => index === activeIndex ? { ...entry, status: 'Added', fields: form } : entry);
    setQueue(items);
    nextPhoto(items);
  }

  function exportCsv() {
    if (!trips.length) {
      setStatus('Add at least one trip before exporting.');
      return;
    }
    downloadFile(buildBillCsv(trips), 'Bill_Format.csv', 'text/csv;charset=utf-8');
  }

  async function exportPdf() {
    if (!trips.length) {
      setStatus('Add at least one trip before exporting.');
      return;
    }
    try {
      // Loaded on demand so the PDF library does not slow the first page load.
      const { buildBillPdf } = await import('./pdf');
      buildBillPdf(trips, { billDate, customer }).save('Bill.pdf');
    } catch (error) {
      setStatus(`PDF export failed: ${error.message}`);
    }
  }

  function exportBackup() {
    downloadFile(JSON.stringify({ trips, customer }, null, 2), 'trip-billing-backup.json', 'application/json');
  }

  function restoreBackup(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const saved = JSON.parse(reader.result);
        if (!Array.isArray(saved.trips)) throw new Error('Backup is missing the trips list.');
        setTrips(saved.trips);
        setCustomer(saved.customer || DEFAULT_CUSTOMER);
        setStorageError(false);
        setStatus('Backup restored.');
      } catch (error) {
        setStatus(error.message);
      }
    };
    reader.readAsText(file);
  }

  const fields = [
    ['bookingDate', 'Booking Date', 'text', 'DD-MM-YYYY'],
    ['vehicleNumber', 'Vehicle Number', 'text', 'MH14...'],
    ['thcNumber', 'Manifest / THC Number', 'text', 'CKN-...'],
    ['from', 'Manifest From', 'text', 'PUNE HUB'],
    ['to', 'Manifest To', 'text', 'CHAKAN MIDC'],
    ['weight', 'Actual Weight', 'number', '1030'],
    ['articles', 'No. of Articles', 'number', '44'],
    ['freight', 'Freight Amount', 'number', '1600'],
    ['advance', 'Freight Advance', 'number', '0'],
    ['balance', 'Freight Balance', 'number', '1600'],
  ];

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <div className="brand-mark">TB</div>
          <div>
            <h1>Trip Billing Register</h1>
            <p>Manifest entry workspace</p>
          </div>
        </div>
        <div className="header-actions">
          <label className="button secondary">
            Restore
            <input type="file" accept=".json,application/json" disabled={isReadingAll} onChange={event => restoreBackup(event.target.files[0])} hidden />
          </label>
          <button className="button secondary" onClick={exportBackup}>Backup</button>
          <button className="button primary" onClick={exportCsv}>Export CSV</button>
          <button className="button primary" onClick={exportPdf}>Export PDF</button>
        </div>
      </header>

      <main>
        <section className="scan-panel">
          <div className="section-heading">
            <div>
              <span className="eyebrow">1. Capture manifest</span>
              <h2>Scan a trip slip</h2>
            </div>
            {queue.length > 0 && <span className="queue-count">
              {activeIndex >= 0 ? `${activeIndex + 1} / ${queue.length}` : `${queue.length} photos`}
            </span>}
          </div>

          <div className="capture-row">
            <button className="button scan-button" disabled={isReadingAll} onClick={() => cameraRef.current?.click()}>
              <span className="camera-icon" aria-hidden="true">◎</span>
              {queue.length ? 'Add photos' : 'Choose or capture photos'}
            </button>
            <input
              ref={cameraRef}
              type="file"
              accept="image/*"
              capture="environment"
              multiple
              hidden
              disabled={isReadingAll}
              onChange={event => {
                processFiles(event.target.files);
                event.target.value = '';
              }}
            />
            {queue.length > 0 && (
              <>
                <button className="button primary" onClick={readAllPhotos} disabled={isReadingAll || !pendingCount}>
                  {isReadingAll ? 'Reading...' : `Read all (${pendingCount})`}
                </button>
                <button className="button secondary" onClick={scanCurrent} disabled={activeIndex < 0 || isReadingAll || queue[activeIndex]?.status === 'Added'}>Read selected</button>
              </>
            )}
          </div>

          {progress > 0 && progress < 100 && (
            <div className="progress"><span style={{ width: `${progress}%` }} /></div>
          )}

          {queue.length > 0 && (
            <div className="queue">
              {queue.map((item, index) => (
                <button
                  key={`${item.name}-${index}`}
                  className={`queue-item ${index === activeIndex ? 'active' : ''}`}
                  disabled={isReadingAll}
                  onClick={() => selectPhoto(index)}
                >
                  <span>{index + 1}</span>
                  <div><strong>{item.name}</strong><small>{item.status}</small></div>
                </button>
              ))}
            </div>
          )}
        </section>

        <div className="workspace-grid">
          <section className="form-panel">
            <div className="section-heading">
              <div>
                <span className="eyebrow">2. Verify details</span>
                <h2>Trip information</h2>
              </div>
            </div>
            <form onSubmit={addTrip}>
              <div className="fields-grid">
                {fields.map(([field, label, type, placeholder]) => (
                  <label className="field" key={field}>
                    <span>{label}</span>
                    <input
                      type={type}
                      value={form[field]}
                      placeholder={placeholder}
                      disabled={isReadingAll || queue[activeIndex]?.status === 'Added'}
                      onChange={event => updateField(field, event.target.value)}
                    />
                  </label>
                ))}
              </div>
              <div className="route-preview">
                <span>Route</span>
                <strong>{form.from && form.to ? `${form.from} to ${form.to}` : 'Enter origin and destination'}</strong>
              </div>
              <div className="form-actions">
                {queue.length > 0 && activeIndex >= 0 ? (
                  <>
                    <button type="button" className="button secondary" disabled={isReadingAll} onClick={() => nextPhoto()}>Skip</button>
                    <button type="button" className="button primary" disabled={isReadingAll || queue[activeIndex]?.status === 'Added'} onClick={saveAndNext}>Save & next</button>
                  </>
                ) : (
                  <button type="submit" className="button primary" disabled={isReadingAll}>Add to register</button>
                )}
              </div>
            </form>
          </section>

          <aside className="ocr-panel">
            <div className="section-heading">
              <div>
                <span className="eyebrow">OCR output</span>
                <h2>Text read from the slip</h2>
              </div>
            </div>
            {previewUrl && (
              <a className="slip-preview" href={previewUrl} target="_blank" rel="noreferrer">
                <img src={previewUrl} alt={`Selected slip: ${queue[activeIndex]?.name}`} />
                <span>Open photo at full size</span>
              </a>
            )}
            <textarea
              value={ocrText}
              onChange={event => setOcrText(event.target.value)}
              placeholder="Scanned text will appear here..."
            />
            {status && <div className="status" role="status">{status}</div>}
          </aside>
        </div>

        <section className="register-panel">
          <div className="register-heading">
            <div>
              <span className="eyebrow">3. Billing register</span>
              <h2>Trips <span>{trips.length}</span></h2>
            </div>
            <div className="bill-meta">
              <label>Bill date<input value={billDate} onChange={event => setBillDate(event.target.value)} /></label>
              <label>Customer<input value={customer} onChange={event => setCustomer(event.target.value)} placeholder="Customer name" /></label>
            </div>
          </div>

          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Date</th><th>Vehicle Number</th><th>THC Number</th><th>From</th><th>To</th>
                  <th>Weight</th><th>Articles</th><th>Freight</th><th>Advance</th><th>Balance</th><th></th>
                </tr>
              </thead>
              <tbody>
                {trips.map((trip, index) => (
                  <tr key={`${trip.thcNumber}-${index}`}>
                    <td>{trip.bookingDate}</td><td>{trip.vehicleNumber}</td><td>{trip.thcNumber}</td>
                    <td>{trip.from}</td><td>{trip.to}</td><td>{trip.weight}</td><td>{trip.articles}</td>
                    <td>{trip.freight}</td><td>{trip.advance}</td><td className="balance">{trip.balance}</td>
                    <td><button className="remove" onClick={() => removeTrip(index)} aria-label={`Remove trip ${index + 1}`}>×</button></td>
                  </tr>
                ))}
                {!trips.length && (
                  <tr><td colSpan="11" className="empty">No trips added yet</td></tr>
                )}
              </tbody>
            </table>
          </div>

          <div className="totals">
            <div><span>Freight</span><strong>₹ {totals.freight.toLocaleString('en-IN')}</strong></div>
            <div><span>Advance</span><strong>₹ {totals.advance.toLocaleString('en-IN')}</strong></div>
            <div className="grand-total"><span>Balance payable</span><strong>₹ {totals.balance.toLocaleString('en-IN')}</strong></div>
          </div>
          <p className="amount-words">Amount in words: {amountInWords(totals.balance)}</p>
        </section>
      </main>
    </div>
  );
}
