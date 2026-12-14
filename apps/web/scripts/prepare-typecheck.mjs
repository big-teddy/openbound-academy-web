import { rm } from "node:fs/promises";
import { dirname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const scriptDirectory = dirname(fileURLToPath(import.meta.url));
const projectRoot = resolve(scriptDirectory, "..");
const nextRoot = resolve(projectRoot, ".next");
const generatedTypeDirectories = [
  resolve(nextRoot, "types"),
  resolve(nextRoot, "dev", "types"),
];

for (const target of generatedTypeDirectories) {
  if (!target.startsWith(`${nextRoot}${sep}`)) {
    throw new Error(`Refusing to remove an unexpected path: ${target}`);
  }
  await rm(target, { recursive: true, force: true });
}
