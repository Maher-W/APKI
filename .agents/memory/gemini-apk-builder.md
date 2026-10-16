---
name: Gemini APK Builder
description: Product goal and platform boundary for the Gemini-to-APK phone app.
---

The user wants an Android phone app that connects Gemini through a public HTTPS MCP endpoint, receives generated app code, turns it into an APK, and supports installing that APK on the phone. They want broad app-format support; if every format is not practical, support the feasible formats.

**Why:** This product goal was stated by the user and cannot be recovered from the implementation alone.

**How to apply:** Prefer a hosted MCP/build service over an inbound server or Android SDK running on the phone. Build support should cover common Android app frameworks where practical, and name any limits. APK installation must go through Android's user-confirmed install flow.
