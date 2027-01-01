# Trip Billing Register

A local-first React application for adding transport trips manually or from scanned manifest photos.

## Run

```bash
npm install
npm run dev
```

To open it from another phone or laptop on the same Wi-Fi:

```bash
npm run dev -- --host
```

## Start screen

The app opens on three choices:

1. **Trip Billing Register**: the slip scanning and billing flow described below.
2. **Create Invoice**
3. **Create Estimate / Quotation**

Invoices and quotations have transport lines (date, vehicle, from, to, weight, freight), optional GST % and GSTIN, automatic numbers (`INV-001`, `QT-001`), a saved list you can reopen, and PDF download. The total is rounded to whole rupees. They are stored in this browser and included in the register's **Backup** and **Restore**.

## Features

- Manual trip entry
- Multi-photo manifest queue
- Browser-based OCR through Tesseract.js
- PDF of scanned slips (one slip per page): **Add PDF**, then **Read all**; pages that need checking are held for review
- **Read all** reads two or three slips at once, and each one can be reviewed as soon as it is ready
- Added slips leave the photo list, so it shows only the ones still to be handled
- The billing register, CSV and PDF are sorted by booking date, then THC Number
- A THC Number already in the billing register is not added again, and an error is shown
- Edit a saved trip with ✎ in the billing register, then **Save** (or Enter) or **Cancel** (or Escape); a THC Number used by another trip is rejected
- Freight advance is always 0 and the balance always equals the freight, including for saved trips and restored backups
- Local browser storage
- CSV export using the 11-column `Bill_Format.csv` format
- PDF invoice export (`Bill.pdf`) matching the printed invoice layout (Letter, portrait); the business name, contact details, billing address and default customer come from `src/config.js`
- The eye icon on a billing register row opens that trip's slip photo in a popup, fitted to the screen, without leaving your place in the page. **Rotate** turns a sideways photo a quarter turn at a time (the saved photo is not changed). Photos are kept in this browser only; they are not part of the JSON backup
- JSON backup and restore
- Indian-number amount-in-words calculation

OCR runs locally in the browser and does not require an API key. The first scan may need internet access while Tesseract downloads its language and worker assets.

Use **Take photo** to open a phone's camera, or **Upload photos** to pick saved images from the gallery or files. Select multiple photos and choose **Read all**. Trips with all required fields and no OCR warnings are added automatically. Select any photo marked **Needs review** to check its values and OCR text before saving it. The scanner uses the manifest's total articles and weight, not a single consignment row. Retrying or adding photos does not rescan previously added trips. **Remove duplicates** clears, in one click, the scans whose THC Number is already in the register or repeats an earlier scan in the list.

OCR can misread even complete-looking values. Check the register against the slips before exporting. Photos taken straight-on, with the manifest filling the frame and all text in focus, generally work better. Cropped, blurred, or distorted photos may require manual entry.

Sideways and upside-down photos are turned automatically. Table borders are removed before reading, and each value is read several times, including close up. A value that is read only once, disagrees between readings, or needed correction is flagged, and that trip is not added automatically. Missing or unclear values must be entered manually. The exception is the vehicle number: if none can be read, `DEFAULT_VEHICLE` from `src/config.js` (MH14JL9364) is filled in, the app says so, and this alone does not hold the slip for review.
