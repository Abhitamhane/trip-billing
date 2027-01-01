import React, { useEffect, useMemo, useRef, useState } from 'react';
import { DEFAULT_CUSTOMER, DEFAULT_VEHICLE, EMPTY_TRIP, duplicateMessage, editError, hasThcNumber, settleTrip, sortTrips } from './config';
import { amountInWords, buildBillCsv } from './export';
import { scanImage } from './ocr';
import { runInParallel } from './parallel';
import PhotoViewer from './PhotoViewer';
import { deleteSlip, loadSlip, newSlipId, saveSlip } from './slipStore';

const STORAGE_KEY = 'trip-billing-register-v1';

// The register columns that can be edited, in table order.
const EDIT_COLUMNS = [
  ['bookingDate', 'Date', 'date'],
  ['vehicleNumber', 'Vehicle Number', 'text'],
  ['thcNumber', 'THC Number', 'text'],
  ['from', 'From', 'text'],
  ['to', 'To', 'text'],
  ['weight', 'Weight', 'number'],
  ['articles', 'Articles', 'number'],
  ['freight', 'Freight', 'number'],
];

// Date pickers use YYYY-MM-DD, while slips and bills use DD-MM-YYYY; this converts either way.
const flipDate = date => date.split('-').reverse().join('-');

const isReviewable = item => ['Needs review', 'Duplicate', 'Failed'].includes(item?.status);

const DEFAULT_VEHICLE_NOTE = `Vehicle number not detected, so ${DEFAULT_VEHICLE} was filled in`;

// The slip to show after `from`: one that is ready for review, otherwise any still unread.
function nextSlip(items, from) {
  const others = items.map((_, offset) => (from + 1 + offset) % items.length)
    .filter(index => index !== from && items[index].status !== 'Added');
  return others.find(index => isReviewable(items[index])) ?? others[0] ?? -1;
}

