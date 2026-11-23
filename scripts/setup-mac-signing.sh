#!/usr/bin/env bash
# One-time setup: make a self-signed code-signing certificate in your login keychain.
#
#   bash scripts/setup-mac-signing.sh
#
# Why: macOS remembers the permissions you give an app (Input Monitoring for the talk key, the
# microphone) by how it is signed. Without a certificate every build is signed "ad-hoc", which
# identifies it by the hash of that one build, so each reinstall looks like a different app and
# loses its permissions. Signing every build with the same certificate keeps them.
#
# The certificate is only for this Mac: it isn't trusted by anyone else and doesn't need an Apple
# Developer account. Its private key stays in your keychain; nothing is uploaded.
set -euo pipefail

NAME="${1:-Local Chat Dev}"
KEYCHAIN="$HOME/Library/Keychains/login.keychain-db"

if security find-certificate -c "$NAME" "$KEYCHAIN" >/dev/null 2>&1; then
  echo "A certificate named \"$NAME\" is already in your login keychain; nothing to do."
  exit 0
fi

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

cat > "$TMP/openssl.cnf" <<EOF
[req]
distinguished_name = dn
x509_extensions = ext
prompt = no
[dn]
CN = $NAME
[ext]
basicConstraints = critical,CA:false
keyUsage = critical,digitalSignature
extendedKeyUsage = critical,codeSigning
EOF

openssl req -x509 -newkey rsa:2048 -nodes -days 3650 \
  -keyout "$TMP/key.pem" -out "$TMP/cert.pem" -config "$TMP/openssl.cnf" 2>/dev/null

# A throwaway password for the temporary file that carries the key into the keychain.
PASS="$(openssl rand -hex 16)"
# OpenSSL 3 encrypts with algorithms the macOS keychain can't read, so ask for the old ones.
openssl pkcs12 -export -inkey "$TMP/key.pem" -in "$TMP/cert.pem" -out "$TMP/identity.p12" \
  -keypbe PBE-SHA1-3DES -certpbe PBE-SHA1-3DES -macalg sha1 \
  -passout "pass:$PASS" 2>/dev/null

# -T lets `codesign` use the key without asking each time.
security import "$TMP/identity.p12" -k "$KEYCHAIN" -P "$PASS" -T /usr/bin/codesign >/dev/null

echo "Created the code-signing certificate \"$NAME\" in your login keychain."
echo "pnpm app:install now signs the app with it. macOS may ask once whether codesign can use"
echo "the key: choose Always Allow."
