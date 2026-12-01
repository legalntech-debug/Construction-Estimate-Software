/**
 * Real PDF digital signature (CMS / PKCS#7 detached, "adbe.pkcs7.detached") — NO external packages.
 *
 * Adobe Acrobat / Reader (and any PDF reader that checks signatures) shows
 *   - "Signed by <certificate name>", the certificate details (click the signature),
 *   - whether the document was modified after signing.
 * The signature is added as an *incremental update* to an ordinary single-page PDF made by jsPDF,
 * so the page itself is not changed — only a signature field is appended.
 *
 * SERVER ONLY (uses node:crypto and the private key).
 */
import crypto from "node:crypto";

// ───────────────────────── minimal DER writer / reader ─────────────────────────

const lenBytes = (n: number): Buffer => {
  if (n < 0x80) return Buffer.from([n]);
  const out: number[] = [];
  let v = n;
  while (v > 0) {
    out.unshift(v & 0xff);
    v = Math.floor(v / 256);
  }
  return Buffer.from([0x80 | out.length, ...out]);
};
const tlv = (tag: number, ...parts: Buffer[]): Buffer => {
  const body = Buffer.concat(parts);
  return Buffer.concat([Buffer.from([tag]), lenBytes(body.length), body]);
};
const seq = (...p: Buffer[]) => tlv(0x30, ...p);
const set = (...p: Buffer[]) => tlv(0x31, ...p);
const octet = (b: Buffer) => tlv(0x04, b);
const nul = () => Buffer.from([0x05, 0x00]);
const oid = (s: string): Buffer => {
  const a = s.split(".").map(Number);
  const out: number[] = [a[0] * 40 + a[1]];
  for (const n of a.slice(2)) {
    const tmp: number[] = [n & 0x7f];
    let v = Math.floor(n / 128);
    while (v > 0) {
      tmp.unshift((v & 0x7f) | 0x80);
      v = Math.floor(v / 128);
    }
    out.push(...tmp);
  }
  return tlv(0x06, Buffer.from(out));
};
const utcTime = (d: Date): Buffer => {
  const p = (n: number) => String(n).padStart(2, "0");
  const s = `${p(d.getUTCFullYear() % 100)}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}Z`;
  return tlv(0x17, Buffer.from(s, "ascii"));
};

interface Tlv { tag: number; start: number; hdr: number; end: number }
const readTlv = (b: Buffer, off: number): Tlv => {
  const tag = b[off];
  let l = b[off + 1];
  let hdr = 2;
  if (l & 0x80) {
    const n = l & 0x7f;
    l = 0;
    for (let i = 0; i < n; i++) l = l * 256 + b[off + 2 + i];
    hdr = 2 + n;
  }
  return { tag, start: off, hdr, end: off + hdr + l };
};

/** Issuer Name + serial number (raw DER) of an X.509 certificate. */
function certIssuerAndSerial(certDer: Buffer): { issuer: Buffer; serial: Buffer } {
  const cert = readTlv(certDer, 0);
  const tbs = readTlv(certDer, cert.start + cert.hdr);
  let p = tbs.start + tbs.hdr;
  let item = readTlv(certDer, p);
  if (item.tag === 0xa0) { // [0] version
    p = item.end;
    item = readTlv(certDer, p);
  }
  const serial = certDer.subarray(item.start, item.end);
  p = item.end;
  const sigAlg = readTlv(certDer, p);
  p = sigAlg.end;
  const issuer = readTlv(certDer, p);
  return { issuer: certDer.subarray(issuer.start, issuer.end), serial };
}

// ───────────────────────── CMS SignedData ─────────────────────────

const OID_DATA = "1.2.840.113549.1.7.1";
const OID_SIGNED_DATA = "1.2.840.113549.1.7.2";
const OID_SHA256 = "2.16.840.1.101.3.4.2.1";
const OID_CONTENT_TYPE = "1.2.840.113549.1.9.3";
const OID_MESSAGE_DIGEST = "1.2.840.113549.1.9.4";
const OID_SIGNING_TIME = "1.2.840.113549.1.9.5";
const OID_SHA256_RSA = "1.2.840.113549.1.1.11";
const OID_ECDSA_SHA256 = "1.2.840.10045.4.3.2";

export interface SigningIdentity {
  privateKeyPem: string;
  certPem: string;
  /** optional intermediate / root certificates (PEM, concatenated) */
  chainPem?: string;
}

