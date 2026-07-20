import { cpSync, mkdirSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, "../..");
const publicCards = join(__dirname, "../client/public/cards");

mkdirSync(publicCards, { recursive: true });

for (const suit of ["ban", "sok", "tong"]) {
  const src = join(root, "suit", suit);
  const dest = join(publicCards, "suit", suit);
  mkdirSync(dest, { recursive: true });
  if (existsSync(src)) cpSync(src, dest, { recursive: true });
}

const honorSrc = join(root, "honor");
const honorDest = join(publicCards, "honor");
mkdirSync(honorDest, { recursive: true });
if (existsSync(honorSrc)) cpSync(honorSrc, honorDest, { recursive: true });

const manifestSrc = join(root, "manifest.json");
const groupsSrc = join(root, "group", "groups.json");

if (existsSync(manifestSrc)) cpSync(manifestSrc, join(publicCards, "manifest.json"));
if (existsSync(groupsSrc)) cpSync(groupsSrc, join(publicCards, "groups.json"));

const sharedData = join(__dirname, "../shared/data");
mkdirSync(sharedData, { recursive: true });
if (existsSync(manifestSrc)) {
  writeFileSync(join(sharedData, "manifest.json"), readFileSync(manifestSrc));
}
if (existsSync(groupsSrc)) {
  writeFileSync(join(sharedData, "groups.json"), readFileSync(groupsSrc));
}

console.log("Assets copied to client/public/cards and shared/data");
