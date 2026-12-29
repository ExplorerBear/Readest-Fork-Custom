import { execFileSync } from 'node:child_process';

const sensitivePath =
  /(?:^|\/)(?:\.readest-signing\/.*|[^/]*\.(?:jks|keystore|p12|pfx|dpapi|key|pem|p8)|(?:key|keystore)\.properties|id_(?:rsa|ed25519)|\.env(?:.*\.local|\.production|\.secrets)|credentials\.json|service-account[^/]*\.json)$/i;

const rules = [
  ['private key', /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----/],
  [
    'access token',
    /\b(?:gh[pousr]_[a-zA-Z0-9]{36,}|github_pat_[\w]{40,}|glpat-[\w-]{20,}|xox[baprs]-[\w-]{16,}|(?:AKIA|ASIA)[A-Z0-9]{16}|sk-(?:proj-)?[\w-]{20,}|[sr]k_live_[\w]{16,})/,
  ],
  ['embedded URL credentials', /\b(?:https?|ssh|postgres(?:ql)?|mysql):\/\/[^/\s:@]+:[^/\s@]+@/i],
  ['bearer token', /\bBearer\s+[A-Za-z0-9._~+/-]{20,}/i],
  [
    'literal credential',
    /(?:^|[^\w])(?:\w+_)?(?:api[_-]?key|access[_-]?token|auth[_-]?token|client[_-]?secret|secret[_-]?key|password|ks_pass|private[_-]?key)["']?\s*[:=]\s*["'][^"'\s$]{12,}["']/i,
  ],
  [
    'environment credential',
    /^\s*(?:export\s+)?(?:\w+_)?(?:api_key|access_token|auth_token|client_secret|secret_key|password|ks_pass|private_key)\s*=\s*[\w+./=-]{12,}\s*$/i,
  ],
];

function git(...args) {
  return execFileSync('git', args, { maxBuffer: 64 * 1024 * 1024 });
}

function report(path, reason, line) {
  console.error('Blocked:', JSON.stringify(path), line ? 'line ' + line : '', reason);
  process.exitCode = 1;
}

// Read the index so partially staged files never read unstaged content.
// Treat renames as additions to catch credentials moved into a sensitive path.
const entries = git(
  'diff',
  '--cached',
  '--raw',
  '-z',
  '--no-abbrev',
  '--no-renames',
  '--diff-filter=AMT',
  '--ignore-submodules=none',
)
  .toString()
  .split('\0');
for (let i = 0; i < entries.length - 1; i += 2) {
  const [, mode, , oid, status] = entries[i].split(' ');
  const path = entries[i + 1];
  if (mode === '160000') continue;
  if (sensitivePath.test(path)) {
    report(path, 'sensitive filename');
    continue;
  }
  const blob = git('cat-file', 'blob', oid);
  const utf16 = blob[0] === 255 && blob[1] === 254;
  if (!utf16 && blob.includes(0)) continue;
  const diff = status === 'M' && !utf16;
  const content = diff
    ? git(
        '--literal-pathspecs',
        'diff',
        '--cached',
        '--no-renames',
        '--no-ext-diff',
        '--no-textconv',
        '--no-color',
        '--text',
        '-U0',
        '--',
        path,
      ).toString()
    : blob.toString(utf16 ? 'utf16le' : 'utf8');
  let line = diff ? 0 : 1;
  for (const text of content.split(/\r?\n/)) {
    if (diff) {
      const hunk = /^@@ -[\d,]+ \+(\d+)/.exec(text);
      if (hunk) line = Number(hunk[1]);
      if (!line || !text.startsWith('+')) continue;
    }
    const hit = rules.find(([, pattern]) => pattern.test(diff ? text.slice(1) : text));
    if (hit) {
      report(path, hit[0], line);
      break;
    }
    line++;
  }
}
