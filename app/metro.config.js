const { getDefaultConfig } = require('expo/metro-config');

// With the upload key (EAS production) each bundle gets the id that ties its stacks to its source map in PostHog.
module.exports = process.env.POSTHOG_CLI_API_KEY
  ? require('posthog-react-native/metro').getPostHogExpoConfig(__dirname)
  : getDefaultConfig(__dirname);
