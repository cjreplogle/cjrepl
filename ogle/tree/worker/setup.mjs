// Sets up the password check for cjre.pl/ogle/tree. Run: node ogle/tree/worker/setup.mjs
// Run it again to change the password. The password and private key go only to Cloudflare.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import readline from 'node:readline';
import { Writable } from 'node:stream';
import { webcrypto } from 'node:crypto';

const here = dirname(fileURLToPath(import.meta.url));
const pubFile = join(here, '.wrangler', 'pub.json');   // git ignores .wrangler
const WORKER = 'https://family-tree-worker.cjreplogle.workers.dev/';
const norm = s => s.normalize('NFKC').toLowerCase().replace(/[\s-]+/g, ' ').trim();
const stop = m => { console.error('\n' + m); process.exit(1); };

function ask(q) {
  process.stdout.write(q);
  const rl = readline.createInterface({ input: process.stdin, output: new Writable({ write: (c, e, d) => d() }), terminal: true });
  return new Promise(ok => {
    rl.on('SIGINT', () => { process.stdout.write('\n'); process.exit(1); });
    rl.question('', a => { rl.close(); process.stdout.write('\n'); ok(norm(a)); });
  });
}
// Wrangler reads the secrets from a private temporary file, deleted as soon as it finishes.
function deploy(secrets) {
  const dir = mkdtempSync(join(tmpdir(), 'tree-')), file = join(dir, 'secrets.json');
  const clean = () => rmSync(dir, { recursive: true, force: true });
  process.on('exit', clean);
  writeFileSync(file, JSON.stringify(secrets), { mode: 0o600 });
  const r = spawnSync('npx', ['--yes', 'wrangler@4.177.0', 'deploy', '--secrets-file', file], { cwd: here, stdio: 'inherit' });
  clean();
  return r.status === 0;
}
// Asks the live Worker for the key, to prove the password works.
async function works() {
  for (let i = 0; i < 8; i++) {
    const r = await fetch(WORKER, { method: 'POST', body: JSON.stringify({ password: pw }) }).catch(() => null);
    if (r?.ok) return true;
    if (r?.status === 429) return false;
    await new Promise(ok => setTimeout(ok, 3000));
  }
  return false;
}

const pw = await ask('Choose a password (typing is hidden; capitals don\'t matter): ');
if (pw.length < 8) stop('Please use at least 8 characters.');
if (pw !== await ask('Type it again: ')) stop('Those didn\'t match. Run this again.');

const secrets = { TREE_PASSWORD: pw };
let pub;
if (!existsSync(pubFile)) {
  const s = webcrypto.subtle, b64 = x => Buffer.from(x).toString('base64');
  const kp = await s.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  secrets.TREE_KEY = b64(await s.exportKey('pkcs8', kp.privateKey));
  pub = b64(await s.exportKey('raw', kp.publicKey));
}
if (!deploy(secrets)) stop('NOT FINISHED: Cloudflare reported an error. Copy the lines above to Claude.');
if (pub) { mkdirSync(dirname(pubFile), { recursive: true }); writeFileSync(pubFile, JSON.stringify({ pub }) + '\n'); }
console.log('\nChecking the password with Cloudflare…');
if (!await works()) stop('NOT FINISHED: the password is not working on Cloudflare yet. Copy the lines above to Claude.');
console.log('\nALL DONE. The password is set and working. Tell Claude it\'s finished.');
