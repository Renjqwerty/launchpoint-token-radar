// Launchpoint: a token launch radar for make.fun's token-radar-01 bounty (Node 22, standard library only).
//
// Reads the sealed snapshot (/input/snapshot.json, or --input <file|dir>), runs the radar model in
// dashboard/model.js (the same file the page runs, so the page can refit the board itself and show
// that it matches), writes /output/board.json, /output/data.js for the page, copies dashboard/ and
// screenshots/, and writes /output/dossier.json last with the vendored make.fun library.
//
// Outside the grader: mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <snapshot.json>

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier } from './vendor/makefun-board.ts';

const here = fileURLToPath(new URL('.', import.meta.url));
const require = createRequire(import.meta.url);
const Model = require(join(here, 'dashboard', 'model.js'));

function arg(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  if (at >= 0 && at + 1 < process.argv.length) return process.argv[at + 1]!;
  const eq = process.argv.find((a) => a.startsWith(`--${name}=`));
  return eq === undefined ? fallback : eq.slice(name.length + 3);
}

const inputArg = arg('input', '/input');
const inputFile = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
if (!existsSync(inputFile)) {
  process.stderr.write(`launchpoint: no snapshot at ${inputFile}\n`);
  process.exit(2);
}
const out = arg('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');
const raw = readFileSync(inputFile, 'utf8');
const snapshot = JSON.parse(raw);

const radar = Model.buildRadar(snapshot);
const rows = Model.boardRows(radar);

/** The gate's rules, checked before anything is written. */
function boardIssue(): string | null {
  const known = new Set(snapshot.protocols.map((p: { slug: string }) => p.slug));
  const seen = new Set<string>();
  if (rows.length < 100 || rows.length > 4000) return `${rows.length} rows`;
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (!known.has(r.slug) || seen.has(r.slug)) return `slug ${r.slug}`;
    seen.add(r.slug);
    if (r.rank !== i + 1) return `rank ${r.rank} at ${i}`;
    if (!Number.isInteger(r.implied_value_usd) || r.implied_value_usd < 1) return `value ${r.slug}`;
    if (i && r.implied_value_usd > rows[i - 1].implied_value_usd) return `order at ${r.slug}`;
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) return `steps ${r.slug}`;
    for (const s of r.farm_steps) if (s.trim().length < 20 || s.trim().length > 600) return `step length ${r.slug}: ${s.length}`;
  }
  for (const w of snapshot.watchlist) if (!seen.has(w)) return `watchlist ${w} missing`;
  if (new Set(rows.map((r: { implied_value_usd: number }) => r.implied_value_usd)).size < 2) return 'flat board';
  return null;
}
const issue = boardIssue();
if (issue) {
  process.stderr.write(`launchpoint: board refused: ${issue}\n`);
  process.exit(1);
}

mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'board.json'), `${JSON.stringify({ model: 'launchpoint-1', as_of: snapshot.as_of, rows })}\n`);
// The page gets the raw snapshot (it refits the model itself) and main.ts's digest to check against.
const stamp = { digest: Model.digest(rows), rows: rows.length, top: rows[0].slug };
writeFileSync(join(out, 'data.js'), `window.RADAR_SNAPSHOT=${raw.trim()};\nwindow.RADAR_BOARD=${JSON.stringify(stamp)};\n`);

function copyFiles(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const copied: string[] = [];
  for (const name of readdirSync(from).sort()) {
    if (name.startsWith('.')) continue;
    const path = join(from, name);
    if (!statSync(path).isFile()) continue;
    copyFileSync(path, join(to, name));
    copied.push(name);
  }
  return copied;
}
copyFiles(join(here, 'dashboard'), join(out, 'dashboard'));
const shots = copyFiles(join(here, 'screenshots'), join(out, 'screenshots'));
if (shots.length < 3) {
  process.stderr.write(`launchpoint: screenshots/ holds ${shots.length} images, 3 needed\n`);
  process.exit(1);
}
writeFileSync(join(out, 'dossier.json'), buildDossier(out, { text_max_bytes: 65_536, screenshots: { max: 4, max_bytes: 524_288 }, dashboard: { max_files: 400, max_bytes: 4_194_304 } }));
const farms = rows.filter((r: { verdict: string }) => r.verdict === 'Farm').length;
process.stdout.write(
  `launchpoint: ${radar.total} protocols accounted, ${rows.length} ranked (${snapshot.watchlist.length} watchlist), ${farms} Farm verdicts at $10k\n` +
    `launchpoint: value model [${radar.value.terms.join(', ')}] held-out miss x${Math.exp(radar.value.cv_error).toFixed(2)}; odds [${radar.odds.terms.join(', ')}] AUC ${radar.odds.auc.toFixed(3)}; digest ${stamp.digest}\n`,
);
