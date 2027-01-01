import React, { useEffect, useState } from 'react';
import App from './App';
import DocumentPage from './DocumentPage';
import { BILL_HEADER } from './config';

const PAGES = [
  ['#/trips', 'Trip Billing Register', 'Scan trip slips and export the bill.'],
  ['#/invoice', 'Create Invoice', 'Make an invoice and download it as a PDF.'],
  ['#/estimate', 'Create Estimate / Quotation', 'Quote freight to a customer as a PDF.'],
];

function Home() {
  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <div className="brand-mark">TB</div>
          <div>
            <h1>{BILL_HEADER}</h1>
            <p>What would you like to do?</p>
          </div>
        </div>
      </header>
      <main>
        <nav className="home-cards">
          {PAGES.map(([href, title, text]) => (
            <a key={href} href={href}><strong>{title}</strong><span>{text}</span></a>
          ))}
        </nav>
      </main>
    </div>
  );
}

// Pages are chosen by the address, so Back works and static hosting needs no setup.
const currentPage = () => PAGES.some(([href]) => href === window.location.hash) ? window.location.hash : '';

export default function Root() {
  const [page, setPage] = useState(currentPage);
  const [opened, setOpened] = useState(() => [page]);

  useEffect(() => {
    const follow = () => {
      const next = currentPage();
      setPage(next);
      setOpened(previous => previous.includes(next) ? previous : [...previous, next]);
      window.scrollTo(0, 0);
    };
    window.addEventListener('hashchange', follow);
    return () => window.removeEventListener('hashchange', follow);
  }, []);

  // Opened pages stay mounted, so slips being read and unsaved entries survive a visit elsewhere.
  return (
    <>
      {page === '' && <Home />}
      {opened.includes('#/trips') && <div hidden={page !== '#/trips'}><App /></div>}
      {opened.includes('#/invoice') && <div hidden={page !== '#/invoice'}><DocumentPage type="invoice" active={page === '#/invoice'} /></div>}
      {opened.includes('#/estimate') && <div hidden={page !== '#/estimate'}><DocumentPage type="estimate" active={page === '#/estimate'} /></div>}
    </>
  );
}
