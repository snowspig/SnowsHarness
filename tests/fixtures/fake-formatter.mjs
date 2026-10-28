// Test double for prettier/ruff: rewrites the file with a marker.
import fs from "node:fs";
const file = process.argv[2];
fs.writeFileSync(file, fs.readFileSync(file, "utf8") + "\n// FORMATTED\n");
