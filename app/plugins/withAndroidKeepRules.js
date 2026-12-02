/**
 * Keep rules for the Android release build (R8). Without them R8 drops constructors that libraries only reach through
 * reflection, and the release app closes on launch:
 *   - WorkManager builds its Room database (`WorkDatabase_Impl`) by name;
 *   - ML Kit (pose detection) creates its component registrars by name;
 *   - MediaPipe (Modo Foco's person detector) is reached from native code and protobuf by name;
 *   - LiteRT (Seguir a Bola's ball model) is reached from its native code by name, the GPU delegate too;
 *   - Media3 (clip export) holds an android.media.metrics.LogSessionId (Android 12+) in a few classes. R8 merged those
 *     classes, retyped the field to Object and cast it back, and the cast fails on Android 11 and older even for null
 *     (NoClassDefFoundError): no clip could be exported there (OnePlus 8 Pro, Test Lab Pixel 5 and moto g play).
 * Appended to android/app/proguard-rules.pro at prebuild, once.
 */
const fs = require('fs');
const path = require('path');
const { withDangerousMod } = require('expo/config-plugins');

const MARKER = '# reprize: keep rules (withAndroidKeepRules)';
const RULES = `
${MARKER}
-keep class * extends androidx.room.RoomDatabase { <init>(); }
-keep class androidx.work.impl.** { *; }
-keep class * implements com.google.firebase.components.ComponentRegistrar { <init>(); }
-keep class com.google.mlkit.** { <init>(...); }
-keep class com.google.android.gms.internal.mlkit_vision_** { *; }
`;

const MEDIAPIPE_MARKER = '# reprize: keep rules, mediapipe 2 (withAndroidKeepRules)';
const MEDIAPIPE_RULES = `
${MEDIAPIPE_MARKER}
-keep class com.google.mediapipe.** { *; }
-keep class com.google.protobuf.** { *; }
-keep class com.google.common.flogger.** { *; }
-dontwarn com.google.mediapipe.proto.**
-dontwarn com.google.auto.value.**
`;

const LITERT_MARKER = '# reprize: keep rules, litert (withAndroidKeepRules)';
const LITERT_RULES = `
${LITERT_MARKER}
-keep class org.tensorflow.lite.** { *; }
-dontwarn org.tensorflow.lite.**
`;

const MEDIA3_MARKER = '# reprize: keep rules, media3 LogSessionId (withAndroidKeepRules)';
const MEDIA3_RULES = `
${MEDIA3_MARKER}
-keep,allowobfuscation,allowshrinking class androidx.media3.** { android.media.metrics.LogSessionId *; }
`;

module.exports = function withAndroidKeepRules(config) {
  return withDangerousMod(config, [
    'android',
    (cfg) => {
      const file = path.join(cfg.modRequest.platformProjectRoot, 'app', 'proguard-rules.pro');
      const current = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
      let next = current;
      if (!next.includes(MARKER)) next += RULES;
      if (!next.includes(MEDIAPIPE_MARKER)) next += MEDIAPIPE_RULES;
      if (!next.includes(LITERT_MARKER)) next += LITERT_RULES;
      if (!next.includes(MEDIA3_MARKER)) next += MEDIA3_RULES;
      if (next !== current) fs.writeFileSync(file, next);
      return cfg;
    },
  ]);
};
