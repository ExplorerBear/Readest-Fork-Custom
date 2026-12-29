// Applied only to the isolated Bear Reader build. No runtime opt-in.
export function prepareGuest({ change, write }) {
  change("src/components/AboutWindow.tsx", "{!updateStatus && (", "{appService?.hasUpdater && !updateStatus && (");
  change("src/helpers/updater.ts", "async (isAutoCheck = true) => {", "async (isAutoCheck = true) => {\n  if (isAutoCheck) return false;");
  write(
    'src/context/AuthContext.tsx',
    `'use client';
import type { ReactNode } from 'react';
import type { User } from '@supabase/supabase-js';

// Remove only the old official session, never book data or custom providers.
if (typeof window !== 'undefined') {
  for (const key of ['user', 'token', 'refresh_token', 'sb-readest-auth-token',
    'sb-readest-auth-token-code-verifier', 'sb-readest-auth-token-user']) {
    try { localStorage.removeItem(key); } catch { /* Storage unavailable */ }
  }
}
const guest = {
  user: null as User | null,
  token: null as string | null,
  login: (_token: string, _user: User) => {},
  logout: async () => {},
  refresh: async () => false,
};
export const AuthProvider = ({ children }: { children: ReactNode }) => <>{children}</>;
export const useAuth = () => guest;
`,
  );
  // Keep the existing API shape without persistence, refresh or transport.
  write(
    'src/utils/supabase.ts',
    `import { createClient } from '@supabase/supabase-js';
export const supabase = createClient('https://disabled.invalid', 'disabled', {
  auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  global: { fetch: async () => new Response('{"message":"Account disabled"}', { status: 403 }) },
});
export const createSupabaseClient = (_accessToken?: string) => supabase;
export const createSupabaseAdminClient = () => supabase;
`,
  );
  change(
    'src/utils/access.ts',
    /export const getAccessToken = [\s\S]*?(?=export const validateUserAndToken)/,
    'export const getAccessToken = async (): Promise<string | null> => null;\n' +
      'export const getSignedInToken = (): string | null => null;\n' +
      'export const getUserID = async (): Promise<string | null> => null;\n\n',
  );
  const routes = [
    'auth',
    'auth/callback',
    'auth/error',
    'auth/update',
    'auth/recovery',
    'link',
    'user',
    'user/subscription/success',
  ];
  for (const route of routes) {
    write(
      'src/app/' + route + '/page.tsx',
      `'use client';
import { useEffect } from 'react';
export default function GuestOnly() {
  useEffect(() => { window.location.replace('/library'); }, []);
  return null;
}
`,
    );
  }
  change('src/app/library/page.tsx', /    const initLogin = async[\s\S]*?\n    };\n/, '');
  change('src/app/library/page.tsx', /^    initLogin\(\).*$/m, '');
  change(
    'src/utils/nav.ts',
    /(export const navigateTo(?:Login|Profile|ResetPassword|UpdatePassword) = .*?=> \{)[\s\S]*?\n};/g,
    '$1};',
  );
  change(
    'src/app/library/components/SettingsMenu.tsx',
    / : \(\s*<MenuItem label=\{_\('Sign In'\)\}[^]*?<\/MenuItem>\s*\)}/,
    ' : null}',
  );
  change(
    'src/app/library/components/LibraryEmptyState.tsx',
    /\{!user && \(\s*<button[\s\S]+?navigateToLogin\(router\)[\s\S]+?<\/button>\s*\)}/,
    '',
  );
  change(
    'src/components/settings/IntegrationsPanel.tsx',
    /<CloudProviderRow\s+icon=\{RiCloudFill\}\s+title=\{_\('Readest Cloud'\)\}[\s\S]*?\/>/,
    '',
  );
  write(
    'src/context/PHContext.tsx',
    `'use client';
import type { ReactNode } from 'react';
export const initPostHog = () => {};
export const CSPostHogProvider = ({ children }: { children: ReactNode }) => <>{children}</>;
`,
  );
  change('src/components/Providers.tsx', /      const hadSettingsFilePromise = [^\n]+\n/, '');
  change(
    'src/components/Providers.tsx',
    /        const hadSettingsFile = await [\s\S]*?        initPostHog\(\);/,
    '        settings.telemetryEnabled = false;',
  );
  change('src/services/constants.ts', 'telemetryEnabled: true', 'telemetryEnabled: false');
  change(
    'src/components/settings/ControlPanel.tsx',
    /<BoxedList title=\{_\('Privacy'\)\} data-setting-id='settings.control.telemetry'>[\s\S]*?<\/BoxedList>/,
    '',
  );
  change('src-tauri/src/sentry_config.rs', 'dsn_from_env(option_env!("SENTRY_DSN"))', 'None');
  change(
    'src-tauri/gen/android/app/src/main/AndroidManifest.xml',
    /android:name="io.sentry.dsn" android:value="[^"]+"/,
    'android:name="io.sentry.auto-init" android:value="false"',
  );
  change(
    'src/components/SupportLinks.tsx',
    "{_('Get Help from the Readest Community')}",
    'Bear Reader · GitHub / Readest · Discord &amp; Reddit',
  );
  change(
    'src/components/AboutWindow.tsx',
    '<LegalLinks />',
    '<p className="text-center text-xs">Readest · upstream service policies</p><LegalLinks />',
  );
  change(
    'src/app/library/page.tsx',
    'const { token, user } = useAuth();',
    'const { user } = useAuth();',
  );
  removeUnused(change);
  hideAccountTransfer(change);
}

