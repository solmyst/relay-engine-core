# Relay

The host runs from the repository root. Install the workspace dependencies and build apps/web first. The macOS launchers require Node and Tailscale. They share state under ../work/private-host relative to the repository unless T3CODE_HOME is set.

- Start-Relay.command binds the host to the Mac’s Tailscale IPv4 address on port 43873.
- Pair-Relay.command issues a temporary one-use code. Share it only with a trusted device.
- Failover.command runs the recovery policy CLI. Check provider access and limits before enabling recovery.

See [Android build instructions](android/README.md). Keep keys, pairing codes, host data and personal builds outside Git.
