import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

test('scan staged changes without exposing credentials', (t) => {
  const cwd = mkdtempSync(join(tmpdir(), 'readest-scan-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const env = { ...process.env };
  for (const key of Object.keys(env)) if (key.startsWith('GIT_')) delete env[key];
  const git = (...args) => execFileSync('git', args, { cwd, env });
  const scan = (expected) => {
    const result = spawnSync(
      process.execPath,
      [fileURLToPath(new URL('./check-staged-secrets.mjs', import.meta.url))],
      { cwd, env, encoding: 'utf8' },
    );
    assert.equal(result.status, expected);
    assert.ok(!result.stderr.includes(fake));
    return result.stderr;
  };
  const fake = 'ghp_' + 'z'.repeat(36);
  git('init', '-q');
  copyFileSync(new URL('../.gitignore', import.meta.url), join(cwd, '.gitignore'));
  const path = join(cwd, 'file with spaces.txt');
  writeFileSync(path, fake + '\n');
  git('add', '.');
  writeFileSync(path, 'clean\n');
  assert.match(scan(1), /access token/);
  git(
    '-c',
    'user.name=Test',
    '-c',
    'user.email=test@localhost',
    '-c',
    'commit.gpgsign=false',
    '-c',
    'core.hooksPath=.unused',
    'commit',
    '-qm',
    'fixture',
  );
  writeFileSync(path, fake + '\nclean\n');
  git('add', '.');
  writeFileSync(path, fake + '\n' + fake);
  scan(0);
  for (const sample of [
    'API_KEY=' + 'z'.repeat(32),
    '-----BEGIN ' + 'PRIVATE KEY-----',
    'https://user:' + fake + '@example.org',
  ]) {
    writeFileSync(path, fake + '\n' + sample + '\n');
    git('add', '.');
    assert.match(scan(1), /line 2/);
  }
  git('rm', '--cached', '-q', 'file with spaces.txt');
  scan(0);
  for (const name of [
    'test.p12',
    'test.dpapi',
    'test.jks',
    '.env.production',
    'credentials.json',
  ]) {
    git('check-ignore', name);
    writeFileSync(join(cwd, name), Buffer.from([0, 1]));
    git('add', '-f', name);
    assert.match(scan(1), /sensitive filename/);
    git('rm', '--cached', '-q', name);
  }
  // The original credential was deleted from the tip but remains in its parent.
  git(
    '-c',
    'user.name=Test',
    '-c',
    'user.email=test@localhost',
    '-c',
    'commit.gpgsign=false',
    '-c',
    'core.hooksPath=.unused',
    'commit',
    '-qm',
    'remove fixture',
  );
  const tip = git('rev-parse', 'HEAD').toString().trim();
  const parent = git('rev-parse', 'HEAD^').toString().trim();
  const push = (base) =>
    spawnSync(
      process.execPath,
      [fileURLToPath(new URL('./check-staged-secrets.mjs', import.meta.url)), '--pre-push', 'fork'],
      {
        cwd,
        env,
        encoding: 'utf8',
        input: ['refs/heads/main', tip, 'refs/heads/main', base].join(' ') + '\n',
      },
    );
  assert.equal(push(parent).status, 0);
  git('update-ref', 'refs/remotes/fork/main', parent);
  assert.equal(push('0'.repeat(40)).status, 0);
  git('checkout', '--orphan', 'other');
  git(
    '-c',
    'user.name=Test',
    '-c',
    'user.email=test@localhost',
    '-c',
    'commit.gpgsign=false',
    '-c',
    'core.hooksPath=.unused',
    'commit',
    '--allow-empty',
    '-qm',
    'independent',
  );
  const rejected = push(git('rev-parse', 'HEAD').toString().trim());
  assert.equal(rejected.status, 1);
  assert.match(rejected.stderr, /access token/);
  assert.ok(!rejected.stderr.includes(fake));
});
