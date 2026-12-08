/**
 * Dynamic config on top of app.json.
 *
 * Apple only lets one developer team register a given bundle id, so each person who builds on their own Mac/Apple ID
 * needs their own id and team. Set them in app/.env.local (git-ignored) or in the shell:
 *
 *   REPRIZE_BUNDLE_ID=com.yourname.reprize   iOS bundle id and Android package (the watch app becomes <id>.watch)
 *   REPRIZE_APPLE_TEAM_ID=ABCDE12345         your Apple development team id
 *
 * The old REPPLAY_* and LANCE_* names still work, so an existing .env.local keeps building.
 *
 * With nothing set, the values from app.json are used unchanged.
 *
 * RevenueCat public SDK keys (never secret keys), read into extra.revenueCat:
 *
 *   REPRIZE_RC_IOS_KEY=appl_...            iOS key
 *   REPRIZE_RC_ANDROID_KEY=goog_...        Android key
 *   REPRIZE_RC_TEST_KEY=test_...           Test Store key, used only in development builds (__DEV__); left out of EAS production builds
 *
 * The old REPPLAY_RC_* and LANCE_RC_* names still work, so an existing .env.local keeps working.
 *
 * With no key the app runs as free and the paywall reports an error.
 *
 * Anonymous usage metrics (PostHog, US cloud: the app is used in Brazil and the US), read into extra.posthog:
 *
 *   REPRIZE_POSTHOG_KEY=phc_...            project API key (public, write-only)
 *   REPRIZE_POSTHOG_HOST=https://...       optional; defaults to https://us.i.posthog.com (EU cloud: https://eu.i.posthog.com)
 *
 * The host must be the region the PostHog project was created in, or nothing arrives. In the project, turn
 * "IP data capture" off (Settings > Project > General): US projects capture it by default.
 *
 * With no key the app sends no metrics at all (dev builds, tests, CI).
 *
 * In-app diagnostics (TEMP(diag-remote): the Diagnóstico screen, its log file and its flags), for local test builds:
 *
 *   REPRIZE_DIAGNOSTICS=1                  shows the Diagnóstico link and keeps the log; off when unset
 *
 * EAS production builds never carry it, whatever the env says: the App Store build has no debug screen. The
 * `testflight` profile sets it (team builds on TestFlight, never sent for review).
 *
 * Video import (TEMP(dev-import), src/diag/devImport.ts, 2026-12-03): local builds with REPRIZE_DIAGNOSTICS=1 only.
 * The app's Documents folder shows in the Files app and in Finder, and the Diagnóstico imports a video from its
 * "importar" folder as a recording of a chosen sport (to try Bola on clips recorded elsewhere). EAS production AND
 * testflight builds never carry it: no Files access in their Info.plist, and the import is off.
 *
 * Field-test unlock (TEMP(field-test), src/payments/fieldTest.ts), for local test builds:
 *
 *   REPRIZE_FIELD_TEST_UNLOCK=1            every paid feature works on the free plan; off when unset
 *
 * EAS production and testflight builds never carry it: they always lock and show the paywall (TestFlight purchases
 * are free sandbox purchases).
 *
 * Supabase (sharing recordings), read into extra.supabase. Both values are public:
 *
 *   REPRIZE_SUPABASE_URL=https://<ref>.supabase.co
 *   REPRIZE_SUPABASE_KEY=sb_publishable_...
 *
 * Accounts (sharing): Sign in with Apple needs nothing here. Google, read into extra.google:
 *
 *   REPRIZE_GOOGLE_IOS_CLIENT_ID=<id>.apps.googleusercontent.com   the iOS OAuth client of the bundle id being built
 *   REPRIZE_GOOGLE_WEB_CLIENT_ID=<id>.apps.googleusercontent.com   the Web OAuth client set in Supabase's Google provider
 *
 * Each bundle id (app.reprize.mobile, app.reprize.develop) has its own iOS client. Without them Google sign-in is off.
 *
 * EAS Update (OTA): an update carries the config computed on the machine that publishes it, where EAS_BUILD_PROFILE is
 * not set, so a plain `eas update` with REPRIZE_DIAGNOSTICS=1 in .env.local would ship the Diagnóstico screen, the
 * field-test unlock and the test_ RevenueCat key to the store app. Always publish with `npm run update:production` or
 * `npm run update:testflight -- --message "..."`: they set the same profile the builds use.
 *
 * Sharing spike 1 (background upload, /spike-upload), for local diagnostics builds only:
 *
 *   REPRIZE_SPIKE_KEY=...                  same value as the SPIKE_KEY secret of the spike-sign function
 */
