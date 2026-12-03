// TEMP(diag-remote): field-test diagnostics; this whole file goes with its commit.
import * as Clipboard from 'expo-clipboard';
import { Directory, File, Paths } from 'expo-file-system';
import { Redirect, router } from 'expo-router';
import { shareAsync } from 'expo-sharing';
import { useEffect, useRef, useState } from 'react';
import { Alert, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import {
  DIAG_AREAS,
  type DiagArea,
  DIAGNOSTICS_ENABLED,
  diag,
  diagClear,
  diagFileUri,
  diagSubscribe,
  diagText,
  parseLine,
} from '../diag/diagLog';
import { cutClip, labEvalAndroid } from '../../modules/replay-camera';
import { DEV_IMPORT_ENABLED, IMPORT_FOLDER, IMPORT_SPORTS, importableVideos, importVideo, sportLabel } from '../diag/devImport';
import { energyBlocks, energyText } from '../diag/energyTest';
import { ballDetPath, ballPath } from '../data/ballFile';
import { focusPath, peoplePath } from '../data/focusFile';
import type { BallSportId } from '../data/schema';
import { repo } from '../data/mmkv';
import { applyLabVariants, ballMaxWidth, ballMotionTiles, scanSequential } from '../focus/appBallQueue';
import { focusEveryMs } from '../focus/appFocusQueue';
import { colors, fonts, radius } from '../theme/tokens';
import { SHARING_ENABLED } from '../account/flags';
import { clearAllGroups } from '../cloud/shareGroup';
import { clearAllShares } from '../cloud/shareRecording';
import { QrScanner } from '../components/QrScanner';

/** What the log shows: everything, only warnings, or one area (2026-11-08 spec §6). */
type Filter = 'TODOS' | 'ALERTAS' | DiagArea;

/**
 * Diagnóstico (field tests; temporary, Portuguese only): the in-app log, filtered by area, and its file for the share
 * sheet (AirDrop to the Mac, WhatsApp…). As much of the screen as possible goes to the lines.
 */
export default function Diag() {
  // Builds without REPRIZE_DIAGNOSTICS=1 have no such screen: a deep link lands on the home screen.
  if (!DIAGNOSTICS_ENABLED) return <Redirect href="/" />;
  return <DiagScreen />;
}

/**
 * TEMP(lab-4k, plan docs/superpowers/plans/2026-11-12-4k-analysis-speed-test-plan.md, step 8): the speed test's
 * variants. Switching one makes the next Jogadores / Bola of a clip run again with it (its own cache), and the analysis
 * lines below say which variant ran. Nothing else in the app changes.
 */
function LabSwitches() {
  const [ball, setBall] = useState(() => ballMaxWidth());
  const [every, setEvery] = useState(() => focusEveryMs());
  const pickBall = (v: number) => {
    repo.setPrefs({ labBallMaxWidth: v });
    applyLabVariants();
    setBall(v);
  };
  const pickEvery = (v: number) => {
    repo.setPrefs({ labFocusEveryMs: v });
    setEvery(v);
  };
  // TEMP(lab-motion): Bola with only the tiles where the picture changed (lab tests 53 and 54), against every tile.
  const [motion, setMotion] = useState(() => (ballMotionTiles() ? 1 : 0));
  const pickMotion = (v: number) => {
    repo.setPrefs({ labBallMotionTiles: v === 1 });
    applyLabVariants();
    setMotion(v);
  };
  // TEMP(lab-pass): Bola on a clip with no Jogadores yet runs both detectors on each frame; this times the two ways.
  const [sequential, setSequential] = useState(() => (scanSequential() ? 1 : 0));
  const pickSequential = (v: number) => {
    repo.setPrefs({ labScanSequential: v === 1 });
    setSequential(v);
  };
  const row = (label: string, options: [number, string][], value: number, pick: (v: number) => void) => (
    <View style={styles.labRow}>
      <Text style={styles.labLabel}>{label}</Text>
      {options.map(([v, text]) => (
        <Pressable
          key={v}
          accessibilityRole="button"
          accessibilityState={{ selected: value === v }}
          onPress={() => pick(v)}
          hitSlop={{ top: 8, bottom: 8 }}
          style={[styles.filter, value === v ? styles.filterOn : null]}>
          <Text style={[styles.filterText, value === v ? styles.filterTextOn : null]}>{text}</Text>
        </Pressable>
      ))}
    </View>
  );
  // Every clip back to "never analysed" (the videos stay), so each variant is timed from scratch.
  const resetAll = () =>
    Alert.alert(
      'Zerar as análises?',
      'Jogadores e Bola de todos os clipes voltam a não analisados, sem os arquivos de análise. Os vídeos ficam.',
      [
        { text: 'Cancelar', style: 'cancel' },
        {
          text: 'Zerar',
          style: 'destructive',
          onPress: () => {
            let count = 0;
            for (const { session } of repo.listSessions()) {
              for (const c of repo.listClips(session.id)) {
                for (const path of [focusPath(c.path), peoplePath(c.path), ballPath(c.path), ballDetPath(c.path)]) {
                  try {
                    new File(`file://${path}`).delete();
                  } catch {
                    // never made
                  }
                }
                repo.updateClip(c.id, { focus: undefined, ball: undefined });
                count += 1;
              }
            }
            diag(`Teste 4K: análises zeradas em ${count} clipes`);
          },
        },
      ],
    );
  // TEMP(diag-sharing): every recording back to never shared, to test the share flow again on the same recordings.
  const clearShares = () =>
    Alert.alert(
      'Limpar os compartilhamentos?',
      'Os links ativos são desligados (os vídeos saem da nuvem), os envios param e as gravações voltam a nunca compartilhadas. As gravações e os clipes ficam.',
      [
        { text: 'Cancelar', style: 'cancel' },
        {
          text: 'Limpar',
          style: 'destructive',
          onPress: () => {
            void clearAllGroups().then(() => clearAllShares()).then((count) => diag(`envio: compartilhamentos limpos em ${count} gravações`));
          },
        },
      ],
    );
  return (
    <View style={styles.lab}>
      {row('Bola', [[0, 'Quadro nativo (antes)'], [1920, 'Reduzido a 1920 (padrão)']], ball, pickBall)}
      {row('Jogadores', [[100, '10 fps (antes)'], [200, '5 fps (padrão)']], every, pickEvery)}
      {row('Recortes', [[0, 'Todos (padrão)'], [1, 'Só com movimento']], motion, pickMotion)}
      {row('Passe', [[0, 'Lado a lado (padrão)'], [1, 'Um após o outro']], sequential, pickSequential)}
      <Pressable accessibilityRole="button" onPress={resetAll} hitSlop={8} style={styles.labReset}>
        <Text style={styles.linkSoft}>Zerar análises de todos os clipes</Text>
      </Pressable>
      {SHARING_ENABLED ? (
        <Pressable accessibilityRole="button" onPress={clearShares} hitSlop={8} style={styles.labReset}>
          <Text style={styles.linkSoft}>Limpar compartilhamentos das gravações</Text>
        </Pressable>
      ) : null}
      {SHARING_ENABLED ? <OpenLinkTest /> : null}
      {Platform.OS === 'android' ? <AndroidEval /> : null}
      {DEV_IMPORT_ENABLED ? <DevImport /> : null}
    </View>
  );
}

/**
 * TEMP(diag-sharing): opens a shared link in this very app, from the clipboard or its QR code. With several test builds
 * installed (develop, TestFlight), iOS may hand a tapped link to another one; this skips the choice.
 */
function OpenLinkTest() {
  const [scanning, setScanning] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const opening = useRef(false);

  function open(text: string): boolean {
    const match = /(?:^|\/v\/)([0-9A-Za-z]{22})(?=$|[?#/\s])/.exec(text.trim());
    if (match === null || opening.current) return false;
    opening.current = true;
    setScanning(false);
    setNote(null);
    router.push(`/v/${match[1]}`);
    setTimeout(() => {
      opening.current = false;
    }, 1500);
    return true;
  }

  async function paste() {
    const text = await Clipboard.getStringAsync();
    if (!open(text)) setNote('O que está copiado não é um link do Reprize.');
  }

  return (
    <View style={styles.openLink}>
      <Text style={styles.linkSoft}>Abrir link neste app (teste)</Text>
      <View style={styles.labRow}>
        <Pressable accessibilityRole="button" onPress={() => void paste()} hitSlop={8} style={styles.labReset}>
          <Text style={styles.link}>Colar link</Text>
        </Pressable>
        <Pressable accessibilityRole="button" onPress={() => setScanning((on) => !on)} hitSlop={8} style={styles.labReset}>
          <Text style={styles.link}>{scanning ? 'Fechar câmera' : 'Ler QR code'}</Text>
        </Pressable>
      </View>
      {scanning ? <QrScanner onCode={(text) => void open(text)} /> : null}
      {note !== null ? <Text style={styles.linkSoft}>{note}</Text> : null}
    </View>
  );
}

/** A plain path (no file://, no %20) of a file-system entry. */
const plainPath = (uri: string) => decodeURIComponent(uri.replace(/^file:\/\//, ''));

/**
 * TEMP(dev-import, 2026-12-03; local builds with REPRIZE_DIAGNOSTICS=1 only, see src/diag/devImport.ts): a video copied
 * to the app's "importar" folder (Arquivos > No meu iPhone > Reprize, or Finder) becomes a recording of the sport
 * chosen, opened in the editor to try Jogadores / Bola with that sport's model.
 */
function importFolder(): Directory {
  const dir = new Directory(Paths.document, IMPORT_FOLDER);
  if (!dir.exists) dir.create();
  return dir;
}

function listImports(): string[] {
  try {
    return importableVideos(importFolder().list().map((e) => e.name));
  } catch {
    return [];
  }
}

function DevImport() {
  const [sport, setSport] = useState<BallSportId>('beachTennis');
  const [files, setFiles] = useState<string[]>(listImports);
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const refresh = () => setFiles(listImports());

  const run = (name: string) => {
    if (busy !== null) return;
    setBusy(name);
    setNote(null);
    const src = plainPath(new File(importFolder(), name).uri);
    importVideo(src, name, sport, {
      repo,
      copy: async (from, out) => {
        const cut = cutClip(from, out, 0, 24 * 3600 * 1000, false);
        if (cut === undefined) throw new Error('este build não copia vídeos');
        return cut;
      },
      clipPath: (file) => {
        const dir = new Directory(Paths.document, 'clips');
        if (!dir.exists) dir.create();
        return plainPath(new File(dir, file).uri);
      },
      now: Date.now,
    })
      .then((clip) => {
        diag(`importar: ${name} como ${sportLabel(sport)} (${Math.round(clip.durationMs / 100) / 10} s)`);
        router.push(`/clip/${clip.id}`);
      })
      .catch((e: unknown) => setNote(`Falhou: ${String(e)}`))
      .finally(() => setBusy(null));
  };

  return (
    <View style={styles.openLink}>
      <Text style={styles.linkSoft}>Importar vídeo (só dev): pasta {IMPORT_FOLDER} do Reprize no app Arquivos ou no Finder</Text>
      <View style={styles.labRow}>
        <Text style={styles.labLabel}>Esporte</Text>
        {IMPORT_SPORTS.map((s) => (
          <Pressable
            key={s}
            accessibilityRole="button"
            accessibilityState={{ selected: sport === s }}
            onPress={() => setSport(s)}
            hitSlop={{ top: 8, bottom: 8 }}
            style={[styles.filter, sport === s ? styles.filterOn : null]}>
            <Text style={[styles.filterText, sport === s ? styles.filterTextOn : null]}>{sportLabel(s)}</Text>
          </Pressable>
        ))}
      </View>
      {files.length === 0 ? <Text style={styles.linkSoft}>Nenhum vídeo na pasta.</Text> : null}
      {files.map((name) => (
        <Pressable key={name} accessibilityRole="button" onPress={() => run(name)} hitSlop={8} style={styles.labReset}>
          <Text style={styles.link} numberOfLines={1}>
            {busy === name ? `Importando ${name}…` : `Importar ${name}`}
          </Text>
        </Pressable>
      ))}
      <Pressable accessibilityRole="button" onPress={refresh} hitSlop={8} style={styles.labReset}>
        <Text style={styles.linkSoft}>Atualizar lista</Text>
      </Pressable>
      {note !== null ? <Text style={styles.linkSoft}>{note}</Text> : null}
    </View>
  );
}

/**
 * TEMP(lab-android, plan 2026-11-16 task 12): Modo Foco's evaluation on this phone over the clips pushed by
 * `android_eval.py push` (native LabEval); its lines go to logcat (ReprizeEval), the result here.
 */
function AndroidEval() {
  const [busy, setBusy] = useState(false);
  const go = (which: 'run' | 'reference' | 'backends') => {
    if (busy) return;
    setBusy(true);
    diag(`Avaliação Android: ${which} começou`);
    labEvalAndroid(which)
      .then((line) => diag(line))
      .catch((e: unknown) => diag(`Avaliação Android falhou: ${String(e)}`))
      .finally(() => setBusy(false));
  };
  return (
    <View style={styles.labRow}>
      <Pressable accessibilityRole="button" onPress={() => go('run')} hitSlop={8} style={styles.labReset}>
        <Text style={styles.linkSoft}>{busy ? 'Avaliando…' : 'Avaliar clipes (Android)'}</Text>
      </Pressable>
      <Pressable accessibilityRole="button" onPress={() => go('reference')} hitSlop={8} style={styles.labReset}>
        <Text style={styles.linkSoft}>Referência (Mac)</Text>
      </Pressable>
      <Pressable accessibilityRole="button" onPress={() => go('backends')} hitSlop={8} style={styles.labReset}>
        <Text style={styles.linkSoft}>GPU/CPU</Text>
      </Pressable>
    </View>
  );
}

function DiagScreen() {
  const [text, setText] = useState(() => diagText());
  const [filter, setFilter] = useState<Filter>('TODOS');

  useEffect(() => diagSubscribe(() => setText(diagText())), []);

  const share = () => {
    const uri = diagFileUri();
    if (uri === undefined) {
      Alert.alert('Não foi possível abrir o arquivo do diagnóstico.');
      return;
    }
    shareAsync(uri, { mimeType: 'text/plain', UTI: 'public.plain-text', dialogTitle: 'Diagnóstico do Reprize' }).catch(
      () => {},
    );
  };

  const confirmClear = () =>
    Alert.alert('Limpar o diagnóstico?', 'Todas as linhas registradas até agora serão apagadas.', [
      { text: 'Cancelar', style: 'cancel' },
      { text: 'Limpar', style: 'destructive', onPress: diagClear },
    ]);

  const all = text.length === 0 ? [] : text.split('\n');
  const parsed = all.map((line) => ({ line, ...parseLine(line) }));
  // TEMP(diag-remote): the energy test (plan 2026-11-12, I3d), the last few blocks
  const energy = energyBlocks(all).slice(-6);
  const present = DIAG_AREAS.filter((a) => parsed.some((p) => p.area === a));
  const filters: Filter[] = ['TODOS', 'ALERTAS', ...present];
  const shown = parsed.filter((p) => filter === 'TODOS' || (filter === 'ALERTAS' ? p.warn : p.area === filter));
  // Newest on top here; the shared file stays in order and complete.
  const newestFirst = shown
    .map((p) => p.line)
    .reverse()
    .join('\n');

  return (
    <SafeAreaView style={styles.root}>
      <View style={styles.body}>
        <View style={styles.header}>
          <Pressable accessibilityRole="button" onPress={() => router.back()} hitSlop={12} style={styles.headerButton}>
            <Text style={styles.link}>Voltar</Text>
          </Pressable>
          <Text style={styles.title}>Diagnóstico</Text>
          <View style={styles.headerActions}>
            <Pressable accessibilityRole="button" onPress={confirmClear} hitSlop={8} style={styles.headerButton}>
              <Text style={styles.linkSoft}>Limpar</Text>
            </Pressable>
            <Pressable accessibilityRole="button" onPress={share} hitSlop={8} style={styles.headerButton}>
              <Text style={styles.link}>Compartilhar</Text>
            </Pressable>
          </View>
        </View>

        <LabSwitches />

        {energy.length > 0 ? (
          <View style={styles.lab}>
            <Text style={styles.labLabel}>Teste de energia</Text>
            {energy.map((b, i) => (
              <Text key={i} style={styles.energyText}>
                {energyText(b)}
              </Text>
            ))}
          </View>
        ) : null}

        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={styles.filterBar}
          contentContainerStyle={styles.filters}>
          {filters.map((f) => (
            <Pressable
              key={f}
              accessibilityRole="button"
              accessibilityState={{ selected: filter === f }}
              onPress={() => setFilter(f)}
              hitSlop={{ top: 8, bottom: 8 }}
              style={[styles.filter, filter === f ? styles.filterOn : null]}>
              <Text style={[styles.filterText, filter === f ? styles.filterTextOn : null]}>
                {f === 'TODOS' ? 'Todos' : f === 'ALERTAS' ? '⚠ Alertas' : f}
              </Text>
            </Pressable>
          ))}
        </ScrollView>

        <Text style={styles.count}>
          {shown.length} linhas{filter === 'TODOS' ? '' : ` de ${all.length}`} · mais recentes no topo
        </Text>
        <ScrollView style={styles.log} contentContainerStyle={styles.logBody}>
          <Text selectable style={styles.logText}>
            {shown.length === 0 ? 'Nada registrado ainda.' : newestFirst}
          </Text>
        </ScrollView>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.ground },
  body: { flex: 1, paddingHorizontal: 12, paddingTop: 4, paddingBottom: 8, gap: 8 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 44, gap: 8 },
  headerActions: { flexDirection: 'row', gap: 16 },
  headerButton: { minHeight: 44, justifyContent: 'center' },
  title: { fontFamily: fonts.display, fontSize: 22, color: colors.text },
  link: { fontFamily: fonts.bodySemi, fontSize: 15, color: colors.accent },
  linkSoft: { fontFamily: fonts.bodySemi, fontSize: 15, color: colors.soft },
  // A horizontal ScrollView grows to fill a column: held at its content's height.
  filterBar: { flexGrow: 0, flexShrink: 0 },
  filters: { gap: 6, alignItems: 'center' },
  filter: {
    height: 28,
    paddingHorizontal: 10,
    justifyContent: 'center',
    borderRadius: 999,
    backgroundColor: colors.surface,
  },
  filterOn: { backgroundColor: colors.accent },
  filterText: { fontFamily: fonts.bodySemi, fontSize: 12, color: colors.text },
  filterTextOn: { color: colors.ground },
  count: { fontFamily: fonts.body, fontSize: 12, color: colors.soft },
  lab: { gap: 6, padding: 8, borderRadius: radius.card, borderWidth: 1, borderColor: colors.border },
  labRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  labLabel: { width: 72, fontFamily: fonts.bodySemi, fontSize: 12, color: colors.text },
  labReset: { minHeight: 32, justifyContent: 'center' },
  openLink: { gap: 6, paddingTop: 6 },
  energyText: { fontFamily: 'Menlo', fontSize: 10.5, lineHeight: 15, color: colors.text },
  log: { flex: 1, backgroundColor: colors.surface, borderRadius: radius.card },
  logBody: { padding: 10 },
  logText: { fontFamily: 'Menlo', fontSize: 10.5, lineHeight: 15, color: colors.text },
});
