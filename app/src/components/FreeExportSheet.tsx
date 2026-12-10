import { Image } from "expo-image";
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { isFocusSupported } from "../../modules/replay-camera";
import type { FreeLosses } from "../share/exportOptions";
import { useT } from "../i18n/useT";
import { colors, fonts, radius } from "../theme/tokens";
import {
  CheckIcon,
  ClipIcon,
  CloseIcon,
  CrownIcon,
  MutedIcon,
  SoundIcon,
} from "./icons";
import { useClipThumbnail } from "./useClipThumbnail";
import { GlassButton } from "./GlassButton";
import { PlanButtons } from "./PlanButtons";

/** `pro`: subscribe to PRO ("Assinar o PRO") · `pass`: the Single Pass for the whole recording ("Só para esta gravação") · `go`: export on the free plan · `cancel`: nothing. */
export type FreeExportChoice = "pro" | "pass" | "go" | "cancel";

/**
 * What opened the sheet, which its title speaks to: Salvar ("Salve…"), Enviar ("Envie…"), or the PRO card of a
 * recording (`unlock`: nothing is being exported, so there is no "Continuar no plano grátis").
 */
export type FreeExportKind = "save" | "share" | "unlock";

type Props = {
  visible: boolean;
  kind: FreeExportKind;
  /** What this clip uses that only PRO takes into the video: those items come first, marked. */
  losses: FreeLosses;
  /** A frame of the clip for the two previews; without one they show a plain frame. */
  preview?: { path: string; atMs: number } | null;
  /** How many clips the recording has: what the Single Pass unlocks. */
  clips: number;
  onChoose: (choice: FreeExportChoice) => void;
  /** The sheet is fully gone (iOS only: Android has no such event). */
  onDismissed?: () => void;
};

type Item = { key: "sound" | "focus" | "quality"; used: boolean };

const FREE_KEY = {
  sound: "freeExport.freeSound",
  focus: "freeExport.freeFocus",
  quality: "freeExport.freeQuality",
} as const;
const PRO_KEY = {
  sound: "freeExport.proSound",
  focus: "freeExport.proFocus",
  quality: "freeExport.proQuality",
} as const;

type CardProps = {
  pro: boolean;
  items: Item[];
  thumb: string | undefined;
  focus: boolean;
};

/**
 * One preview of the clip: the frame as that plan exports it (free: HD, muted; PRO: Full HD, sound and the Modo Foco
 * frame when the clip uses it; both with the app mark) and the things that change, side by side with the other plan.
 */
function PlanCard({ pro, items, thumb, focus }: CardProps) {
  const { t } = useT();
  const labels = items.map((i) => t(pro ? PRO_KEY[i.key] : FREE_KEY[i.key]));
  const plan = t(pro ? "freeExport.colPro" : "freeExport.colFree");
  return (
    <View
      style={[styles.card, pro && styles.cardPro]}
      accessible
      accessibilityLabel={t("freeExport.cardA11y", {
        plan,
        items: labels.join(", "),
      })}
    >
      <View style={[styles.thumb, !pro && styles.thumbFree]}>
        {thumb ? (
          <Image
            testID="export-preview-frame"
            source={{ uri: thumb }}
            style={StyleSheet.absoluteFill}
            contentFit="cover"
          />
        ) : (
          <ClipIcon color={colors.border} size={28} />
        )}
        {pro && focus ? <View style={styles.focusFrame} /> : null}
        <View style={styles.badge}>
          <Text style={[styles.badgeText, pro && { color: colors.accent }]}>
            {t(pro ? "freeExport.proQuality" : "freeExport.freeQuality")}
          </Text>
        </View>
        <View style={styles.soundBadge}>
          {pro ? (
            <SoundIcon color={colors.accent} size={14} />
          ) : (
            <MutedIcon color={colors.soft} size={14} />
          )}
        </View>
        {/* Every plan exports with the app mark (2026-11-23): both previews show it. */}
        <Text style={styles.mark}>Reprize</Text>
      </View>
      <View style={styles.cardHeadRow}>
        {pro ? <CrownIcon color={colors.accent} size={14} /> : null}
        <Text style={[styles.cardHead, pro && styles.cardHeadPro]}>{plan}</Text>
      </View>
      <View style={styles.items}>
        {items.map((i, n) => {
          // The free plan never has Modo Foco: its line is always crossed out, like a lost sound.
          const marked = i.used || (!pro && i.key === "focus");
          return (
            <View key={i.key} style={styles.item}>
              <View style={styles.itemIcon}>
                {pro ? (
                  <CheckIcon color={colors.accent} size={14} />
                ) : marked ? (
                  <CloseIcon color={colors.warning} size={12} />
                ) : (
                  <Text style={styles.dash}>–</Text>
                )}
              </View>
              <Text
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.8}
                style={[
                  styles.itemText,
                  pro && styles.itemTextPro,
                  marked && (pro ? styles.itemUsedPro : styles.itemUsedFree),
                ]}
              >
                {labels[n]}
              </Text>
            </View>
          );
        })}
      </View>
    </View>
  );
}

