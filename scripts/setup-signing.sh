#!/usr/bin/env bash
# Make the certificate that release-mac.sh signs the app with. Run it once per Mac:
#
#   scripts/setup-signing.sh
#
# macOS ties the permissions you give an app (Input Monitoring, Accessibility) to the identity
# that signed it. An ad-hoc signature is different for every build, so each update looked like a
# new app and the permissions stopped applying. A certificate that stays the same keeps them.
# This one is self-signed and stays on this Mac (and its private key never leaves the keychain
# it is put in); it does not remove Gatekeeper's "unidentified developer" warning for other
# people. Back up the certificate if you build releases on more than one Mac: a different
# certificate means a different identity.
set -euo pipefail

NAME="${SIGNING_IDENTITY_NAME:-Local Chat Signing}"
KEYCHAIN="${KEYCHAIN:-$HOME/Library/Keychains/login.keychain-db}"

DIR="$(mktemp -d)"
trap 'rm -rf "$DIR"' EXIT

if security find-certificate -c "$NAME" "$KEYCHAIN" >/dev/null 2>&1; then
  if security find-identity -v -p codesigning "$KEYCHAIN" | grep -q "\"$NAME\""; then
    echo "\"$NAME\" is already in your keychain and trusted. Nothing to do."
    exit 0
  fi
  # An earlier run stopped before the trust step (a cancelled password prompt, say): finish it.
  echo "\"$NAME\" is in your keychain but not trusted for code signing yet."
  security find-certificate -c "$NAME" -p "$KEYCHAIN" > "$DIR/cert.pem"
  security add-trusted-cert -p codeSign -k "$KEYCHAIN" "$DIR/cert.pem"
  echo "Done. Check it with: security find-identity -v -p codesigning"
  exit 0
fi

cat > "$DIR/cert.conf" <<CONF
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
CONF

/usr/bin/openssl req -x509 -newkey rsa:2048 -nodes -days 3650 -config "$DIR/cert.conf" \
  -keyout "$DIR/key.pem" -out "$DIR/cert.pem" 2>/dev/null
# A throwaway password: the .p12 only carries the key into the keychain, then it is deleted.
PASS="$(/usr/bin/openssl rand -hex 16)"
/usr/bin/openssl pkcs12 -export -inkey "$DIR/key.pem" -in "$DIR/cert.pem" -out "$DIR/id.p12" \
  -passout "pass:$PASS" -name "$NAME"

# -T lets codesign use the key without a prompt each time.
security import "$DIR/id.p12" -k "$KEYCHAIN" -P "$PASS" -T /usr/bin/codesign >/dev/null
# Trust it for code signing (macOS asks for your password).
security add-trusted-cert -p codeSign -k "$KEYCHAIN" "$DIR/cert.pem"

echo
echo "Made \"$NAME\" (valid for 10 years). Check it with:"
echo "  security find-identity -p codesigning"
echo "Then build with scripts/release-mac.sh. The first build signed this way is a new identity"
echo "to macOS, so use Settings › Voice › Fix permissions once; later updates keep the permissions."
