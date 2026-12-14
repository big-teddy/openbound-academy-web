import path from "node:path";

// Rows with a short title introduce local-only assets. The original recordings
// (including Oxford 7 and 8) already belong to the public presentation layer.
function outlineMarkers(source) {
  const rows = source.split("\n").map(line => line.trim())
    .filter(line => line.startsWith('["')).map(line => JSON.parse(line.replace(/,$/u, "")));
  const newRows = rows.filter(row => row[3] !== null);
  const ids = newRows.flatMap(row => row[2] ? [row[2]] : []);
  const pages = newRows.map(row => row[1]);
  if (rows.length !== 401 || newRows.length !== 351 || ids.length !== 343 ||
      new Set(ids).size !== ids.length || ids.some(id => !/^[\w-]{11}$/u.test(id)) ||
      pages.some(page => !page?.startsWith("https://"))) {
    throw new Error("Unrecognized offline official outline; verify the fixture before building");
  }
  return ["local-outline-review.ts", "local-official-roster.ts", ...ids, ...new Set(pages)];
}

// These presentation-only IDs appear in the baseline catalog but are not
// language/intro evidence or reviewed program totals. The server needs its
// allowlist; static browser assets must not import it to render a study fact.
const browserPresentationMarkers = [
  "J7DzL2_Na80", "WQui_3Hpmmc", "UzxYlbK2c7E", "YzdxbWqtiYg",
  "vof7x8r_ZUA", "B53W30-GJ10", "KOKnWaLiL8w",
];

export async function inspectPublicBuild(output, { starter, rolling, evidence, admin, outline }, fs) {
  const videoIds = (text) => [...text.matchAll(/^\s*\[\d+, "(?:[^"\\]|\\.)*", "([A-Za-z0-9_-]{11})",/gmu)].map((match) => match[1]);
  const starterIds = videoIds(starter);
  const rollingIds = videoIds(rolling);
  const citationFields = [...starter.matchAll(/\bcitationUrl\s*:/gu)].length;
  const citations = [...starter.matchAll(/\bcitationUrl\s*:\s*(["'])(https:\/\/[^"'\s]+)\1/gu)].map((match) => match[2]);
  const transcripts = [...evidence.matchAll(/^\s*\["[A-Za-z0-9_-]{11}", "([A-Za-z0-9_-]+)"\],?$/gmu)].map((match) => match[1]);
  const adminStamps = [admin.snapshotAt, ...(admin.runs ?? []).map((run) => run.startedAt)]
    .filter((stamp) => typeof stamp === "string" && stamp.length >= 20);
  if (!starterIds.length || !rollingIds.length || !transcripts.length || !adminStamps.length ||
      !citations.length || citations.length !== citationFields) {
    throw new Error("Cannot derive QA artifact markers from every fixture source");
  }
  const markers = {
    "QA prerequisite citation": [...new Set(citations)],
    "QA media/metadata": [
      ...starterIds, ...rollingIds, ...transcripts,
      "mit-6-100l", "yale-evst-255", "yale-devn-1150-fall-2026",
      "local-qa-catalog.ts", "local-starter-content.ts", "local-rolling-content.ts", "starter-media-evidence.ts",
    ],
    ...(outline === undefined ? {} : { "offline official outline": outlineMarkers(outline) }),
    "admin snapshot": ["admin-observability-preview.json", ...adminStamps],
  };

  let scanned = 0;
  const hits = [];
  async function inspectFile(file) {
    const data = await fs.readFile(file, "utf8");
    scanned++;
    const categories = Object.entries(markers)
      .filter(([, values]) => values.some((value) => data.includes(value)))
      .map(([category]) => category);
    const relative = path.relative(output, file);
    if (relative.startsWith("static" + path.sep) && browserPresentationMarkers.some(id => data.includes(id))) {
      categories.push("client baseline catalog");
    }
    if (categories.length) hits.push({ file: relative, categories });
  }
  // Build-level tracing metadata lives outside server/ and static/.
  for (const entry of await fs.readdir(output, { withFileTypes: true })) {
    if (entry.isFile() && (entry.name.endsWith(".nft.json") || entry.name === "required-server-files.json")) {
      await inspectFile(path.join(output, entry.name));
    }
  }
  for (const root of ["static", "server", "standalone"]) {
    const directory = path.join(output, root);
    if (root === "standalone" && !(await fs.stat(directory).catch((error) => {
      if (error.code !== "ENOENT") throw error;
      return null;
    }))) continue;
    const entries = await fs.readdir(directory, { recursive: true, withFileTypes: true });
    const files = entries.filter((entry) => entry.isFile() &&
      /\.(?:[cm]?js|json|map|html|rsc|body|txt|meta|css)$/iu.test(entry.name));
    if (!files.length) throw new Error(`No build artifacts found in ${root}`);
    for (const entry of files) await inspectFile(path.join(entry.parentPath, entry.name));
  }
  return { scanned, hits, markerCount: Object.values(markers).flat().length + browserPresentationMarkers.length };
}
