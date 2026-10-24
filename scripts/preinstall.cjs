// Runs before every install. Plain Node so it works on Windows and Linux alike.
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
for (const file of ["package-lock.json", "yarn.lock"]) {
  fs.rmSync(path.join(root, file), { force: true });
}

if (!/^pnpm\//.test(process.env.npm_config_user_agent || "")) {
  console.error("Use pnpm instead");
  process.exit(1);
}
