import { execFileSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  writeFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { prepareGuest } from './guest.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const dir = resolve(process.argv[2]);
if (!dir.startsWith(join(root, '.selfhost', 'bear-')) || existsSync(dir)) {
  throw new Error('Expected a fresh .selfhost/bear-* directory');
}
const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' });
function snapshot(src, dest) {
  mkdirSync(dest, { recursive: true });
  git(
    src,
    '-c',
    'core.autocrlf=false',
    'checkout-index',
    '--all',
    '--prefix=' + dest.replaceAll('\\', '/') + '/',
  );
  for (const row of git(src, 'ls-files', '--stage', '-z').split('\0')) {
    if (!row.startsWith('160000 ')) continue;
    const [entry, path] = row.split('\t');
    if (path === 'apps/readest-app/.claude/skills/gstack') continue;
    const sub = join(src, path);
    if (
      !existsSync(join(sub, '.git')) ||
      git(sub, 'rev-parse', 'HEAD').trim() !== entry.split(' ')[1]
    ) {
      throw new Error('Initialize the pinned submodule: ' + path);
    }
    snapshot(sub, join(dest, path));
  }
}
snapshot(root, dir);
copyFileSync(join(root, '.github/README.md'), join(dir, '.github/README.md'));
copyFileSync(join(root, 'Build-BearReader.cmd'), join(dir, 'Build-BearReader.cmd'));
copyFileSync(join(root, 'scripts/bear/README.md'), join(dir, 'BUILD.md'));
for (const file of ['android.ps1', 'windows.ps1']) {
  copyFileSync(join(root, 'scripts/selfhost', file), join(dir, 'scripts/selfhost', file));
}
const app = join(dir, 'apps/readest-app');
const id = 'io.github.explorerbear.bearreader';
const name = 'Bear Reader';
const version = '1.0.1';
const fork = 'https://github.com/ExplorerBear/Readest-Fork-Custom';
const icon = join(root, 'scripts/bear/icon.png');
mkdirSync(join(dir, 'scripts/bear'), { recursive: true });
for (const file of ['icon.png', 'prepare.mjs', 'guest.mjs', 'build.ps1', 'README.md', 'verify.mjs']) {
  copyFileSync(join(root, 'scripts/bear', file), join(dir, 'scripts/bear', file));
}
const read = (path) => readFileSync(join(app, path), 'utf8');
const write = (path, content) => writeFileSync(join(app, path), content);
const json = (path, fn) => write(path, JSON.stringify(fn(JSON.parse(read(path))), null, 2) + '\n');
function change(path, from, to) {
  const text = read(path);
  const next = text.replace(from, to);
  if (text === next) throw new Error('Check branding source: ' + path + ' ' + from);
  write(path, next);
}
json('package.json', (pkg) => ({ ...pkg, version }));
json('src-tauri/tauri.conf.json', (config) => {
  Object.assign(config, { productName: name, identifier: id, mainBinaryName: 'bearreader' });
  config.bundle.publisher = 'ExplorerBear';
  delete config.bundle.windows.nsis.installerHooks;
  config.plugins['deep-link'] = {
    desktop: { schemes: ['bearreader'] },
    mobile: [{ scheme: ['bearreader'], appLink: false }],
  };
  return config;
});
// Do not register Readest's Explorer extension or replace system file defaults.
json('src-tauri/tauri.windows.conf.json', () => ({
  bundle: {
    resources: [],
    fileAssociations: [],
    windows: { nsis: { installerIcon: 'icons/icon.ico', uninstallerIcon: 'icons/icon.ico' } },
  },
}));
for (const path of ['src-tauri/capabilities/default.json', 'src-tauri/tauri.conf.json']) {
  change(path, /\/Readest(?=\/|")/g, '/Bear Reader');
}
change(
  'src-tauri/capabilities/default.json',
  '"https://github.com/readest/*"',
  '"https://github.com/readest/*" }, { "url": "' + fork + '*"',
);
change(
  'src-tauri/src/windows/explorer_thumbnails.rs',
  'A1B2C3D4-E5F6-7890-ABCD-EF1234567890',
  'FE2F4332-F7E3-455A-BBA4-2CA61BDFD416',
);
for (const file of [
  'windows/tray.rs',
  'windows/explorer_thumbnails.rs',
  'transfer_file.rs',
  'lib.rs',
]) {
  change('src-tauri/src/' + file, /\bReadest\b/g, name);
}
for (const path of [
  'services/constants.ts',
  'services/nativeAppService.ts',
  'services/nodeAppService.ts',
  'services/sync/file/layout.ts',
  'utils/window.ts',
  'utils/nav.ts',
  'utils/quoteCardLayouts.ts',
  'app/layout.tsx',
  'app/offline/page.tsx',
  'components/AboutWindow.tsx',
  'hooks/useTrayMenuLabels.ts',
  'services/commandRegistry.ts',
  'app/library/components/SettingsMenu.tsx',
  'app/reader/components/sidebar/BookMenu.tsx',
]) {
  const file = 'src/' + path;
  const text = read(file);
  write(
    file,
    text
      .replace(/(['"\x60>])((?:About |Quit |Show )?)Readest(?=['"\x60< ])/g, '$1$2Bear Reader')
      .replaceAll('%s | Readest', '%s | Bear Reader'),
  );
}
const about = 'src/components/AboutWindow.tsx';
change('src/utils/bookFileKey.ts', /'Readest'/g, "'Bear Reader'");
change('src/components/SupportLinks.tsx', 'https://github.com/readest/readest', fork);
change('src/app/o/page.tsx', 'com.bilingify.readest', id);
for (const base of [
  'src',
  'src-tauri/plugins/tauri-plugin-native-bridge/android/src/main/java',
  'src-tauri/plugins/tauri-plugin-native-tts/android/src/main/java',
]) {
  for (const rel of readdirSync(join(app, base), { recursive: true })) {
    if (!/\.(?:tsx?|kt)$/.test(rel) || rel.includes('__tests__')) continue;
    const file = join(base, rel);
    const text = read(file);
    const next = text
      .replaceAll('readest://', 'bearreader://')
      .replaceAll("'readest:'", "'bearreader:'");
    if (text !== next) write(file, next);
  }
}
change(about, 'https://github.com/readest/readest', fork);
change(
  about,
  'Source code is available at',
  'Unofficial fork of Readest 0.12.26, modified by ExplorerBear on 2026-12-29. PDF bilingual reading and export. No warranty. Source code:',
);
change(
  about,
  '<LegalLinks />',
  '<Link href="https://github.com/readest/readest" className="text-blue-500 underline">Readest · upstream project</Link><LegalLinks />',
);
for (const file of ['icon.png', 'apple-touch-icon.png'])
  copyFileSync(icon, join(app, 'public', file));

const android = 'src-tauri/gen/android/app';
change(
  'src-tauri/plugins/tauri-plugin-native-bridge/android/src/main/res/values/strings.xml',
  'Open Readest',
  'Open Bear Reader',
);
const main = android + '/src/main';
change(android + '/build.gradle.kts', /com\.bilingify\.readest/g, id);
for (const type of ['main', 'test']) {
  const java = join(app, android, 'src', type, 'java');
  const old = join(java, 'com/bilingify/readest');
  const target = join(java, ...id.split('.'));
  mkdirSync(join(target, '..'), { recursive: true });
  renameSync(old, target);
  for (const file of readdirSync(target)) {
    const path = join(target, file);
    writeFileSync(path, readFileSync(path, 'utf8').replaceAll('com.bilingify.readest', id));
  }
}
change(
  main + '/AndroidManifest.xml',
  /<intent-filter\b[^>]*>[\s\S]*?<\/intent-filter>/g,
  (filter) => (/android:scheme="(?!file"|content")/.test(filter) ? '' : filter),
);
change(main + '/AndroidManifest.xml', /@drawable\/splash_icon_eink/g, '@mipmap/ic_launcher');
write(
  main + '/res/values/strings.xml',
  '<resources><string name="app_name">Bear Reader</string><string name="main_activity_title">Bear Reader</string></resources>',
);
copyFileSync(icon, join(app, main, 'res/drawable/splash_icon.png'));
prepareGuest({ change, write });
copyFileSync(join(root, 'scripts/bear/guest.test.ts.template'), join(app, 'src/__tests__/bear-guest.test.ts'));
console.log('Prepared', dir);
