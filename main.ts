import { copyFileSync, mkdirSync, readFileSync, readdirSync, lstatSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildBoard, engine, parseSnapshot } from './lib/model.ts';
import { buildDossier } from './vendor/makefun-board.ts';

const here = fileURLToPath(new URL('.', import.meta.url));
function argument(name: string, fallback: string): string {
  const index = process.argv.indexOf('--' + name);
  if (index >= 0) {
    if (!process.argv[index + 1] || process.argv[index + 1].startsWith('--')) throw new Error('--' + name + ' needs a path');
    return process.argv[index + 1];
  }
  return process.argv.find(a => a.startsWith('--' + name + '='))?.slice(name.length + 3) || fallback;
}
function copyDirectory(from: string, to: string): { bytes: number; files: number } {
  mkdirSync(to, { recursive: true });
  let bytes = 0;
  let files = 0;
  for (const name of readdirSync(from).sort()) {
    if (!/^[A-Za-z0-9_][A-Za-z0-9._-]*$/.test(name)) throw new Error('Invalid entry filename: ' + name);
    const source = join(from, name);
    const st = lstatSync(source);
    if (!st.isFile()) throw new Error('Only regular source files are supported: ' + source);
    copyFileSync(source, join(to, name));
    files++;
    bytes += st.size;
  }
  return { bytes, files };
}
function cappedWrite(path: string, text: string | Uint8Array, limit: number): void {
  const bytes = typeof text === 'string' ? Buffer.byteLength(text) : text.byteLength;
  if (bytes > limit) throw new Error(path + ': ' + bytes + ' bytes exceeds ' + limit);
  writeFileSync(path, text);
}

try {
  const input = resolve(argument('input', '/input/snapshot.json'));
  const inputFile = lstatSync(input).isDirectory() ? join(input, 'snapshot.json') : input;
  const inputBytes = readFileSync(inputFile);
  const snapshot = parseSnapshot(inputBytes.toString('utf8'));
  const rows = buildBoard(snapshot);
  const validation = engine.modelEvidence(snapshot.protocols, snapshot.as_of);
  const out = resolve(argument('output', process.env.MAKEFUN_OUTPUT_DIR || '/output'));
  const protectedPaths = ['dashboard', 'screenshots', 'lib', 'vendor'].map(name => resolve(here, name));
  if (out === resolve(here) || protectedPaths.some(path => out === path || out.startsWith(path + '/'))) {
    throw new Error('Choose an output directory outside entry source directories');
  }
  mkdirSync(out, { recursive: true });
  const digest = createHash('sha256').update(inputBytes).digest('hex');
  const counts = { total: rows.length, no_token_recorded: rows.filter(r => r.token_status === 'no-token-recorded').length,
    token_recorded: rows.filter(r => r.token_status === 'token-recorded').length,
    watchlist: rows.filter(r => r.watchlist).length, watchlist_expected: snapshot.watchlist.length };
  cappedWrite(join(out, 'board.json'), JSON.stringify({ rows }) + '\n', 8 * 1024 * 1024);
  const data = { as_of: snapshot.as_of, snapshot_sha256: digest, model_version: engine.MODEL_VERSION, counts, validation, rows };
  // Escaping also makes the generated script safe if embedded in an HTML document later.
  const serialized = JSON.stringify(data).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
  writeFileSync(join(out, 'data.js'), 'window.RADAR = ' + serialized + ';\n');
  const dashboard = copyDirectory(join(here, 'dashboard'), join(out, 'dashboard'));
  const candidates = rows.filter(r => r.token_status === 'no-token-recorded')
    .sort((a, b) => b.farm_economics.net_per_hour - a.farm_economics.net_per_hour || a.rank - b.rank);
  const funded = candidates.filter(r => r.farm_economics.principal > 0);
  const pick = funded[0];
  const evidence = JSON.stringify({ note: 'Validation in data.js. Default plans; every funded farm loses at the $100 trial ceiling. No forecast.',
    least_loss: {
      basis: `Unrounded net/h descending; global rank ties. ${candidates.length - funded.length} research-only: $0/h, $0 funded (first: ${candidates[0]?.name}). Funded top 5:`,
      top_funded: funded.slice(0, 5).map((r, i) => `#${i + 1} ${r.name}: −$${(-r.farm_economics.net_per_hour).toFixed(2)}/h`),
      verdict: pick ? `${pick.name} — least loss: −$${(-pick.farm_economics.net_per_hour).toFixed(2)}/h. ${pick.farm_economics.verdict}.` : 'No funded trials.',
      example: pick ? `${pick.name}: (${pick.launch_odds.probability} × $${pick.implied_value_usd} × 1% × min(1, $${pick.farm_economics.principal}/$${pick.tvl_usd}) − $${pick.farm_economics.fees}) / (${pick.plan.total_minutes[1]}/60 h) = ${pick.farm_economics.net_per_hour} USD/h.` : 'No funded trials.'
    } }, null, 2) + '\n';
  cappedWrite(join(out, 'dashboard/evidence.json'), evidence, 6500);
  if (dashboard.bytes + Buffer.byteLength(evidence) > 58000 || dashboard.files + 1 > 400) throw new Error('Dashboard source budget exceeded: ' + (dashboard.bytes + Buffer.byteLength(evidence)));
  const shots = copyDirectory(join(here, 'screenshots'), join(out, 'screenshots'));
  if (shots.files !== 3) throw new Error('screenshots/ must contain exactly three genuine dashboard captures; found ' + shots.files);
  const dossier = buildDossier(out, { text_max_bytes: 65536,
    screenshots: { max: 3, max_bytes: 524288 }, dashboard: { max_files: 400, max_bytes: 4194304 } });
  const dossierText = JSON.parse(Buffer.from(dossier).toString('utf8')).text as string;
  if (/\[Cut at|lines not shown\./.test(dossierText)) throw new Error('Dossier source was truncated');
  cappedWrite(join(out, 'dossier.json'), dossier, 1572864); // Last output write, always.
  process.stdout.write(`Token Radar: ${rows.length} rows; ${counts.no_token_recorded} no token recorded; ${counts.token_recorded} token recorded; watchlist ${counts.watchlist}/${counts.watchlist_expected}.\n`);
  process.stdout.write(`Wrote board.json, data.js, dashboard/, screenshots/ and dossier.json (${dossier.length} bytes) to ${out}\n`);
} catch (error) {
  process.stderr.write('Token Radar failed: ' + (error instanceof Error ? error.message : String(error)) + '\n');
  process.exitCode = 1;
}
