// A one-page PDF holding one JPEG picture, fitted to an A4 or US Letter page with a margin. No library: a PDF
// can carry a JPEG's bytes as they are (DCTDecode), so the report drawn on a canvas becomes a real PDF file.
const PAGES = { a4: [595.28, 841.89], letter: [612, 792] };
const enc = new TextEncoder();

// The page size most people print on where they are: Letter in the US, Canada and a few others, else A4.
export function pageFor(locale = (typeof navigator !== 'undefined' && navigator.language) || 'en-GB') {
  return /-(US|CA|MX|PH|CL|CO|VE|PR)$/i.test(locale) ? 'letter' : 'a4';
}

// A PDF string: only printable ASCII, with ( ) and \ escaped; anything else becomes ?.
const pdfText = (s) => String(s ?? '').replace(/[^\x20-\x7e]/g, '?').replace(/[\\()]/g, (c) => `\\${c}`);

export function jpegToPdf(jpeg, width, height, { title = 'Drive Condition Report', page = 'a4', margin = 28 } = {}) {
  if (!(jpeg instanceof Uint8Array) || jpeg[0] !== 0xff || jpeg[1] !== 0xd8) throw new Error('Not a JPEG picture.');
  const [pw, ph] = PAGES[page] || PAGES.a4;
  const scale = Math.min((pw - 2 * margin) / width, (ph - 2 * margin) / height);
  const w = width * scale; const h = height * scale;
  const x = (pw - w) / 2; const y = ph - margin - h; // at the top of the page
  const f = (n) => Number(n.toFixed(2));
  const draw = `q ${f(w)} 0 0 ${f(h)} ${f(x)} ${f(y)} cm /Im0 Do Q\n`;
  const parts = [];
  const offsets = [];
  let size = 0;
  const push = (b) => { const bytes = typeof b === 'string' ? enc.encode(b) : b; parts.push(bytes); size += bytes.length; };
  const obj = (n, body) => { offsets[n] = size; push(`${n} 0 obj\n`); for (const b of [].concat(body)) push(b); push('\nendobj\n'); };
  push('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n');
  obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
  obj(2, '<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
  obj(3, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${f(pw)} ${f(ph)}] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>`);
  obj(4, [`<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`, jpeg, '\nendstream']);
  obj(5, `<< /Length ${enc.encode(draw).length} >>\nstream\n${draw}endstream`);
  obj(6, `<< /Title (${pdfText(title)}) /Producer (BmhDrives) >>`);
  const xref = size;
  push(`xref\n0 7\n0000000000 65535 f \n${offsets.slice(1).map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`);
  push(`trailer\n<< /Size 7 /Root 1 0 R /Info 6 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  const out = new Uint8Array(size);
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}
