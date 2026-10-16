---
name: Gemini APK Builder
description: Product goal and platform boundary for the Gemini-to-APK phone app.
---

The user wants an Android phone app that connects Gemini through a public HTTPS MCP endpoint, receives generated app code, turns it into an APK, and supports installing that APK on the phone.

**Why:** This product goal was stated by the user and cannot be recovered from the implementation alone.

**How to apply:** Prefer a hosted MCP/build service over an inbound server or Android SDK running on the phone. APK installation must go through Android's user-confirmed install flow.
