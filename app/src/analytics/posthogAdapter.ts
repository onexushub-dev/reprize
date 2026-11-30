import { PostHog } from 'posthog-react-native';

import type { AnalyticsAdapter } from './core';
import { scrubException } from './scrub';

/**
 * The only file that talks to the vendor SDK. Everything that could identify or follow a person is off: no person
 * profiles, no GeoIP, no autocapture of touches, no session replay. On: the SDK's app lifecycle events
 * (installed, updated, opened, backgrounded) and screen views by route pattern, which PostHog's built-in dashboards
 * need for users, sessions and devices. The SDK starts from the install id, so retention is counted per install and
 * nothing links an install to a person. Country is not known (no IP, no GeoIP); `$locale` and `$timezone` stand in.
 * Errors nobody caught are sent too, as type and stack: `before_send` takes their messages out (scrub.ts). The SDK's native
 * crash plugin is left out on purpose, as it sends messages on its own path; src/analytics/exits.ts stands in on Android.
 */
export function createPostHogAdapter(o: { key: string; host: string; installId: string }): AnalyticsAdapter & { flush(): Promise<void> } {
  const client = new PostHog(o.key, {
    host: o.host,
    personProfiles: 'never',
    disableGeoip: true,
    captureAppLifecycleEvents: true,
    enableSessionReplay: false,
    errorTracking: { autocapture: { uncaughtExceptions: true, unhandledRejections: true, console: false }, exceptionSteps: { enabled: false } },
    before_send: scrubException,
    // The SDK only receives events: no flags, surveys or remote config are asked of the server.
    preloadFeatureFlags: false,
    disableSurveys: true,
    disableRemoteConfig: true,
    bootstrap: { distinctId: o.installId },
  });
  return {
    capture: (name, props) => void client.capture(name, props),
    screen: (name) => void client.screen(name),
    exception: (error, props) => void client.captureException(error, props),
    flush: () => client.flush(),
    setEnabled: (on) => void (on ? client.optIn() : client.optOut()),
  };
}
