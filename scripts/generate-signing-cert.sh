#!/usr/bin/env bash
# Creates a self-signed PDF signing certificate (valid 10 years) for LNT Consultant.
# Usage:  bash scripts/generate-signing-cert.sh "LNT Consultant (Er. Jayant Tomar)" "info@yourdomain.com"
# Output: signing-key.pem (PRIVATE - never commit / share), signing-cert.pem, signing-cert.cer (public)
set -e
CN="${1:-LNT Consultant}"
MAIL="${2:-info@example.com}"
cat > /tmp/lnt-sign.cnf <<CNF
[req]
distinguished_name=dn
x509_extensions=v3
prompt=no
[dn]
C=IN
ST=Madhya Pradesh
L=Indore
O=LNT Consultant
OU=Digital Signature
CN=$CN
emailAddress=$MAIL
[v3]
basicConstraints=critical,CA:FALSE
keyUsage=critical,digitalSignature,nonRepudiation
extendedKeyUsage=emailProtection,1.2.840.113583.1.1.5
subjectKeyIdentifier=hash
CNF
openssl req -x509 -newkey rsa:2048 -nodes -keyout signing-key.pem -out signing-cert.pem -days 3650 -sha256 -config /tmp/lnt-sign.cnf
openssl x509 -in signing-cert.pem -outform DER -out signing-cert.cer
chmod 600 signing-key.pem
echo
echo "Now put these in .env.local (one line each, newlines written as \\n):"
echo "PDF_SIGN_KEY_PEM=\"$(awk 'NF{printf "%s\\n",$0}' signing-key.pem)\""
echo "PDF_SIGN_CERT_PEM=\"$(awk 'NF{printf "%s\\n",$0}' signing-cert.pem)\""
