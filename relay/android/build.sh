#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
umask 077
export JAVA_HOME="${JAVA_HOME:-/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home}"
sdk="${ANDROID_HOME:-$HOME/Library/Android/sdk}"
export PATH="$JAVA_HOME/bin:$sdk/build-tools/36.0.0:$PATH"
jar="$sdk/platforms/android-36/android.jar"
host="${RELAY_HOST_IP:-$(tailscale ip -4 | head -1)}"
if ! [[ "$host" =~ ^100\.([0-9]{1,3})\.([0-9]{1,3})\.([0-9]{1,3})$ ]] ||
   (( 10#${BASH_REMATCH[1]} < 64 || 10#${BASH_REMATCH[1]} > 127 || 10#${BASH_REMATCH[2]} > 255 || 10#${BASH_REMATCH[3]} > 255 )); then
  echo "Set RELAY_HOST_IP to the Mac's Tailscale IPv4 address." >&2
  exit 1
fi
out=$(mktemp -d "${TMPDIR:-/tmp}/relay-build.XXXXXX")
cp -R res src "$out/"
for file in res/xml/network_security_config.xml src/com/solmyst/relay/MainActivity.java; do
  sed "s/RELAY_HOST_IP/$host/g" "$file" > "$out/$file"
done
mkdir -p "$out"/{classes,gen,dex} "${RELAY_SIGNING_DIR:-$HOME/.relay-android}"
aapt2 compile --dir "$out/res" -o "$out/res.zip"
aapt2 link -I "$jar" -o "$out/app.apk" --manifest AndroidManifest.xml --java "$out/gen" "$out/res.zip"
javac -source 8 -target 8 -bootclasspath "$jar:$sdk/build-tools/36.0.0/core-lambda-stubs.jar" -d "$out/classes" $(find "$out/src" "$out/gen" -name '*.java')
d8 --min-api 26 --lib "$jar" --output "$out/dex" $(find "$out/classes" -name '*.class')
(cd "$out/dex" && zip -q -0 ../app.apk classes.dex)
zipalign -f 4 "$out/app.apk" "$out/aligned.apk"
key="${RELAY_SIGNING_DIR:-$HOME/.relay-android}"/relay.p12
pass="${RELAY_SIGNING_DIR:-$HOME/.relay-android}"/relay.pass
if [[ ! -f "$key" ]]; then
  openssl rand -hex 32 > "$pass"
  keytool -genkeypair -keystore "$key" -storepass:file "$pass" -alias relay -keyalg RSA -keysize 3072 -validity 10000 -dname "CN=Relay Personal Android" -storetype PKCS12
fi
apksigner sign --ks "$key" --ks-pass "file:$pass" --v4-signing-enabled false --out "$out/Relay.apk" "$out/aligned.apk"
apksigner verify --verbose "$out/Relay.apk"
cp "$out/Relay.apk" "${1:-Relay.apk}"