// Each read needs its own OCR engine and large images, so phones with little memory get fewer.
const parallelReads = () => Math.max(1, Math.min(
  navigator.deviceMemory <= 4 ? 2 : 3,
  (navigator.hardwareConcurrency || 2) - 1,
));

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
      return { trips: Array.isArray(data?.trips) ? data.trips.map(settleTrip) : [], customer: data?.customer || DEFAULT_CUSTOMER, error: '' };
    } catch {
      return { trips: [], customer: '', error: 'Saved data could not be restored. Restore a backup before adding trips.' };
    }
  });
  const [trips, setTrips] = useState(saved.trips);
  // The register row being edited: the saved trip and its unsaved values.
  const [editing, setEditing] = useState(null);
  // The register trip whose slip is shown in the OCR panel, and that slip once loaded.
  const [selected, setSelected] = useState(null);
  const [loaded, setLoaded] = useState({});
  const ocrRef = useRef(null);
  // The photo open in the popup. Held separately so a finishing read cannot swap it.
  const [viewing, setViewing] = useState(null);
  const [manualForm, setManualForm] = useState({ ...EMPTY_TRIP });
  const [queue, setQueue] = useState([]);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [progress, setProgress] = useState(0);
  const [status, setStatus] = useState(saved.error);
  const [storageError, setStorageError] = useState(Boolean(saved.error));
  const [customer, setCustomer] = useState(saved.customer);
  // Held as YYYY-MM-DD for the date picker; en-CA formats today's local date that way.
  const [billDate, setBillDate] = useState(() => new Date().toLocaleDateString('en-CA'));
  const [isReadingAll, setIsReadingAll] = useState(false);
  const [previewUrl, setPreviewUrl] = useState('');
  const [isOpening, setIsOpening] = useState(false);
  const busy = isReadingAll || isOpening;
  const cameraRef = useRef(null);
  const uploadRef = useRef(null);
  const pdfRef = useRef(null);
  // Read all runs across many renders, so it checks duplicates against the latest register.
  const tripsRef = useRef(trips);
  tripsRef.current = trips;
  const batchRef = useRef(false);
  // Each slip keeps its own values, so a read finishing in the background cannot overwrite edits.
  const active = queue[activeIndex];
  const form = active ? { ...EMPTY_TRIP, ...active.fields } : manualForm;
  const locked = active?.status === 'Added' || active?.status === 'Scanning' ||
    (isReadingAll && active?.status === 'Waiting');
  const usedDefault = active?.defaultVehicle && form.vehicleNumber === DEFAULT_VEHICLE;
  const slipNote = active?.error ||
    [usedDefault && DEFAULT_VEHICLE_NOTE, ...(active?.warnings || [])].filter(Boolean).join('; ') ||
    (active?.status === 'Scanning' ? 'Still reading this slip...' :
      isReadingAll && active?.status === 'Waiting' ? 'This slip is waiting to be read.' : '');
  const isDuplicate = !locked && hasThcNumber(trips, form.thcNumber);
  const pendingCount = queue.filter(item => item.status === 'Waiting').length;
  // undefined while loading, null when no slip was saved for the trip.
  const selectedSlip = !selected?.slipId ? null : loaded.id === selected.slipId ? loaded.slip : undefined;
  const shownFile = selected ? selectedSlip?.file : active?.file;
  // Added slips are already in the register, so only the rest are listed.
  const listed = queue.map((item, index) => ({ item, index })).filter(({ item }) => item.status !== 'Added');
  const activePosition = listed.findIndex(({ index }) => index === activeIndex);

  useEffect(() => {
    if (!shownFile) {
      setPreviewUrl('');
      return;
    }
    const url = URL.createObjectURL(shownFile);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [shownFile]);

  useEffect(() => {
    const id = selected?.slipId;
    if (!id) return;
    let cancelled = false;
    const show = slip => { if (!cancelled) setLoaded({ id, slip: slip || null }); };
    loadSlip(id).then(show, () => show(null));
    return () => { cancelled = true; };
  }, [selected?.slipId]);

  // Move on to a ready slip when there is nothing to review on the current one.
  useEffect(() => {
    const current = queue[activeIndex];
    const unread = current?.status === 'Waiting' || current?.status === 'Scanning';
    const ready = queue.findIndex(isReviewable);
    if (ready >= 0 && (!current || current.status === 'Added' || (batchRef.current && unread))) {
      setActiveIndex(ready);
    } else if (current?.status === 'Added') {
      setActiveIndex(nextSlip(queue, activeIndex));
    }
  }, [queue]);

  useEffect(() => {
    if (storageError) return;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ trips, customer }));
    } catch {
      setStatus('Changes could not be saved in this browser. Download a backup.');
    }
  }, [trips, customer, storageError]);

  // The register, CSV and PDF all list trips in this order.
  const sortedTrips = useMemo(() => sortTrips(trips), [trips]);

  const totals = useMemo(() => trips.reduce((sum, trip) => ({
    freight: sum.freight + (Number(trip.freight) || 0),
    advance: sum.advance + (Number(trip.advance) || 0),
    balance: sum.balance + (Number(trip.balance) || 0),
  }), { freight: 0, advance: 0, balance: 0 }), [trips]);

  function patchItem(index, changes) {
    setQueue(previous => previous.map((entry, entryIndex) =>
      entryIndex === index ? { ...entry, ...changes } : entry
    ));
  }

  function keepSlip(trip, file, text = '') {
    const slipId = newSlipId();
    saveSlip(slipId, { file, text }).catch(() =>
      setStatus('The trip was added, but its slip photo could not be saved in this browser.'));
    return { ...trip, slipId };
  }

  function reviewTrip(trip) {
    setSelected(trip);
    ocrRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  function updateField(field, value) {
    setSelected(null);
    const apply = fields => settleTrip({ ...EMPTY_TRIP, ...fields, [field]: value });
    if (!active) {
      setManualForm(apply);
      return;
    }
    setQueue(previous => previous.map((entry, index) =>
      index === activeIndex ? { ...entry, fields: apply(entry.fields) } : entry
    ));
  }

  function addTrip(event) {
    event?.preventDefault();
    if (!form.thcNumber && !form.vehicleNumber) {
      setStatus('Enter at least a manifest number or vehicle number.');
      return;
    }
    if (isDuplicate) {
      setStatus(duplicateMessage(form.thcNumber));
      return;
    }
    setTrips(previous => [...previous, { ...form }]);
    setManualForm({ ...EMPTY_TRIP });
    setStatus('Trip added to the register.');
  }

  function removeTrip(target) {
    setTrips(previous => previous.filter(trip => trip !== target));
    if (editing?.original === target) setEditing(null);
    if (selected === target) setSelected(null);
    if (target.slipId) deleteSlip(target.slipId).catch(() => {});
  }

  function editTrip(field, value) {
    setEditing(previous => ({ ...previous, draft: settleTrip({ ...previous.draft, [field]: value }), error: '' }));
  }

  function saveEdit() {
    const { original, draft } = editing;
    const error = editError(trips, original, draft);
    if (error) {
      setEditing({ ...editing, error });
      return;
    }
    setTrips(previous => previous.map(trip => trip === original ? draft : trip));
    if (selected === original) setSelected(draft);
    setEditing(null);
    setStatus('Trip updated.');
  }

  function editKeys(event) {
    if (event.key === 'Enter') {
      event.preventDefault();
      saveEdit();
    } else if (event.key === 'Escape') {
      setEditing(null);
    }
  }

  async function processFiles(files) {
    const selected = Array.from(files);
    if (!selected.length) return;
    const images = [];
    const errors = [];
    setIsOpening(true);
    for (const file of selected) {
      if (file.type.startsWith('image/')) {
        images.push(file);
      } else if (file.type === 'application/pdf' || /\.pdf$/i.test(file.name)) {
        try {
          setStatus(`Opening ${file.name}...`);
          const { pdfToImages } = await import('./pdfSlips');
          images.push(...await pdfToImages(file, (page, total) =>
            setStatus(`Opening ${file.name}: page ${page} of ${total}`)));
        } catch (error) {
          errors.push(`Could not open ${file.name}: ${error.message}`);
        }
      }
    }
    setIsOpening(false);
    setSelected(null);
    setStatus(errors.join('; ') || (images.length ? `${images.length} slip(s) loaded. Click Read all.` : ''));
    if (!images.length) return;
    const items = images.map(file => ({ file, name: file.name, status: 'Waiting', progress: 0 }));
    const firstNewIndex = queue.length;
    setQueue(previous => [...previous, ...items]);
    if (activeIndex < 0) setActiveIndex(firstNewIndex);
  }

  async function readAllPhotos() {
    if (!pendingCount || isReadingAll) return;
    setIsReadingAll(true);
    batchRef.current = true;
    const items = queue.map((item, index) => ({ ...item, index })).filter(item => item.status === 'Waiting');
    const progressByItem = items.map(() => 0);
    const duplicates = [];
    let doneCount = 0;
    let addedCount = 0;
    let reviewCount = 0;
    let defaultCount = 0;
    setProgress(1);
    setStatus(`Reading ${items.length} slip(s). Review each one as soon as it is ready.`);

    await runInParallel(items, parallelReads(), async ({ index, file, name }, position) => {
      patchItem(index, { status: 'Scanning' });
      const report = value => {
        progressByItem[position] = value;
        setProgress(Math.max(1, Math.round(progressByItem.reduce((sum, part) => sum + part, 0) / items.length)));
      };

      try {
        const result = await scanImage(file, report);
        const trip = { ...EMPTY_TRIP, ...result.fields };
        const duplicate = hasThcNumber(tripsRef.current, trip.thcNumber);
        const complete = !duplicate && result.warnings.length === 0;
        if (complete) {
          const added = keepSlip(trip, file, result.text);
          tripsRef.current = [...tripsRef.current, added];
          setTrips(previous => [...previous, added]);
          addedCount++;
          if (result.defaultVehicle) defaultCount++;
        } else {
          reviewCount++;
          if (duplicate) duplicates.push(trip.thcNumber);
        }
        patchItem(index, {
          status: complete ? 'Added' : duplicate ? 'Duplicate' : 'Needs review',
          fields: trip, text: result.text, warnings: result.warnings, defaultVehicle: result.defaultVehicle,
        });
      } catch (error) {
        reviewCount++;
        patchItem(index, { status: 'Failed', error: `Scan failed for ${name}: ${error.message}` });
      }

      report(100);
      doneCount++;
      setStatus(`Read ${doneCount} of ${items.length}: ${addedCount} added, ${reviewCount} held for review.`);
    });

    batchRef.current = false;
    setProgress(100);
    setIsReadingAll(false);
    const held = reviewCount ? ` ${reviewCount} slip(s) held for review.` : '';
    const skipped = duplicates.length ? ` Duplicate THC Number not added: ${duplicates.join(', ')}.` : '';
    const defaulted = defaultCount ? ` ${defaultCount} added with default vehicle number ${DEFAULT_VEHICLE}.` : '';
    setStatus(`${addedCount} trip(s) added.${held}${skipped}${defaulted}`);
  }

  async function scanCurrent() {
    if (!active || active.status === 'Added') return;
    const index = activeIndex;
    setIsReadingAll(true);
    patchItem(index, { status: 'Scanning', warnings: [], error: '' });
    setProgress(1);
    setStatus(`Reading ${active.name}...`);
    try {
      const result = await scanImage(active.file, value => setProgress(value));
      patchItem(index, {
        status: 'Needs review', fields: { ...EMPTY_TRIP, ...result.fields },
        text: result.text, warnings: result.warnings, defaultVehicle: result.defaultVehicle,
      });
      setStatus(result.warnings.length ? '' : 'Review the extracted values before saving.');
    } catch (error) {
      patchItem(index, { status: 'Failed', error: `Scan failed for ${active.name}: ${error.message}` });
      setStatus('');
    } finally {
      setProgress(100);
      setIsReadingAll(false);
    }
  }

  function showNext(items) {
    setSelected(null);
    const next = nextSlip(items, activeIndex);
    setActiveIndex(next);
    if (next < 0 && !isReadingAll) setStatus('Photo queue complete.');
  }

  function saveAndNext() {
    if (locked) return;
    if (!form.thcNumber && !form.vehicleNumber) {
      setStatus('Review and enter at least a manifest number or vehicle number.');
      return;
    }
    if (isDuplicate) {
      setStatus(duplicateMessage(form.thcNumber));
      return;
    }
    const added = keepSlip(form, active.file, active.text);
    tripsRef.current = [...tripsRef.current, added];
    setTrips(previous => [...previous, added]);
    patchItem(activeIndex, { status: 'Added', fields: form });
    showNext(queue.map((entry, index) => index === activeIndex ? { ...entry, status: 'Added' } : entry));
  }

  function exportCsv() {
    if (!trips.length) {
      setStatus('Add at least one trip before exporting.');
      return;
    }
    downloadFile(buildBillCsv(sortedTrips), 'Bill_Format.csv', 'text/csv;charset=utf-8');
  }

  async function exportPdf() {
    if (!trips.length) {
      setStatus('Add at least one trip before exporting.');
      return;
    }
    try {
      // Loaded on demand so the PDF library does not slow the first page load.
      const { buildBillPdf } = await import('./pdf');
      buildBillPdf(sortedTrips, { billDate: flipDate(billDate), customer }).save('Bill.pdf');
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
        setTrips(saved.trips.map(settleTrip));
        setEditing(null);
        setSelected(null);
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
    ['bookingDate', 'Booking Date', 'date'],
    ['vehicleNumber', 'Vehicle Number', 'text', 'MH14...'],
    ['thcNumber', 'Manifest / THC Number', 'text', 'CKN-...'],
    ['from', 'Manifest From', 'text', 'PUNE HUB'],
    ['to', 'Manifest To', 'text', 'CHAKAN MIDC'],
    ['weight', 'Actual Weight', 'number', '1030'],
    ['articles', 'No. of Articles', 'number', '44'],
    ['freight', 'Freight Amount', 'number', '1600'],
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
            {listed.length > 0 && <span className="queue-count">
              {activePosition >= 0 ? `${activePosition + 1} / ${listed.length}` : `${listed.length} photos`}
            </span>}
          </div>

          <div className="capture-row">
            <button className="button scan-button" disabled={busy} onClick={() => cameraRef.current?.click()}>
              <span className="camera-icon" aria-hidden="true">◎</span>
              Take photo
            </button>
            <button className="button secondary" disabled={busy} onClick={() => uploadRef.current?.click()}>
              Upload photos
            </button>
            <button className="button secondary" disabled={busy} onClick={() => pdfRef.current?.click()}>
              {isOpening ? 'Opening...' : 'Add PDF'}
            </button>
            <input
              ref={pdfRef}
              type="file"
              accept=".pdf,application/pdf"
              multiple
              hidden
              disabled={busy}
              onChange={event => {
                processFiles(event.target.files);
                event.target.value = '';
              }}
            />
            {/* No `capture`, so phones offer the gallery and files instead of only the camera. */}
            <input
              ref={uploadRef}
              type="file"
              accept="image/*"
              multiple
              hidden
              disabled={busy}
              onChange={event => {
                processFiles(event.target.files);
                event.target.value = '';
              }}
            />
            <input
              ref={cameraRef}
              type="file"
              accept="image/*"
              capture="environment"
              multiple
              hidden
              disabled={busy}
              onChange={event => {
                processFiles(event.target.files);
                event.target.value = '';
              }}
            />
            {listed.length > 0 && (
              <>
                <button className="button primary" onClick={readAllPhotos} disabled={busy || !pendingCount}>
                  {isReadingAll ? 'Reading...' : `Read all (${pendingCount})`}
                </button>
                <button className="button secondary" onClick={scanCurrent} disabled={!active || busy || active.status === 'Added'}>Read selected</button>
              </>
            )}
          </div>

          {progress > 0 && progress < 100 && (
            <div className="progress"><span style={{ width: `${progress}%` }} /></div>
          )}

          {listed.length > 0 && (
            <div className="queue">
              {listed.map(({ item, index }, position) => (
                <button
                  key={`${item.name}-${index}`}
                  className={`queue-item ${index === activeIndex ? 'active' : ''}`}
                  onClick={() => { setSelected(null); setActiveIndex(index); }}
                >
                  <span>{position + 1}</span>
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
                      value={type === 'date' ? flipDate(form[field]) : form[field]}
                      placeholder={placeholder}
                      disabled={locked}
                      onChange={event => updateField(field, type === 'date' ? flipDate(event.target.value) : event.target.value)}
                    />
                  </label>
                ))}
              </div>
              <div className="route-preview">
                <span>Route</span>
                <strong>{form.from && form.to ? `${form.from} to ${form.to}` : 'Enter origin and destination'}</strong>
              </div>
              {isDuplicate && <div className="form-error" role="alert">{duplicateMessage(form.thcNumber)}</div>}
              <div className="form-actions">
                {active ? (
                  <>
                    <button type="button" className="button secondary" onClick={() => showNext(queue)}>Skip</button>
                    <button type="button" className="button primary" disabled={locked} onClick={saveAndNext}>Save & next</button>
                  </>
                ) : (
                  <button type="submit" className="button primary">Add to register</button>
                )}
              </div>
            </form>
          </section>

          <aside className="ocr-panel" ref={ocrRef}>
            <div className="section-heading">
              <div>
                <span className="eyebrow">OCR output</span>
                <h2>{selected ? `Register: ${selected.thcNumber || selected.vehicleNumber}` : 'Text read from the slip'}</h2>
              </div>
              {selected && <button className="remove" onClick={() => setSelected(null)} aria-label="Close register slip" title="Close">×</button>}
            </div>
            {previewUrl && (
              <button type="button" className={`slip-preview ${selected ? 'reviewing' : ''}`} onClick={() => setViewing(shownFile)}>
                <img src={previewUrl} alt={selected ? `Slip for ${selected.thcNumber}` : `Selected slip: ${active?.name}`} />
                <span>Open photo at full size</span>
              </button>
            )}
            {selected && selectedSlip === null && (
              <div className="status">No slip photo is saved for this trip. It was typed in, added before photos were kept, or scanned in another browser.</div>
            )}
            <textarea
              value={(selected ? selectedSlip?.text : active?.text) || ''}
              readOnly={Boolean(selected) || !active}
              onChange={event => patchItem(activeIndex, { text: event.target.value })}
              placeholder="Scanned text will appear here..."
            />
            {!selected && slipNote && <div className="status">{slipNote}</div>}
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
              <label>Bill date<input type="date" value={billDate} onChange={event => setBillDate(event.target.value)} /></label>
              <label>Customer<input value={customer} onChange={event => setCustomer(event.target.value)} placeholder="Customer name" /></label>
            </div>
          </div>

          {editing?.error && <div className="form-error" role="alert">{editing.error}</div>}

          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Date</th><th>Vehicle Number</th><th>THC Number</th><th>From</th><th>To</th>
                  <th>Weight</th><th>Articles</th><th>Freight</th><th>Advance</th><th>Balance</th><th></th>
                </tr>
              </thead>
              <tbody>
                {sortedTrips.map((trip, index) => editing?.original === trip ? (
                  // A fixed key keeps the cursor in place if slips being read add rows above.
                  <tr key="editing" className="editing-row" onKeyDown={editKeys}>
                    {EDIT_COLUMNS.map(([field, label, type]) => (
                      <td key={field}>
                        <input
                          type={type}
                          aria-label={label}
                          autoFocus={field === 'bookingDate'}
                          value={type === 'date' ? flipDate(editing.draft[field] || '') : editing.draft[field] || ''}
                          onChange={event => editTrip(field, type === 'date' ? flipDate(event.target.value) : event.target.value)}
                        />
                      </td>
                    ))}
                    <td>{editing.draft.advance}</td><td className="balance">{editing.draft.balance}</td>
                    <td className="row-actions">
                      <button className="button primary" onClick={saveEdit}>Save</button>
                      <button className="button secondary" onClick={() => setEditing(null)}>Cancel</button>
                    </td>
                  </tr>
                ) : (
                  <tr
                    key={`${trip.thcNumber}-${index}`}
                    className={selected === trip ? 'trip-row selected' : 'trip-row'}
                    tabIndex={0}
                    title="Show this trip's slip in OCR output"
                    onClick={() => reviewTrip(trip)}
                    onKeyDown={event => { if (event.key === 'Enter' && event.target === event.currentTarget) reviewTrip(trip); }}
                  >
                    <td>{trip.bookingDate}</td><td>{trip.vehicleNumber}</td><td>{trip.thcNumber}</td>
                    <td>{trip.from}</td><td>{trip.to}</td><td>{trip.weight}</td><td>{trip.articles}</td>
                    <td>{trip.freight}</td><td>{trip.advance}</td><td className="balance">{trip.balance}</td>
                    <td className="row-actions" onClick={event => event.stopPropagation()}>
                      <button className="remove" disabled={Boolean(editing)} onClick={() => { setSelected(trip); setEditing({ original: trip, draft: trip, error: '' }); }} aria-label={`Edit trip ${index + 1}`} title="Edit">✎</button>
                      <button className="remove" onClick={() => removeTrip(trip)} aria-label={`Remove trip ${index + 1}`} title="Remove">×</button>
                    </td>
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
      {viewing && <PhotoViewer file={viewing} onClose={() => setViewing(null)} />}
    </div>
  );
}
