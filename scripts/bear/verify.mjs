import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const src = resolve(process.argv[2], 'apps/readest-app');
const content = (file) => readFileSync(resolve(src, file), 'utf8');
const config = JSON.parse(content('src-tauri/tauri.conf.json'));
const nsis = JSON.parse(content('src-tauri/tauri.windows.conf.json')).bundle.windows.nsis;
assert.equal(nsis.installerIcon, 'icons/icon.ico');
assert.equal(nsis.uninstallerIcon, 'icons/icon.ico');
const id = 'io.github.explorerbear.bearreader';
assert.equal(config.productName, 'Bear Reader');
assert.equal(config.identifier, id);
assert.equal(config.mainBinaryName, 'bearreader');
assert.equal(config.bundle.windows.nsis.installerHooks, undefined);
assert.deepEqual(config.plugins['deep-link'].desktop.schemes, ['bearreader']);
assert.deepEqual(
  config.plugins['deep-link'].mobile.flatMap((m) => m.scheme),
  ['bearreader'],
);
assert.equal(JSON.parse(content('package.json')).version, '1.0.1');
assert.doesNotMatch(content('src/context/AuthContext.tsx'), /refreshSession|onAuthStateChange/);
assert.doesNotMatch(content('src/context/PHContext.tsx'), /posthog\.init/i);
assert.match(content('src/utils/supabase.ts'), /detectSessionInUrl: false/);
for (const route of ['auth', 'auth/callback', 'auth/recovery', 'auth/update', 'link', 'user']) {
  assert.match(content('src/app/' + route + '/page.tsx'), /window\.location\.replace\('\/library'\)/);
}
assert.doesNotMatch(content('src/app/library/components/SettingsMenu.tsx'), /handleUserLogin/);
assert.doesNotMatch(content('src/app/library/components/LibraryEmptyState.tsx'), /navigateToLogin/);
assert.doesNotMatch(content('src/components/settings/IntegrationsPanel.tsx'), /RiSendPlaneLine|RiCloudFill/);
assert.match(content('src/components/SupportLinks.tsx'), /Readest · Discord &amp; Reddit/);
assert.doesNotMatch(content('src/components/settings/ControlPanel.tsx'), /toggleTelemetry/);
assert.doesNotMatch(content('src/components/Providers.tsx'), /initPostHog\(\);/);
assert.match(
  content('src-tauri/gen/android/app/src/main/AndroidManifest.xml'),
  /io.sentry.auto-init" android:value="false"/,
);
assert.deepEqual(
  JSON.parse(content('src-tauri/tauri.windows.conf.json')).bundle.fileAssociations,
  [],
);
assert.ok(content('src-tauri/src/windows/tray.rs').includes('Software\\Bear Reader'));
assert.ok(content('src/services/constants.ts').includes("DATA_SUBDIR = 'Bear Reader'"));
assert.ok(content('src/services/sync/file/layout.ts').includes("SYNC_BASE_DIR = 'Bear Reader'"));
assert.ok(content('src-tauri/src/transfer_file.rs').includes('== "Bear Reader"'));
assert.match(content('src-tauri/capabilities/default.json'), /Bear Reader\/\*\*/);
const about = content('src/components/AboutWindow.tsx');
assert.match(about, /ExplorerBear\/Readest-Fork-Custom/);
assert.match(about, /AGPL v3/);
assert.match(about, /Unofficial fork of Readest/);
const android = 'src-tauri/gen/android/app/';
const main = android + 'src/main/';
const gradle = content(android + 'build.gradle.kts');
for (const key of ['applicationId', 'namespace'])
  assert.ok(gradle.includes(key + ' = "' + id + '"'));
assert.match(content(main + 'res/values/strings.xml'), /name="app_name">Bear Reader/);
assert.ok(
  content(main + 'java/io/github/explorerbear/bearreader/MainActivity.kt').includes(
    'package ' + id,
  ),
);
assert.doesNotMatch(
  content(main + 'AndroidManifest.xml'),
  /android:scheme="(?:readest|com.googleusercontent)|web\.readest\.com/,
);
const icon = readFileSync(resolve(src, '../../scripts/bear/icon.png'));
for (const file of ['public/icon.png', main + 'res/drawable/splash_icon.png']) {
  assert.ok(readFileSync(resolve(src, file)).equals(icon));
}
console.log('Bear Reader identity, storage, attribution and icon checks passed.');