const pemToDerList = (pem: string): Buffer[] =>
  [...pem.matchAll(/-----BEGIN CERTIFICATE-----([\s\S]*?)-----END CERTIFICATE-----/g)].map((m) =>
    Buffer.from(m[1].replace(/\s+/g, ""), "base64")
  );

function buildCms(signedBytes: Buffer, id: SigningIdentity, signingTime: Date): Buffer {
  const key = crypto.createPrivateKey(id.privateKeyPem);
  const certs = [...pemToDerList(id.certPem), ...(id.chainPem ? pemToDerList(id.chainPem) : [])];
  if (!certs.length) throw new Error("No certificate found in PDF_SIGN_CERT_PEM");
  const signerCert = certs[0];
  const { issuer, serial } = certIssuerAndSerial(signerCert);

  const digest = crypto.createHash("sha256").update(signedBytes).digest();
  const attr = (o: string, v: Buffer) => seq(oid(o), set(v));
  const attrs = [
    attr(OID_CONTENT_TYPE, oid(OID_DATA)),
    attr(OID_SIGNING_TIME, utcTime(signingTime)),
    attr(OID_MESSAGE_DIGEST, octet(digest)),
  ].sort(Buffer.compare); // DER SET OF must be sorted

  const attrsBody = Buffer.concat(attrs);
  const toSign = Buffer.concat([Buffer.from([0x31]), lenBytes(attrsBody.length), attrsBody]); // explicit SET
  const isRsa = key.asymmetricKeyType === "rsa" || key.asymmetricKeyType === "rsa-pss";
  const signature = crypto.sign("sha256", toSign, key); // RSA PKCS#1 v1.5 or ECDSA (DER)
  const sigAlg = isRsa ? seq(oid(OID_SHA256_RSA), nul()) : seq(oid(OID_ECDSA_SHA256));

  const signerInfo = seq(
    Buffer.from([0x02, 0x01, 0x01]), // version 1
    seq(issuer, serial), // issuerAndSerialNumber
    seq(oid(OID_SHA256), nul()), // digestAlgorithm
    tlv(0xa0, attrsBody), // [0] IMPLICIT signedAttrs
    sigAlg,
    octet(signature)
  );

  const signedData = seq(
    Buffer.from([0x02, 0x01, 0x01]),
    set(seq(oid(OID_SHA256), nul())),
    seq(oid(OID_DATA)), // detached: no content
    tlv(0xa0, ...certs), // [0] certificates
    set(signerInfo)
  );
  return seq(oid(OID_SIGNED_DATA), tlv(0xa0, signedData));
}

// ───────────────────────── PDF incremental update ─────────────────────────

export interface SignPdfOptions {
  /** signature widget rectangle, in fractions of the page measured from the TOP-LEFT: x, y, w, h (0..1) */
  rect?: { x: number; y: number; w: number; h: number };
  reason?: string;
  location?: string;
  contactInfo?: string;
  /** shown in Adobe as "Signed by ..." — defaults to the certificate common name */
  name?: string;
  signingTime?: Date;
}

const SIG_BYTES = 12000; // room for the CMS blob (a typical one is 1.5–3 KB)
const pdfStr = (s: string) =>
  "(" + s.replace(/[^\x20-\x7e]/g, "?").replace(/([\\()])/g, "\\$1") + ")";
const pdfDate = (d: Date) => {
  const p = (n: number) => String(n).padStart(2, "0");
  return `D:${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}Z`;
};

interface ObjInfo { id: number; body: string }

function findLastObject(text: string, id: number): ObjInfo | null {
  const re = new RegExp(`(?:^|[\\r\\n])${id} 0 obj\\s*([\\s\\S]*?)\\s*endobj`, "g");
  let m: RegExpExecArray | null;
  let last: ObjInfo | null = null;
  while ((m = re.exec(text))) last = { id, body: m[1] };
  return last;
}
const refOf = (dict: string, key: string): number | null => {
  const m = new RegExp(`/${key}\\s+(\\d+)\\s+0\\s+R`).exec(dict);
  return m ? Number(m[1]) : null;
};
/** append "/Key value" entries before the closing ">>" of a (non-stream) dictionary */
function addToDict(dict: string, extra: string): string {
  const i = dict.lastIndexOf(">>");
  if (i < 0 || !dict.trim().startsWith("<<")) throw new Error("PDF object is not a plain dictionary");
  return dict.slice(0, i) + extra + "\n" + dict.slice(i);
}

