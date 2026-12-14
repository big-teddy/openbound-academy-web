import { createReadStream } from "node:fs";
import { reviewRecordings } from "./batch.mjs";

const usage = "Usage: node packages/lecture-review/cli.mjs <recordings.json | ->";

async function readBatch(path) {
  const input = path === "-" ? process.stdin : createReadStream(path);
  const chunks = [];
  let size = 0;
  for await (const chunk of input) {
    size += chunk.length;
    if (size > 4 * 1024 * 1024) throw new Error("Too large");
    chunks.push(chunk);
  }
  return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)));
}

const args = process.argv.slice(2);
if (args.length !== 1 || args[0] === "--help") {
  console.error(usage);
  if (args.length !== 1) process.exitCode = 2;
} else {
  try {
    const batch = await readBatch(args[0]);
    try {
      console.log(JSON.stringify(reviewRecordings(batch), null, 2));
    } catch (error) {
      if (!(error instanceof TypeError)) throw error;
      console.error(error.message);
      process.exitCode = 2;
    }
  } catch {
    // Native errors and JSON parse errors can include file paths or user content.
    console.error("Cannot read input. Use a UTF-8 JSON file of at most 4 MiB.");
    process.exitCode = 2;
  }
}
