import { androidOverrides } from "../locales/android";
import { en } from "../locales/en";
import { ptBR } from "../locales/pt-BR";
import { overlay } from "..";

/** Every [path, value] of a nested catalog, plurals as one leaf. */
function leaves(o: unknown, prefix = ""): [string, unknown][] {
  if (typeof o !== "object" || o === null || "other" in o) return [[prefix, o]];
  return Object.entries(o).flatMap(([k, v]) =>
    leaves(v, prefix ? `${prefix}.${k}` : k),
  );
}

const base = { en, "pt-BR": ptBR } as const;

test.each(["en", "pt-BR"] as const)(
  "every Android text replaces an existing one of the same shape (%s)",
  (locale) => {
    const known = new Map(leaves(base[locale]));
    for (const [path, value] of leaves(androidOverrides[locale])) {
      expect(known.has(path)).toBe(true);
      expect(typeof value).toBe(typeof known.get(path));
    }
  },
);

test("Android texts keep the same placeholders", () => {
  for (const locale of ["en", "pt-BR"] as const) {
    const known = new Map(leaves(base[locale]));
    for (const [path, value] of leaves(androidOverrides[locale])) {
      const marks = (v: unknown) =>
        (JSON.stringify(v).match(/%\{\w+\}/g) ?? []).sort();
      expect([path, marks(value)]).toEqual([path, marks(known.get(path))]);
    }
  }
});

test("the overlay replaces what it names and keeps the rest", () => {
  const merged = overlay(ptBR, androidOverrides["pt-BR"]);
  expect(merged.common.openSettings).toBe("Abrir Configurações");
  expect(merged.common.cancel).toBe(ptBR.common.cancel);
  expect(merged.games).toBe(ptBR.games); // a group with no Android text
  expect(merged.setup.off).toBe(ptBR.setup.off);
  expect(ptBR.common.openSettings).toBe("Abrir Ajustes");
});

/** iOS only: the Apple Watch tiles and its help, and the diagnostics, never shown on Android. */
const IOS_ONLY = /^setup\.(watch|summaryWatch)|^diag\./;
/** "Ajustes" that is the app's own settings screen, not the system's. */
const OWN_SETTINGS = /^setup\.(summary|dockSettings|settings|settingsTipTitle|openSettings)$|^account\.title$/;

test.each(["en", "pt-BR"] as const)(
  "no Android text names the iPhone or an iOS place (%s)",
  (locale) => {
    const apple = /iphone|ipad|\bios\b|app store|control center|central de controle|app fotos|photos app|\bto photos\b|airdrop|siri|local network|rede local/i;
    const found = leaves(overlay<unknown>(base[locale], androidOverrides[locale]))
      .filter(([path]) => !IOS_ONLY.test(path))
      .filter(([path, value]) => {
        const text = JSON.stringify(value);
        return apple.test(text) || (locale === "pt-BR" && /\b(em|nos|abra|abrir) ajustes\b/i.test(text) && !OWN_SETTINGS.test(path));
      })
      .map(([path, value]) => `${path}: ${JSON.stringify(value)}`);
    expect(found).toEqual([]);
  },
);
