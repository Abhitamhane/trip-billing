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

## Features

- Manual trip entry
- Multi-photo manifest queue
- Browser-based OCR through Tesseract.js
- Automatic freight balance calculation
- Local browser storage
- CSV export using the 11-column `Bill_Format.csv` format
- JSON backup and restore
- Indian-number amount-in-words calculation

OCR runs locally in the browser and does not require an API key. The first scan may need internet access while Tesseract downloads its language and worker assets.

Select multiple photos and choose **Read all**. Trips with all required fields and no OCR warnings are added automatically. Select any photo marked **Needs review** to check its values and OCR text before saving it. The scanner uses the manifest's total articles and weight, not a single consignment row. Retrying or adding photos does not rescan previously added trips.

OCR can misread even complete-looking values. Check the register against the slips before exporting. Photos taken straight-on, with the manifest filling the frame and all text in focus, generally work better. Cropped, blurred, or distorted photos may require manual entry.

Large images are also scanned at a reduced size. Values found in only one scan, or values that disagree, are flagged for review. The extra pass improves some photos but does not guarantee that all fields will be read.

The scanner also enlarges some uncertain route and vehicle readings and, where it can identify the table layout, the total row. An inferred date or a value found by a close-up scan must be checked against the photo; these trips are not added automatically. Missing or unclear totals and amounts must be entered manually.
