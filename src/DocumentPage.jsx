import React, { useEffect, useState } from 'react';
import {
  DOC_TYPES, EMPTY_LINE, documentError, documentTotals, loadDocuments, loadGstin, newDocument,
  storeDocuments, storeGstin, usedLines,
} from './documents';
import { amountInWords } from './export';

const LINE_COLUMNS = [
  ['date', 'Date', 'date'],
  ['vehicleNumber', 'Vehicle Number', 'text'],
  ['from', 'From', 'text'],
  ['to', 'To', 'text'],
  ['weight', 'Weight', 'number'],
  ['freight', 'Freight', 'number'],
];

const rupees = value => `₹ ${value.toLocaleString('en-IN')}`;

function readSaved(type) {
  try {
    return { documents: loadDocuments(type), damaged: false };
  } catch {
    return { documents: [], damaged: true };
  }
}

// `documents` is the saved list, used to choose the next number.
const blank = (type, documents) =>
  newDocument(type, documents, { date: new Date().toLocaleDateString('en-CA'), sellerGstin: loadGstin() });

export default function DocumentPage({ type, active }) {
  const { title, headings } = DOC_TYPES[type];
  const [saved, setSaved] = useState(() => readSaved(type));
  const [draft, setDraft] = useState(() => blank(type, saved.documents));
  // The draft as last saved or started, to warn before unsaved changes are thrown away.
  const [clean, setClean] = useState(draft);
  const [message, setMessage] = useState({ text: '', error: false });
  const { documents, damaged } = saved;
  const isSaved = documents.some(entry => entry.id === draft.id);
  const totals = documentTotals(draft);

  // A backup restored on the register page can change the list while this page is hidden.
  useEffect(() => {
    if (active) setSaved(readSaved(type));
  }, [active, type]);

  function change(changes) {
    setDraft(previous => ({ ...previous, ...changes }));
    setMessage({ text: '', error: false });
  }

  function changeLine(index, field, value) {
    change({ lines: draft.lines.map((line, position) => position === index ? { ...line, [field]: value } : line) });
  }

  function open(next) {
    if (draft !== clean && !window.confirm('Discard the unsaved changes?')) return;
    setDraft(next);
    setClean(next);
    setMessage({ text: '', error: false });
  }

  function save() {
    const latest = readSaved(type);
    const error = latest.damaged ? 'Saved data is damaged, so nothing was changed.' : documentError(draft, latest.documents);
    if (error) {
      setMessage({ text: error, error: true });
      return null;
    }
    const lines = usedLines(draft.lines);
    const next = { ...draft, number: draft.number.trim(), lines };
    const rest = latest.documents.filter(entry => entry.id !== next.id);
    const list = latest.documents.length === rest.length
      ? [next, ...rest]
      : latest.documents.map(entry => entry.id === next.id ? next : entry);
    try {
      storeDocuments(type, list);
      storeGstin(next.sellerGstin);
    } catch {
      setMessage({ text: 'Could not save in this browser.', error: true });
      return null;
    }
    setSaved({ documents: list, damaged: false });
    setDraft(next);
    setClean(next);
    setMessage({ text: `${next.heading} ${next.number} saved.`, error: false });
    return next;
  }

  async function download() {
    const next = save();
    if (!next) return;
    try {
      const { buildDocumentPdf } = await import('./documentPdf');
      buildDocumentPdf(next).save(`${next.number.replace(/[^\w-]+/g, '_')}.pdf`);
    } catch (error) {
      setMessage({ text: `PDF export failed: ${error.message}`, error: true });
    }
  }

  function remove(target) {
    if (!window.confirm(`Delete ${target.number}?`)) return;
    const list = readSaved(type).documents.filter(entry => entry.id !== target.id);
    storeDocuments(type, list);
    setSaved({ documents: list, damaged: false });
    if (target.id === draft.id) {
      const next = blank(type, list);
      setDraft(next);
      setClean(next);
    }
  }

  const input = (field, label, inputType = 'text', extra = {}) => (
    <label className="field">
      <span>{label}</span>
      <input type={inputType} value={draft[field]} onChange={event => change({ [field]: event.target.value })} {...extra} />
    </label>
  );

  const area = (field, label, placeholder) => (
    <label className="field wide">
      <span>{label}</span>
      <textarea rows="3" value={draft[field]} placeholder={placeholder} onChange={event => change({ [field]: event.target.value })} />
    </label>
  );

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <div className="brand-mark">TB</div>
          <div>
            <h1>{title}</h1>
            <p>{isSaved ? `Editing ${draft.number}` : 'New'}</p>
          </div>
        </div>
        <div className="header-actions">
          <a className="button secondary" href="#/">Home</a>
          <button className="button secondary" onClick={() => open(blank(type, documents))}>New</button>
          <button className="button primary" onClick={save}>Save</button>
          <button className="button primary" onClick={download}>Download PDF</button>
        </div>
      </header>

      <main>
        {damaged && <div className="form-error" role="alert">Saved data could not be read. Restore a backup from the Trip Billing Register.</div>}
        <section className="register-panel">
          <div className="fields-grid">
            {input('number', 'Number')}
            {input('date', 'Date', 'date')}
            {type === 'estimate' && (
              <>
                <label className="field">
                  <span>Type</span>
                  <select value={draft.heading} onChange={event => change({ heading: event.target.value })}>
                    {headings.map(heading => <option key={heading}>{heading}</option>)}
                  </select>
                </label>
                {input('validUntil', 'Valid until', 'date')}
              </>
            )}
            {input('customerName', 'Customer name')}
            {input('customerGstin', 'Customer GSTIN (optional)')}
            {input('sellerGstin', 'My GSTIN (optional)')}
            {input('gstRate', 'GST % (blank = no GST)', 'number', { min: 0, max: 100 })}
            {area('customerAddress', 'Customer address')}
            {area('notes', 'Notes / terms (optional)', type === 'estimate' ? 'Payment terms, loading charges...' : 'Bank details, payment terms...')}
          </div>

          <div className="table-wrap">
            <table>
              <thead>
                <tr>{LINE_COLUMNS.map(([field, label]) => <th key={field}>{label}</th>)}<th></th></tr>
              </thead>
              <tbody>
                {draft.lines.map((line, index) => (
                  <tr key={index} className="editing-row">
                    {LINE_COLUMNS.map(([field, label, inputType]) => (
                      <td key={field}>
                        <input
                          type={inputType}
                          aria-label={`${label}, line ${index + 1}`}
                          value={line[field]}
                          onChange={event => changeLine(index, field, event.target.value)}
                        />
                      </td>
                    ))}
                    <td className="row-actions">
                      <button className="remove" disabled={draft.lines.length === 1} onClick={() => change({ lines: draft.lines.filter((_, position) => position !== index) })} aria-label={`Remove line ${index + 1}`}>×</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="form-actions">
            <button className="button secondary" onClick={() => change({ lines: [...draft.lines, { ...EMPTY_LINE }] })}>Add line</button>
          </div>

          <div className="totals">
            <div><span>Subtotal</span><strong>{rupees(totals.subtotal)}</strong></div>
            <div><span>GST</span><strong>{rupees(totals.tax)}</strong></div>
            <div className="grand-total"><span>Total</span><strong>{rupees(totals.total)}</strong></div>
          </div>
          <p className="amount-words">Amount in words: {amountInWords(totals.total)}</p>
          {message.text && (
            <div className={message.error ? 'form-error' : 'status'} role={message.error ? 'alert' : 'status'}>{message.text}</div>
          )}
        </section>

        <section className="register-panel">
          <div className="register-heading">
            <h2>Saved <span>{documents.length}</span></h2>
          </div>
          <div className="table-wrap">
            <table className="saved-table">
              <thead><tr><th>Number</th><th>Date</th><th>Customer</th><th>Total</th><th></th></tr></thead>
              <tbody>
                {documents.map(entry => (
                  <tr key={entry.id}>
                    <td>{entry.number}</td>
                    <td>{entry.date.split('-').reverse().join('-')}</td>
                    <td>{entry.customerName}</td>
                    <td>{rupees(documentTotals(entry).total)}</td>
                    <td className="row-actions">
                      <button className="button secondary" onClick={() => open(entry)}>Open</button>
                      <button className="remove" onClick={() => remove(entry)} aria-label={`Delete ${entry.number}`}>×</button>
                    </td>
                  </tr>
                ))}
                {!documents.length && <tr><td colSpan="5" className="empty">Nothing saved yet</td></tr>}
              </tbody>
            </table>
          </div>
        </section>
      </main>
    </div>
  );
}
