// Sets up the password check for cjre.pl/ogle/tree. Run: node ogle/tree/worker/setup.mjs
// Run it again to change the password. The password and private key go only to Cloudflare.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import readline from 'node:readline';
import { Writable } from 'node:stream';
import { webcrypto } from 'node:crypto';

const here = dirname(fileURLToPath(import.meta.url));
const pubFile = join(here, '.wrangler', 'pub.json');   // git ignores .wrangler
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
function wrangler(args, input) {
  const r = spawnSync('npx', ['--yes', 'wrangler@4', ...args], { cwd: here, input, stdio: [input ? 'pipe' : 'inherit', 'inherit', 'inherit'] });
  if (r.status !== 0) stop('Cloudflare setup did not finish. Nothing on the website changed. Fix the error above and run this again.');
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
wrangler(['deploy']);
wrangler(['secret', 'bulk'], JSON.stringify(secrets));
if (pub) { mkdirSync(dirname(pubFile), { recursive: true }); writeFileSync(pubFile, JSON.stringify({ pub }) + '\n'); }
console.log('\nDone. The password is set. Tell Claude it\'s finished.');
