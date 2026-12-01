import fs from "node:fs";
import path from "node:path";

fs.mkdirSync("dist", { recursive: true });
fs.copyFileSync(path.join("src", "updater.mjs"), path.join("dist", "updater.mjs"));
console.log("[build] copied src/updater.mjs -> dist/updater.mjs");
