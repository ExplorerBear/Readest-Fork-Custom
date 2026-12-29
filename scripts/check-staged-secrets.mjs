import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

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

function scan(range) {
  // Read the index so partially staged files never read unstaged content.
  // Treat renames as additions to catch credentials moved into a sensitive path.
  const entries = git(
    'diff',
    ...range,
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
          ...range,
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
}

if (process.argv[2] !== '--pre-push') {
  scan(['--cached']);
} else {
  const seen = new Set();
  for (const line of readFileSync(0, 'utf8').split(/\r?\n/).filter(Boolean)) {
    const [, local, , remote] = line.split(' ');
    if (
      !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(local) ||
      !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(remote)
    )
      throw new Error('Invalid push input');
    if (/^0+$/.test(local)) continue;
    const tip = git('rev-parse', local + '^{commit}')
      .toString()
      .trim();
    // A new fork branch has no old tip. Exclude commits already on that remote.
    const name = process.argv[3];
    if (
      /^0+$/.test(remote) &&
      !git('for-each-ref', '--count=1', 'refs/remotes/' + name + '/').length
    ) {
      throw new Error('Fetch the fork before checking a new branch. No remote baseline found.');
    }
    const base = /^0+$/.test(remote) ? ['--not', '--remotes=' + name] : ['^' + remote];
    const commits = git('rev-list', tip, ...base)
      .toString()
      .trim()
      .split('\n')
      .filter(Boolean);
    for (const commit of commits) {
      if (seen.has(commit)) continue;
      seen.add(commit);
      const parent = git('rev-list', '--parents', '-n', '1', commit)
        .toString()
        .trim()
        .split(' ')[1];
      const baseTree =
        parent ||
        execFileSync('git', ['hash-object', '-t', 'tree', '--stdin'], { input: '' })
          .toString()
          .trim();
      scan([baseTree, commit]);
      const msg = git('show', '-s', '--format=%B', commit).toString();
      for (const [reason, pattern] of rules) {
        if (msg.split('\n').some((line) => pattern.test(line))) report('commit message', reason);
      }
      if (process.exitCode) {
        console.error('Check commit', commit.slice(0, 12));
        process.exit(1);
      }
    }
  }
  console.log('Secret scan passed for', seen.size, 'outgoing commits.');
}