export function hideAccountTransfer(change) {
  change('src/components/settings/IntegrationsPanel.tsx',
    /  RiSendPlaneLine,\n|<IntegrationRow\s+icon=\{RiSendPlaneLine\}\s+title=\{_\('Send to Readest'\)\}[\s\S]*?\/>/g, '');
}

export function removeUnused(change) {
  change('src/utils/access.ts', /^import .*isWebAppPlatform.*\n/m, '');
  change(
    'src/utils/nav.ts',
    /(\bexport const navigateTo\w+ = \()router: (ReturnType<typeof useRouter>)(, section\?: string)?\) => \{\};/g,
    (_, prefix, type, section) =>
      prefix + '_router: ' + type + (section ? ', _section?: string' : '') + ') => {};',
  );
  change(
    'src/app/library/components/SettingsMenu.tsx',
    /PiUserCircle, |navigateToLogin, |  const handleUserLogin = [\s\S]*?\n  };\n/g,
    '',
  );
  change(
    'src/app/library/components/LibraryEmptyState.tsx',
    /^(?:import .*(?:clsx|MdChevronRight|useAppRouter|useAuth|navigateToLogin).*|  const .* = (?:useAuth|useAppRouter)\(\);)\n/gm,
    '',
  );
  change(
    'src/components/settings/IntegrationsPanel.tsx',
    /^  (?:RiCloudFill,|getReadestCloudRowStatus,|const readestStatus = [\s\S]*?\n  }\);)\n/gm,
    '',
  );
  change('src/components/SupportLinks.tsx', /^.*useTranslation.*\n/gm, '');
  change(
    'src/components/settings/ControlPanel.tsx',
    /^import .*optInTelemetry.*\n|^  const \[isTelemetryEnabled.*\n|^  const toggleTelemetry = [\s\S]*?\n  };\n/gm,
    '',
  );
  change(
    'src/components/Providers.tsx',
    /, initPostHog|import \{\n  getTelemetryDecision,[\s\S]*?from '@\/utils\/telemetry';|^import .* (?:SETTINGS_FILENAME|AppService|SystemSettings) .*;\n|^\/\/ PostHog telemetry[\s\S]*?^\};\n/gm,
    '',
  );
}
