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
  const data = { as_of: snapshot.as_of, snapshot_sha256: digest, model_version: engine.MODEL_VERSION, counts, rows };
  // Escaping also makes the generated script safe if embedded in an HTML document later.
  const serialized = JSON.stringify(data).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
  writeFileSync(join(out, 'data.js'), 'window.RADAR = ' + serialized + ';\n');
  const dashboard = copyDirectory(join(here, 'dashboard'), join(out, 'dashboard'));
  const samples = [rows.find(r => r.token_status === 'no-token-recorded'),
    rows.find(r => r.token_status === 'no-token-recorded' && r.tvl_usd < 50000000)].filter(Boolean).map(r => ({
      slug: r!.slug, rank: r!.rank, token_status: r!.token_status, tvl_usd: r!.tvl_usd,
      change_7d: r!.change_7d, listed_at: r!.listed_at, category: r!.category,
      factors: { B: r!.model.B, G: r!.model.G, A: r!.model.A, C: r!.model.C, H: r!.model.H },
      implied_value_usd: r!.implied_value_usd }));
  const evidence = JSON.stringify({ as_of: snapshot.as_of, snapshot_sha256: digest, model_version: engine.MODEL_VERSION,
    counts, watchlist_covered: rows.filter(r => r.watchlist).map(r => r.slug).sort(),
    samples }, null, 2) + '\n';
  cappedWrite(join(out, 'dashboard/evidence.json'), evidence, 6500);
  if (dashboard.bytes + Buffer.byteLength(evidence) > 58000 || dashboard.files + 1 > 400) throw new Error('Dashboard source budget exceeded');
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
