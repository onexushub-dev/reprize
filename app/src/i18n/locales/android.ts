import type { AppLocale } from "../locale";
import type { Messages } from "./en";

type DeepPartial<T> = {
  [K in keyof T]?: T[K] extends string ? string : DeepPartial<T[K]>;
};

/**
 * Android wording for the texts that name iOS places: the system settings app is "Configurações" / "Settings" (not
 * "Ajustes"), the gallery is the gallery (not "Photos"), and the Bluetooth steps follow Android's own menus. Merged over
 * the catalogs on Android only (see i18n/index.ts); anything not here is the same on both platforms.
 */
export const androidOverrides: Record<AppLocale, DeepPartial<Messages>> = {
  "pt-BR": {
    common: {
      openSettings: "Abrir Configurações",
      cameraDenied:
        "Sem câmera não dá para gravar os clipes. Libere nas Configurações.",
    },
    clip: {
      noPhotos: "Sem acesso à galeria. Libere nas Configurações.",
      savedHint: "Está na galeria do celular.",
    },
    devices: {
      step2:
        "No celular, abra Configurações > Dispositivos conectados > Parear novo dispositivo e toque no nome dele.",
      forgetHelp:
        "O Reprize esquece que este controle já foi usado aqui. Para desparear de vez: Configurações > Dispositivos conectados > ⚙ ao lado do controle > Esquecer.",
      note: "Nada ainda? Confira se o controle aparece como conectado em Configurações > Dispositivos conectados. Funciona com controles de selfie (tecla de volume).",
      noteBluetoothOff:
        "Ligue o Bluetooth do celular nas Configurações rápidas ou em Configurações.",
    },
    remote: {
      roleRemote: "ESTE CELULAR É O CONTROLE",
      failNetwork: "Libere a rede para o Reprize nas Configurações para usar o controle.",
      bluetoothDenied:
        "Libere o acesso a Dispositivos por perto para o Reprize nas Configurações para usar o controle.",
      bluetoothOff:
        "Ligue o Bluetooth para usar o controle (Configurações rápidas ou Configurações).",
    },
    setup: {
      voiceDenied: "Negado · libere nas Configurações",
      speechDenied: "Libere o reconhecimento de fala nas Configurações.",
      phoneIntro: "Um segundo celular pode servir de controle para salvar os lances à distância.",
    },
    recording: {
      stableBody: "Ajustamos a qualidade para o celular gravar o jogo inteiro sem parar. Dica: sem capinha e fora do sol ele trabalha mais fresco.",
      tipBody: "Sem capinha e fora do sol, o celular trabalha mais fresco e mantém a melhor qualidade.",
    },
    prepare: {
      intro: "Gravar um jogo inteiro em alta qualidade exige muito de qualquer celular. Três cuidados deixam a gravação estável do começo ao fim:",
    },
    account: {
      deletePoint4: "Se você assina o PRO, cancele na Google Play: a assinatura não é cancelada aqui.",
    },
    requirements: {
      preview: "Para ver a câmera no controle: Wi-Fi ligado nos dois celulares.",
    },
    pairing: {
      roleCamera: "ESTE CELULAR É A CÂMERA",
    },
    voiceGuide: {
      deniedText: "O reconhecimento de voz está bloqueado. Libere nas Configurações.",
    },
    cameraTour: {
      qualityBodyFixed: "Este celular grava em **Full HD a 60 quadros/s**: movimentos fluidos e clipes leves, com menos bateria.",
    },
  },
  en: {
    batch: {
      saved: {
        one: "%{count} clip saved to the gallery.",
        other: "%{count} clips saved to the gallery.",
      },
    },
    summary: {
      savedTag: "In gallery",
      savedA11y: "%{label}, saved to the gallery",
    },
    clip: {
      noPhotos: "No access to the gallery. Allow it in Settings.",
      savedToPhotos: "Saved to the gallery.",
      saveToPhotos: "Save to gallery",
      savedHint: "It's in the phone's gallery.",
      exportSaving: "Saving to the gallery…",
    },
    devices: {
      step2:
        "Open Settings > Connected devices > Pair new device and tap its name.",
      forgetHelp:
        "Reprize forgets this remote was used here. To unpair it for good: Settings > Connected devices > ⚙ next to the remote > Forget.",
      note: "Nothing yet? Check that the remote shows as connected in Settings > Connected devices. Works with selfie remotes (volume key).",
      noteBluetoothOff: "Turn on Bluetooth in Quick Settings or Settings.",
    },
    remote: {
      roleRemote: "THIS PHONE IS THE REMOTE",
      failNetwork: "Allow network access for Reprize in Settings to use the remote.",
      bluetoothDenied: "Allow Nearby devices for Reprize in Settings to use the remote.",
      bluetoothOff: "Turn Bluetooth on to use the remote (Quick Settings or Settings).",
    },
    setup: {
      phoneIntro: "A second phone can be a remote that saves the plays from afar.",
    },
    recording: {
      stableBody: "We adjusted the quality so the phone records the whole game without stopping. Tip: without a case and out of the sun it runs cooler.",
      tipBody: "Without a case and out of the sun, the phone runs cooler and keeps the best quality.",
    },
    prepare: {
      intro: "Recording a whole game in high quality asks a lot of any phone. Three things keep the recording steady from start to end:",
    },
    account: {
      deletePoint4: "If you subscribe to PRO, cancel it in Google Play: deleting the account does not cancel it.",
    },
    pairing: {
      roleCamera: "THIS PHONE IS THE CAMERA",
    },
    cameraTour: {
      qualityBodyFixed: "This phone records in **Full HD at 60 fps**: smooth motion and light clips, using less battery.",
    },
    requirements: {
      preview: "To see the camera on the remote: Wi-Fi on, on both phones.",
    },
  },
};
