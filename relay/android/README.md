# Relay for Android

This is a personal Android client for the existing Relay host. It uses the system Android WebView to load the host interface inside a dedicated app. It does not require Chrome, a development server or a USB connection. It does require Tailscale and the running Mac host. Android 8 or later is required, with an updated Android System WebView.

The app has a launcher icon, a private session, a document picker, a reconnect screen and a menu for reloading, opening Tailscale, checking connection details and clearing local access. Clearing local data also removes drafts. Revoke the corresponding session separately under Sharing & access on the host.

## Build

Extract the android directory into a work folder. Set JAVA_HOME to a JDK 17 installation and ANDROID_HOME to the Android SDK with platform 36 and build tools 36.0.0. Run this from the android folder on macOS or Linux.

    ./build.sh "$PWD/Relay.apk"

The first build generates a local signing key and password in `~/.relay-android` (override with `RELAY_SIGNING_DIR`). Keep both private. Android requires the original key for in-place updates. This archive excludes the original key, pairing codes, cookies, and private server data. A build signed with a different key will not install over the supplied APK.

Build on the Mac serving Relay with Tailscale connected, or set `RELAY_HOST_IP` to the serving Mac’s Tailscale IPv4 address. The build inserts it into the navigation allowlist and Android network policy. The signed APK contains this private address. Distribute it privately.
