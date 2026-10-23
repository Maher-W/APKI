---
name: Gemini APK Builder
description: Product goal and platform boundary for the Gemini-to-APK phone app.
---

The user wants an Android phone app that connects Gemini through a public HTTPS MCP endpoint, receives generated app code, turns it into an APK, and supports installing that APK on the phone. They want broad app-format support; if every format is not practical, support the feasible formats.

**Why:** This product goal was stated by the user and cannot be recovered from the implementation alone. Gemini's remote service cannot route to a private `192.168.x.x` address, and Android can suspend a phone-hosted server, so a public HTTPS service or relay is needed for dependable MCP access.

**How to apply:** Keep the phone as the secure session, status, download, and install client. Host MCP and APK builds behind a public HTTPS URL; treat phone-hosted tunnels as experiments, cover common Android frameworks where practical, name format limits, and use Android's user-confirmed install flow.
