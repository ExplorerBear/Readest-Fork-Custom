// Check LF content from the index without rewriting a CRLF working tree.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const cwd = mkdtempSync(join(tmpdir(), 'readest-format-'));
try {
  const files = execFileSync('git', ['ls-files', '-z'], { maxBuffer: 32 * 1024 * 1024 })
    .toString()
    .split('\0')
    .filter((path) => /\.(?:[cm]?[jt]sx?|jsonc?|css|graphql|html|gitignore)$/.test(path));
  execFileSync(
    'git',
    [
      '-c',
      'core.autocrlf=false',
      'checkout-index',
      '-z',
      '--stdin',
      '--prefix=' + cwd.replaceAll('\\', '/') + '/',
    ],
    { input: files.join('\0') + '\0' },
  );
  execFileSync(
    process.execPath,
    [resolve('node_modules/@biomejs/biome/bin/biome'), 'format', '.'],
    { cwd, stdio: 'inherit' },
  );
} finally {
  rmSync(cwd, { recursive: true, force: true });
}
