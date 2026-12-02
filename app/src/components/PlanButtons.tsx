import { Pressable, StyleSheet, Text, View } from "react-native";

import { colors, fonts, radius } from "../theme/tokens";
import { CrownIcon } from "./icons";

type Props = {
  /** "Assinar o PRO" and what it covers, under it. */
  pro: { title: string; scope: string };
  /** The Single Pass ("Só para esta gravação") and what it covers. */
  pass: { title: string; scope: string };
  onChoose: (choice: "pro" | "pass") => void;
};

/**
 * The two ways to pay, one per row: the subscription leads (amber, the crown), the Single Pass is the quiet outline
 * under it. The free-export sheet and the free-recording sheet show the same pair (2026-12-02, Victor), each with the
 * texts of its own context.
 */
export function PlanButtons({ pro, pass, onChoose }: Props) {
  return (
    <View style={styles.actions}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={pro.title}
        accessibilityHint={pro.scope}
        onPress={() => onChoose("pro")}
        style={({ pressed }) => [styles.pro, pressed && { opacity: 0.85 }]}
      >
        {/* Centered like the Single Pass under it: the crown sits beside the title. */}
        <View style={styles.proHead}>
          <CrownIcon color={colors.onAccent} size={20} />
          <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8} style={styles.proTitle}>
            {pro.title}
          </Text>
        </View>
        <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8} style={styles.proScope}>
          {pro.scope}
        </Text>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={pass.title}
        accessibilityHint={pass.scope}
        onPress={() => onChoose("pass")}
        style={({ pressed }) => [styles.pass, pressed && { opacity: 0.85 }]}
      >
        <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8} style={styles.passText}>
          {pass.title}
        </Text>
        <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8} style={styles.passScope}>
          {pass.scope}
        </Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  actions: { gap: 8 },
  pro: {
    minHeight: 66,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: radius.button,
    backgroundColor: colors.accent,
    paddingHorizontal: 18,
    paddingVertical: 10,
  },
  proHead: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    maxWidth: "100%",
  },
  proTitle: {
    flexShrink: 1,
    fontFamily: fonts.bodyBold,
    fontSize: 18,
    color: colors.onAccent,
  },
  proScope: {
    fontFamily: fonts.bodySemi,
    fontSize: 13,
    color: colors.onAccent,
    opacity: 0.75,
    marginTop: 1,
    textAlign: "center",
  },
  pass: {
    minHeight: 52,
    borderRadius: radius.button,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  passText: { fontFamily: fonts.bodySemi, fontSize: 15, color: colors.soft },
  passScope: {
    fontFamily: fonts.body,
    fontSize: 12,
    color: colors.muted,
    marginTop: 2,
  },
});