module.exports = ({ config }) => {
  const bundleId = process.env.REPRIZE_BUNDLE_ID || process.env.REPPLAY_BUNDLE_ID || process.env.LANCE_BUNDLE_ID;
  const teamId = process.env.REPRIZE_APPLE_TEAM_ID || process.env.REPPLAY_APPLE_TEAM_ID || process.env.LANCE_APPLE_TEAM_ID;

  const ios = Object.assign({}, config.ios);
  const android = Object.assign({}, config.android);

  if (bundleId) {
    ios.bundleIdentifier = bundleId;
    android.package = bundleId;
  }
  if (teamId) {
    ios.appleTeamId = teamId;
  }
  ios.usesAppleSignIn = true;

  const googleIos = process.env.REPRIZE_GOOGLE_IOS_CLIENT_ID;
  const plugins = (config.plugins || []).concat(['expo-apple-authentication']);
  if (googleIos) {
    // The iOS client id reversed: Google sends the sign-in back to the app through this URL scheme.
    const scheme = 'com.googleusercontent.apps.' + googleIos.replace('.apps.googleusercontent.com', '');
    plugins.push(['@react-native-google-signin/google-signin', { iosUrlScheme: scheme }]);
  }

  // The test_ key is development-only (see pickApiKey), so EAS production builds do not carry it at all.
  // `testflight` (eas.json): the store build with the Diagnóstico screen on, for team testing before a release (it
  // shows the features still behind diagnostics, such as sharing). It is never submitted for App Store review.
  const profile = process.env.EAS_BUILD_PROFILE;
  const production = profile === 'production';
  const storeSigned = production || profile === 'testflight';
  // TEMP(dev-import): local diagnostics builds only (see above).
  const devImport = !storeSigned && process.env.REPRIZE_DIAGNOSTICS === '1';
  if (devImport) {
    ios.infoPlist = Object.assign({}, ios.infoPlist, { UIFileSharingEnabled: true, LSSupportsOpeningDocumentsInPlace: true });
  }
  // Readable stacks in PostHog: source maps are uploaded only by builds that have the upload key (docs/produto/erros.md), so a
  // build without it is exactly as before.
  if (process.env.POSTHOG_CLI_API_KEY) plugins.push('posthog-react-native/expo');
  const extra = Object.assign({}, config.extra, {
    revenueCat: {
      ios: process.env.REPRIZE_RC_IOS_KEY || process.env.REPPLAY_RC_IOS_KEY || process.env.LANCE_RC_IOS_KEY,
      android: process.env.REPRIZE_RC_ANDROID_KEY || process.env.REPPLAY_RC_ANDROID_KEY || process.env.LANCE_RC_ANDROID_KEY,
      test: storeSigned ? undefined : process.env.REPRIZE_RC_TEST_KEY || process.env.REPPLAY_RC_TEST_KEY || process.env.LANCE_RC_TEST_KEY,
    },
    posthog: {
      key: process.env.REPRIZE_POSTHOG_KEY || process.env.REPPLAY_POSTHOG_KEY,
      host: process.env.REPRIZE_POSTHOG_HOST || 'https://us.i.posthog.com',
    },
    diagnostics: !production && process.env.REPRIZE_DIAGNOSTICS === '1',
    fieldTestUnlockAll: !storeSigned && process.env.REPRIZE_FIELD_TEST_UNLOCK === '1',
    devImport: devImport,
    supabase: {
      url: process.env.REPRIZE_SUPABASE_URL,
      key: process.env.REPRIZE_SUPABASE_KEY,
    },
    google: {
      iosClientId: googleIos,
      webClientId: process.env.REPRIZE_GOOGLE_WEB_CLIENT_ID,
    },
    spikeKey: !storeSigned && process.env.REPRIZE_DIAGNOSTICS === '1' ? process.env.REPRIZE_SPIKE_KEY : undefined,
  });

  return Object.assign({}, config, { ios: ios, android: android, extra: extra, plugins: plugins });
};
