// Barcode scanning: reads a product barcode with the phone camera, then asks Open Food Facts
// (a free, open product database) for the product name, which becomes a normal search.
//
// Android Chrome can read barcodes natively. iPhone Safari cannot, so a small reader
// (ZXing, compiled to WebAssembly) is downloaded the first time it is needed.

const PONYFILL = 'https://cdn.jsdelivr.net/npm/barcode-detector@3.2.3/dist/es/ponyfill.min.js';
const FORMATS = ['ean_13', 'ean_8', 'upc_a', 'upc_e'];

export const canScan = () => !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia);

let detectorPromise = null;
function getDetector() {
  if (!detectorPromise) {
    detectorPromise = (async () => {
      if ('BarcodeDetector' in window) {
        try {
          const supported = await window.BarcodeDetector.getSupportedFormats();
          const formats = FORMATS.filter((f) => supported.includes(f));
          if (formats.length) return new window.BarcodeDetector({ formats });
        } catch { /* fall back to the downloaded reader */ }
      }
      const mod = await import(PONYFILL);
      return new mod.BarcodeDetector({ formats: FORMATS });
    })().catch((e) => { detectorPromise = null; throw e; });
  }
  return detectorPromise;
}

// Shop barcodes end in a check digit; testing it filters out misreads.
function validCode(code) {
  if (!/^\d{8}$|^\d{12,13}$/.test(code)) return false;
  const digits = code.split('').map(Number);
  const check = digits.pop();
  const sum = digits.reverse().reduce((s, d, i) => s + d * (i % 2 === 0 ? 3 : 1), 0);
  return (10 - (sum % 10)) % 10 === check;
}

function cameraError(e) {
  if (e && (e.name === 'NotAllowedError' || e.name === 'SecurityError')) {
    return 'Camera access was blocked. Allow the camera for this app in your phone settings, then try again.';
  }
  if (e && (e.name === 'NotFoundError' || e.name === 'OverconstrainedError')) return 'No camera was found on this device.';
  if (e && e.name === 'NotReadableError') return 'The camera is being used by another app.';
  return 'The camera could not be started.';
}

// Opens the scanner overlay. Resolves with the barcode digits, or null if cancelled.
// Throws an Error with a friendly message if the camera or the reader can't start.
export function scanBarcode(ui) {
  const { overlay, video, status, cancel } = ui;
  return new Promise((resolve, reject) => {
    let stream = null;
    let timer = null;
    let done = false;

    const finish = (value, error) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (stream) stream.getTracks().forEach((t) => t.stop());
      video.srcObject = null;
      overlay.classList.add('hidden');
      cancel.removeEventListener('click', onCancel);
      document.removeEventListener('keydown', onKey);
      if (error) reject(error); else resolve(value);
    };
    const onCancel = () => finish(null);
    const onKey = (e) => { if (e.key === 'Escape') finish(null); };

    cancel.addEventListener('click', onCancel);
    document.addEventListener('keydown', onKey);
    status.textContent = 'Starting the camera…';
    overlay.classList.remove('hidden');

    const detectorReady = getDetector();
    navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
    })
      .then(async (s) => {
        if (done) { s.getTracks().forEach((t) => t.stop()); return; }
        stream = s;
        video.srcObject = s;
        await video.play().catch(() => {});
        status.textContent = 'Loading the barcode reader…';
        let detector;
        try {
          detector = await detectorReady;
        } catch {
          finish(null, new Error('The barcode reader could not be loaded. Check your connection and try again.'));
          return;
        }
        status.textContent = 'Point the camera at the barcode';
        const tick = async () => {
          if (done) return;
          try {
            if (video.readyState >= 2) {
              const found = await detector.detect(video);
              // UPC-E's check digit belongs to its long form, so it is only length-checked.
              const ok = (b) => (b.format === 'upc_e' ? /^\d{6,8}$/.test(b.rawValue) : validCode(b.rawValue));
              const hit = (found.find(ok) || {}).rawValue;
              if (hit) {
                if (navigator.vibrate) navigator.vibrate(80);
                finish(hit);
                return;
              }
            }
          } catch { /* a frame that can't be read; keep trying */ }
          timer = setTimeout(tick, 200);
        };
        tick();
      })
      .catch((e) => finish(null, new Error(cameraError(e))));
  });
}

// Picks a short brand to put before the product name, e.g. "H J Heinz Foods UK Ltd" → "Heinz".
// Returns '' when the name already mentions the brand ("Coca-Cola" + "COCA-COLA SERVICES SA/NV").
function brandPrefix(brands, name) {
  const lower = name.toLowerCase();
  const tidy = (b) => b
    .replace(/\b(ltd|limited|plc|uk|foods?|group|inc|co|company|services|sa|nv|bv|gmbh|sas|llc|h\s*j)\b\.?/gi, ' ')
    .replace(/[\/]+/g, ' ').replace(/\s+/g, ' ').trim();
  const list = String(brands || '').split(',').map(tidy).filter(Boolean);
  if (!list.length) return '';
  if (list.some((b) => lower.includes(b.split(' ')[0].toLowerCase()))) return '';
  return list.sort((a, b) => a.length - b.length)[0];
}

// Looks a barcode up on Open Food Facts. Returns { code, name, query } or null if unknown.
export async function lookupBarcode(code) {
  const url = `https://world.openfoodfacts.org/api/v2/product/${code}.json?fields=product_name,product_name_en,generic_name,brands,quantity`;
  let res;
  try {
    res = await fetch(url, { signal: AbortSignal.timeout ? AbortSignal.timeout(15000) : undefined });
  } catch {
    throw new Error('Could not reach the product database. Check your connection and try again.');
  }
  if (res.status === 404) return null;
  if (res.status === 429) throw new Error('Too many barcode lookups in a row. Wait a minute and try again.');
  if (!res.ok) throw new Error('The product database is not responding right now. Try again in a moment.');
  const data = await res.json().catch(() => null);
  const p = data && data.status === 1 && data.product;
  if (!p) return null;

  const name = (p.product_name_en || p.product_name || p.generic_name || '').trim();
  if (!name) return null;
  const brand = brandPrefix(p.brands, name);
  const query = brand ? `${brand} ${name}` : name;
  const label = [query, p.quantity].filter(Boolean).join(' ');
  return { code, name: label, query: query.replace(/\s+/g, ' ').slice(0, 80) };
}
