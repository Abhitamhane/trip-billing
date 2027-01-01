// Slip photos are too large for localStorage, so they are kept in IndexedDB.
const DATABASE = 'trip-billing-slips';
const STORE = 'slips';

async function run(mode, action) {
  const db = await new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    return await new Promise((resolve, reject) => {
      const transaction = db.transaction(STORE, mode);
      const request = action(transaction.objectStore(STORE));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onabort = () => reject(transaction.error);
    });
  } finally {
    db.close();
  }
}

// Not crypto.randomUUID, which is missing when a phone opens the app over plain HTTP.
export const newSlipId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;

export const saveSlip = (id, slip) => run('readwrite', store => store.put(slip, id));
export const loadSlip = id => run('readonly', store => store.get(id));
export const deleteSlip = id => run('readwrite', store => store.delete(id));
export const clearSlips = () => run('readwrite', store => store.clear());
