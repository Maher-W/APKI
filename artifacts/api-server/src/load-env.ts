import { readFileSync } from "node:fs";
import { parseEnv } from "node:util";

// `node dist/index.mjs --config <file>` loads settings from an env file. Unlike
// `node --env-file`, values in the file win over variables already set on the
// machine, so a server's config file is the single source of truth.
const flagIndex = process.argv.indexOf("--config");
const configFile =
  (flagIndex >= 0 ? process.argv[flagIndex + 1] : undefined) ?? process.env.APK_BUILDER_CONFIG;

if (configFile) {
  // Windows editors may save a byte-order mark, which would corrupt the first key.
  const values = parseEnv(readFileSync(configFile, "utf8").replace(/^﻿/, ""));
  for (const [key, value] of Object.entries(values)) {
    process.env[key] = value;
  }
}