export function signPdf(pdf: Buffer, id: SigningIdentity, opt: SignPdfOptions = {}): Buffer {
  const text = pdf.toString("latin1");
  const sx = text.lastIndexOf("startxref");
  if (sx < 0) throw new Error("Not a PDF (startxref missing)");
  const prevXref = Number(/startxref\s+(\d+)/.exec(text.slice(sx))![1]);
  const tr = text.lastIndexOf("trailer", sx);
  if (tr < 0) throw new Error("Unsupported PDF: cross-reference streams (expected a classic xref table)");
  const trailer = text.slice(tr, sx);
  const size = Number(/\/Size\s+(\d+)/.exec(trailer)?.[1]);
  const rootId = refOf(trailer, "Root");
  if (!size || !rootId) throw new Error("Unsupported PDF trailer");
  const infoRef = /\/Info\s+(\d+\s+0\s+R)/.exec(trailer)?.[1];
  const idArr = /\/ID\s*(\[[\s\S]*?\])/.exec(trailer)?.[1];

  const root = findLastObject(text, rootId);
  if (!root) throw new Error("Catalog not found");
  if (/\/AcroForm/.test(root.body)) throw new Error("PDF already has a form / signature");
  const pagesId = refOf(root.body, "Pages");
  const pages = pagesId ? findLastObject(text, pagesId) : null;
  const kids = pages && /\/Kids\s*\[\s*(\d+)\s+0\s+R/.exec(pages.body);
  if (!kids) throw new Error("Page tree not found");
  const pageId = Number(kids[1]);
  const page = findLastObject(text, pageId);
  if (!page || !/\/Type\s*\/Page\b/.test(page.body)) throw new Error("First page not found");
  const mb = /\/MediaBox\s*\[\s*([\d.\-]+)\s+([\d.\-]+)\s+([\d.\-]+)\s+([\d.\-]+)\s*\]/.exec(page.body);
  const [x0, y0, x1, y1] = mb ? mb.slice(1).map(Number) : [0, 0, 595.28, 841.89];
  const PW = x1 - x0;
  const PH = y1 - y0;

  const now = opt.signingTime || new Date();
  const certDer = pemToDerList(id.certPem)[0];
  const x509 = new crypto.X509Certificate(certDer);
  const cn = /CN=([^\n,]+)/.exec(x509.subject)?.[1] || "LNT Consultant";
  const name = opt.name || cn;

  const sigId = size;
  const widgetId = size + 1;
  const apId = size + 2;
  const newSize = size + 3;

  // widget rectangle (PDF origin is bottom-left)
  const r = opt.rect || { x: 0.84, y: 0.72, w: 0.12, h: 0.07 };
  const rx0 = x0 + r.x * PW;
  const rx1 = x0 + (r.x + r.w) * PW;
  const ry1 = y0 + (1 - r.y) * PH;
  const ry0 = y0 + (1 - r.y - r.h) * PH;
  const f = (n: number) => n.toFixed(2);

  // pieces ------------------------------------------------------------
  const newRoot = addToDict(root.body, `/AcroForm <</Fields [${widgetId} 0 R] /SigFlags 3>>`);
  let pageDict = page.body;
  const annots = /\/Annots\s*\[([^\]]*)\]/.exec(pageDict);
  if (annots) pageDict = pageDict.replace(annots[0], `/Annots [${annots[1].trim()} ${widgetId} 0 R]`);
  else if (/\/Annots/.test(pageDict)) throw new Error("Unsupported /Annots layout");
  else pageDict = addToDict(pageDict, `/Annots [${widgetId} 0 R]`);

  const sigPlaceholder = "0".repeat(SIG_BYTES * 2);
  const BR = "[0 0000000000 0000000000 0000000000]";
  const sigObj =
    `<<\n/Type /Sig\n/Filter /Adobe.PPKLite\n/SubFilter /adbe.pkcs7.detached\n/ByteRange ${BR}\n` +
    `/Contents <${sigPlaceholder}>\n/M ${pdfStr(pdfDate(now))}\n/Name ${pdfStr(name)}\n` +
    `/Reason ${pdfStr(opt.reason || "Digitally signed and approved")}\n` +
    `/Location ${pdfStr(opt.location || "India")}\n` +
    (opt.contactInfo ? `/ContactInfo ${pdfStr(opt.contactInfo)}\n` : "") +
    `>>`;
  const widgetObj =
    `<<\n/Type /Annot\n/Subtype /Widget\n/FT /Sig\n/T ${pdfStr("Signature1")}\n/V ${sigId} 0 R\n/F 132\n` +
    `/Rect [${f(rx0)} ${f(ry0)} ${f(rx1)} ${f(ry1)}]\n/P ${pageId} 0 R\n/AP <</N ${apId} 0 R>>\n>>`;
  // transparent appearance: the page artwork shows through, Adobe draws its own validity mark on top
  const apStream = "q Q";
  const apObj =
    `<<\n/Type /XObject\n/Subtype /Form\n/BBox [0 0 ${f(rx1 - rx0)} ${f(ry1 - ry0)}]\n/Length ${apStream.length}\n>>\nstream\n${apStream}\nendstream`;

  // assemble ------------------------------------------------------------
  const chunks: Buffer[] = [pdf];
  let pos = pdf.length;
  const push = (s: string) => {
    const b = Buffer.from(s, "latin1");
    chunks.push(b);
    pos += b.length;
  };
  const offsets = new Map<number, number>();
  const putObj = (oid_: number, body: string) => {
    offsets.set(oid_, pos);
    push(`${oid_} 0 obj\n${body}\nendobj\n`);
  };
  push(pdf[pdf.length - 1] === 0x0a ? "\n" : "\n\n");
  putObj(rootId, newRoot);
  putObj(pageId, pageDict);
  putObj(sigId, sigObj);
  putObj(widgetId, widgetObj);
  putObj(apId, apObj);

  const ids = [...offsets.keys()].sort((a, b) => a - b);
  const xrefPos = pos;
  let xref = "xref\n";
  // group consecutive object numbers into subsections
  for (let i = 0; i < ids.length; ) {
    let j = i;
    while (j + 1 < ids.length && ids[j + 1] === ids[j] + 1) j++;
    xref += `${ids[i]} ${j - i + 1}\n`;
    for (let k = i; k <= j; k++) xref += `${String(offsets.get(ids[k])).padStart(10, "0")} 00000 n \n`;
    i = j + 1;
  }
  xref +=
    `trailer\n<<\n/Size ${newSize}\n/Root ${rootId} 0 R\n` +
    (infoRef ? `/Info ${infoRef}\n` : "") +
    (idArr ? `/ID ${idArr}\n` : "") +
    `/Prev ${prevXref}\n>>\nstartxref\n${xrefPos}\n%%EOF\n`;
  push(xref);

  const out = Buffer.concat(chunks);

  // ByteRange: everything except the <Contents> hex string
  const outText = out.toString("latin1");
  const sigStart = outText.lastIndexOf(`${sigId} 0 obj`);
  const cPos = outText.indexOf("/Contents <", sigStart);
  const hexStart = cPos + "/Contents ".length; // index of '<'
  const hexEnd = hexStart + 1 + sigPlaceholder.length + 1; // index after '>'
  const byteRange = `[0 ${String(hexStart).padStart(10, "0")} ${String(hexEnd).padStart(10, "0")} ${String(out.length - hexEnd).padStart(10, "0")}]`;
  const brPos = outText.indexOf(BR, sigStart);
  if (brPos < 0 || cPos < 0) throw new Error("Signature placeholder not found");
  out.write(byteRange, brPos, "latin1");

  const signedBytes = Buffer.concat([out.subarray(0, hexStart), out.subarray(hexEnd)]);
  const cms = buildCms(signedBytes, id, now);
  if (cms.length > SIG_BYTES) throw new Error("Signature too large for the reserved space");
  out.write(cms.toString("hex").toUpperCase().padEnd(SIG_BYTES * 2, "0"), hexStart + 1, "latin1");
  return out;
}

/** Read the signing identity from environment variables (PEM, "\n" may be written as \\n). */
export function identityFromEnv(): SigningIdentity | null {
  const fix = (s?: string) => (s ? s.replace(/\\n/g, "\n") : "");
  const privateKeyPem = fix(process.env.PDF_SIGN_KEY_PEM);
  const certPem = fix(process.env.PDF_SIGN_CERT_PEM);
  if (!privateKeyPem || !certPem) return null;
  return { privateKeyPem, certPem, chainPem: fix(process.env.PDF_SIGN_CHAIN_PEM) || undefined };
}
