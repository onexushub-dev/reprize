# Erros e falhas: o que o app registra

Tudo vai para o PostHog, anônimo, e respeita o opt-out do código (`setEnabled`), que ainda não tem botão no app. **Mensagens de erro nunca saem do aparelho** (`src/analytics/scrub.ts`): só tipo, stack e código fechado. O plugin nativo do PostHog fica de fora porque envia mensagens sem passar por esse filtro.

| O quê | Onde ver | Plataforma |
|---|---|---|
| Erro JS não tratado e promessa rejeitada | Error tracking | as duas |
| Tela que quebrou (`area: screen`), falhas de câmera, exportação, Jogadores, Bola | Error tracking (`area`, `code`) | as duas |
| Crash Kotlin, com stack, versão e thread | Error tracking (`mechanism: android_crash`) | Android |
| ANR, com a stack da thread principal | Error tracking (`android_anr`) | Android 11+ |
| Crash C++, memória, recursos | evento `app_exit` (`process: other` = processo de biblioteca) | Android 11+ |
| Câmera que não abriu ou parou | evento `camera_failed` | as duas |
| Loop de ida e volta | evento `app_loop` | as duas |

Crash nativo do iPhone: Xcode Organizer. Stack de C++: Play Console.

## Para ligar (uma vez, por quem tem a conta)

1. PostHog → Settings → Error tracking → **Enable exception autocapture**. Desligado, os erros JS não tratados são descartados (o SDK lê essa opção do servidor).
2. Alertas no PostHog: issue nova; `app_loop` > 0; `camera_failed` acima do normal.
3. Stacks JS legíveis: chave pessoal com escopos *error tracking write* e *organization read*, guardada no EAS (production) como `POSTHOG_CLI_API_KEY` (sensível), mais `POSTHOG_CLI_PROJECT_ID`, e `npx expo install @posthog/cli -- --save-dev`. Sem a chave o build fica como antes. **Ainda não testado num build EAS.**

Stack Kotlin de outras bibliotecas sai com nomes do R8: use o `retrace` do SDK com o mapping do build.

## Lojas

- **App Store (App Privacy):** Diagnostics → Crash Data; não vinculado, sem rastreamento, App Functionality. O manifesto já declara.
- **Play (Segurança dos dados):** Informações e desempenho do app → Registros de falhas e Diagnóstico; coletados, não compartilhados, obrigatórios (o app ainda não tem botão de opt-out), finalidade Análise.
- **Política de privacidade (seção 5), frase a acrescentar:** "Quando algo falha, enviamos um registro anônimo da falha (tipo do erro e ponto do código em que ocorreu, modelo do aparelho e versão do app), sem mensagens de erro, textos, nomes de arquivos, vídeos ou fotos." / "When something fails, we send an anonymous failure record (the type of error and where in the code it happened, device model and app version), with no error messages, text, file names, videos or photos."
