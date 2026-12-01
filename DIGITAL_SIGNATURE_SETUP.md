# Digital signature (certificate) in the Subdivision PDF — setup

New packages: **none** (uses Node's built-in `crypto`). Files:
- `src/lib/pdfSign.ts` — builds the real PKCS#7 / CMS signature and appends it to the PDF
- `src/app/api/sign-pdf/route.ts` — API (checks login + paid case, signs, returns the PDF; `GET ?format=cer` = public certificate)
- `scripts/generate-signing-cert.sh` — makes the (self-signed) certificate

## 1. Create the certificate (once)
```
bash scripts/generate-signing-cert.sh "LNT Consultant (Er. Jayant Tomar)" "your@email.com"
```
It prints two lines `PDF_SIGN_KEY_PEM=...` and `PDF_SIGN_CERT_PEM=...`. Paste them in `.env.local`
(and in your hosting's environment variables) and restart the server.
**signing-key.pem is secret** — never commit it, never put it in the browser/frontend.

Optional env: `PDF_SIGN_NAME`, `PDF_SIGN_LOCATION`, `PDF_SIGN_CONTACT`, `PDF_SIGN_CHAIN_PEM`.

## 2. What the user sees
- In the preview, signature option **DIGITAL SIGN** → Download / Share PDF is digitally signed by the server.
- Open the PDF in **Adobe Acrobat / Reader** → "Signature Panel", click the signature → *Signature Properties → Show Signer's Certificate*.
- If the file is edited after signing, Adobe shows "Document has been modified since signature was applied".
- Not configured (no env vars) → the PDF is still created, just without the certificate (no error shown).

## 3. Green tick in Adobe (self-signed certificate)
A self-signed certificate is cryptographically valid, but Adobe shows "signer's identity unknown" until it is trusted:
click **DOWNLOAD CERTIFICATE (.cer)** in the preview → Adobe Reader: *Edit → Preferences → Signatures → Identities & Trusted Certificates → More →
Trusted Certificates → Import* → choose the .cer → tick *Use this certificate as a trusted root* (and *Certified documents*) → OK.
Each person who wants the green tick must do this once.

## 4. Automatic green tick for everyone (later)
Buy a Class 2/3 DSC from a licensed CA (eMudhra, Sify, (n)Code ...) whose certificate is on Adobe's trust list (AATL),
and use its key/cert in the same env variables (or its cloud-signing API). No other code change needed.
Chrome's built-in viewer does not display signatures; Adobe Acrobat/Reader is the reliable verifier.