/**
 * The full notice before a free recording leaves the app for the first time (save, share, a batch): the clip twice, as
 * PRO (first, highlighted) and as the free plan export it, what this clip has that the free video leaves out first in
 * each list, and the ways to unlock it. Later exports of the same recording go on with no notice.
 */
export function FreeExportSheet({
  visible,
  kind,
  losses,
  preview,
  clips,
  onChoose,
  onDismissed,
}: Props) {
  const { t } = useT();
  const thumb = useClipThumbnail(
    preview ? preview.path : "",
    preview ? preview.atMs : 0,
  );
  const all: Item[] = [
    { key: "sound", used: losses.sound },
    // Modo Foco only where the phone has it (iPhone): never sold where it does not exist.
    ...(isFocusSupported()
      ? [{ key: "focus" as const, used: losses.focus }]
      : []),
    { key: "quality", used: false },
  ];
  // What this clip uses first: that is what the player cares about.
  const items = [...all.filter((i) => i.used), ...all.filter((i) => !i.used)];
  const passScope = t("freeExport.passScope", { count: clips });
  return (
    <Modal
      transparent
      animationType="slide"
      visible={visible}
      onRequestClose={() => onChoose("cancel")}
      onDismiss={onDismissed}
      supportedOrientations={["portrait", "landscape"]}
    >
      <View style={styles.backdrop}>
        <Pressable
          accessibilityLabel={t("common.cancel")}
          style={StyleSheet.absoluteFill}
          onPress={() => onChoose("cancel")}
        />
        <SafeAreaView edges={["bottom"]} style={styles.sheet}>
          <View style={styles.grabber} />
          <GlassButton
            accessibilityRole="button"
            accessibilityLabel={t("common.cancel")}
            hitSlop={8}
            onPress={() => onChoose("cancel")}
            style={styles.close}
          >
            <CloseIcon color={colors.soft} size={18} />
          </GlassButton>

          {/* Scrolls when the phone lies down and the whole sheet does not fit; the actions stay in view. */}
          <ScrollView
            style={styles.body}
            contentContainerStyle={styles.bodyContent}
            bounces={false}
          >
            {/* One line on every phone: the font shrinks to fit rather than wrap. */}
            <Text
              accessibilityRole="header"
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.6}
              style={styles.title}
            >
              {t(
                kind === "share"
                  ? "freeExport.titleShare"
                  : kind === "unlock"
                    ? "freeExport.titleUnlock"
                    : "freeExport.titleSave",
              )}
            </Text>
            {/* PRO first, on the left, and the one that stands out (2026-12-02, Victor). */}
            <View style={styles.cards}>
              <PlanCard pro items={items} thumb={thumb} focus={losses.focus} />
              <PlanCard
                pro={false}
                items={items}
                thumb={thumb}
                focus={losses.focus}
              />
            </View>
          </ScrollView>

          <View style={styles.actions}>
            {/* The subscription leads (amber, the crown); the Single Pass is the quiet outline under it. */}
            <PlanButtons
              proScope={t("freeExport.proScope")}
              pass={{ title: t("freeExport.pass"), scope: passScope }}
              onChoose={onChoose}
            />
            {kind !== "unlock" ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t("freeExport.go")}
                hitSlop={8}
                onPress={() => onChoose("go")}
                style={styles.link}
              >
                <Text style={styles.linkText}>{t("freeExport.go")}</Text>
              </Pressable>
            ) : null}
          </View>
        </SafeAreaView>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    justifyContent: "flex-end",
    backgroundColor: "rgba(0,0,0,0.6)",
  },
  sheet: {
    maxHeight: "94%",
    backgroundColor: colors.surface,
    borderTopLeftRadius: radius.sheet,
    borderTopRightRadius: radius.sheet,
    paddingHorizontal: 20,
    paddingTop: 10,
    paddingBottom: 12,
  },
  grabber: {
    alignSelf: "center",
    width: 40,
    height: 4,
    borderRadius: 2,
    backgroundColor: colors.border,
  },
  close: {
    position: "absolute",
    top: 12,
    right: 12,
    zIndex: 1,
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: "center",
    justifyContent: "center",
  },
  body: { flexGrow: 0 },
  bodyContent: { gap: 12, paddingTop: 10, paddingBottom: 4 },
  title: {
    fontFamily: fonts.displayBold,
    fontSize: 26,
    lineHeight: 28,
    color: colors.text,
    marginRight: 40,
  },
  cards: { flexDirection: "row", gap: 10, marginTop: 2 },
  card: {
    flex: 1,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.ground,
    overflow: "hidden",
  },
  cardPro: {
    borderWidth: 2,
    borderColor: colors.accent,
    backgroundColor: "rgba(255,176,0,0.08)",
  },
  thumb: {
    aspectRatio: 16 / 10,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.surface,
    overflow: "hidden",
  },
  // The free preview steps back so the PRO one reads first.
  thumbFree: { opacity: 0.6 },
  focusFrame: {
    position: "absolute",
    top: "14%",
    bottom: "14%",
    left: "30%",
    right: "30%",
    borderWidth: 1.5,
    borderColor: colors.accent,
    borderRadius: 10,
  },
  badge: {
    position: "absolute",
    top: 6,
    left: 6,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
    backgroundColor: "rgba(10,10,10,0.75)",
  },
  badgeText: {
    fontFamily: fonts.bodyBold,
    fontSize: 10,
    letterSpacing: 0.5,
    color: colors.text,
  },
  soundBadge: {
    position: "absolute",
    top: 6,
    right: 6,
    width: 22,
    height: 22,
    borderRadius: 11,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(10,10,10,0.75)",
  },
  mark: {
    position: "absolute",
    right: 6,
    bottom: 4,
    fontFamily: fonts.bodyBold,
    fontSize: 9,
    color: "rgba(255,255,255,0.85)",
  },
  cardHeadRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 10,
    paddingTop: 8,
    minHeight: 26,
  },
  cardHead: {
    fontFamily: fonts.bodyBold,
    fontSize: 11,
    letterSpacing: 1,
    color: colors.muted,
  },
  items: { paddingHorizontal: 10, paddingTop: 4, paddingBottom: 10, gap: 2 },
  item: { flexDirection: "row", alignItems: "center", gap: 6, minHeight: 24 },
  itemIcon: { width: 14, alignItems: "center" },
  dash: { fontFamily: fonts.bodySemi, fontSize: 13, color: colors.muted },
  itemText: {
    flex: 1,
    fontFamily: fonts.bodySemi,
    fontSize: 13,
    color: colors.muted,
  },
  cardHeadPro: { fontSize: 13, color: colors.accent },
  itemTextPro: { color: colors.text },
  // Orange, the app's warning color: red (rec) only ever means "recording".
  itemUsedFree: { fontFamily: fonts.bodyBold, color: colors.warning },
  itemUsedPro: { fontFamily: fonts.bodyBold },
  actions: { gap: 8, marginTop: 14 },
  link: { minHeight: 44, alignItems: "center", justifyContent: "center" },
  linkText: { fontFamily: fonts.bodySemi, fontSize: 14, color: colors.soft },
});
