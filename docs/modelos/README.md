# Modelos do Reprize

Cada modelo tem uma pasta com o mesmo padrão. As pastas com `_` na frente são compartilhadas.

## O que está no app hoje

| Modelo | Pasta | Arquivo no app | Observação |
|---|---|---|---|
| Bola do basquete | `bola-basquete/` | `ball_tiny_gym` | YOLOX-Tiny 416, 1 classe |
| Bola do beach tennis | `bola-beach-tennis/` | `ball_tiny_btpl` | YOLOX-Tiny 416, 1 classe |
| Bola do tênis | `bola-tenis/` | `ball_tiny_tenis6` | v6 + zoom 1,5x numa faixa do fundo |
| Palavra "salvar" | `voz-salvar/` | `voice_embedding` + classificador `salvar-v2-rc4` | licenças em `voz-salvar/MODELS.md` |
| Classificador de esporte | `esporte/` | cabeça sobre o feature print do Vision | |
| Jogadores | `_lab/` | Vision (iOS), `efficientdet_lite0_int8` (Android) | sem modelo próprio |
| Corte automático | `corte-automatico/` | — | bancada, ainda fora do app |

Os arquivos do app ficam em `app/modules/replay-camera/ios/Models/` (`.mlmodelc`) e
`app/modules/replay-camera/android/src/main/assets/` (`.tflite`). Os `.onnx`/`.pth` de origem estão em `<modelo>/modelo/producao/`. O lab nunca regrava um modelo dessas pastas:
`ball_train_pub.py` recusa treinar ou exportar com o mesmo nome (use outro `--out`).

## Padrão de cada modelo

```
<modelo>/
├── README.md       o que faz, versão no app, como treinar e testar, histórico de versões
├── modelo/         producao/ (o que vai no app) e historico/ (versões que valem como comparação)
├── treino/
│   ├── videos/     gravações usadas no treino, por origem
│   ├── publicos/   datasets públicos, cada um com ORIGEM.txt (fonte e licença)
│   └── recortes/   recortes prontos para treinar (gerados pelos scripts)
├── teste/
│   ├── videos/     clipes de teste, nunca usados no treino
│   └── marcacoes/  onde a bola está em cada quadro (*.ball.json)
├── referencias/    vídeos de referência de câmera e enquadramento (TV, YouTube)
├── resultados/     relatórios e vídeos comparativos que decidiram algo
└── lab/            experimentos em andamento (apagar quando a decisão estiver no README)
```

Regras:
- Um vídeo fica em `treino/` ou em `teste/`, nunca nos dois. O mesmo jogo também não.
- Todo dado de terceiros tem um `ORIGEM.txt` com fonte, licença e o que pode aparecer no app.
- O README do modelo registra cada versão treinada (dados, números do teste, decisão). Assim os arquivos das versões
  descartadas podem ser apagados sem perder o aprendizado.
- Esporte novo: os vídeos já separados ficam em `_outros-esportes/<esporte>/`. Ao criar o modelo, a pasta vira
  `bola-<esporte>/` com esta árvore.

## Pastas compartilhadas

- `_lab/` — o laboratório (antigo `docs/focus-refs`): scripts em `tools/lab/`, a lista de clipes `tools/lab/clips.txt`
  (caminhos relativos a `_lab/`), quadros extraídos (`lab/frames`), SAM, ambiente Python (`lab/.venv`), modelos-base
  (`lab/models`: YOLOX, SAM) e resultados de testes que misturam esportes (`lab/tests`).
- `_gravacoes-do-app/` — cópias do celular (antigo `raw-dump`), usadas pelo lab e pelo corte automático.
- `_outros-esportes/` — referências e clipes de vôlei, vôlei de praia, futevôlei, society e tênis de mesa.

## Como os scripts acham as coisas

`_lab/tools/lab/caminhos.py` é o único lugar que sabe onde fica cada coisa:
- marcações: `<modelo>/{treino,teste}/marcacoes/<clipe>.ball.json` (uma marcação nova vai para perto do vídeo do clipe);
- modelos: `<modelo>/modelo/{producao,historico}/`, depois `_lab/lab/models/` (onde os treinos novos gravam);
- recortes de treino: `<modelo>/treino/recortes/<conjunto>`, depois `_lab/lab/train/` (onde os conjuntos novos são gravados).
Os comandos antigos (`--model lab/models/ball_tiny_btpl.onnx`) continuam funcionando.

Promover um modelo novo para o app: mover o `.onnx`/`.pth` de `_lab/lab/models/` para `<modelo>/modelo/producao/` (e o antigo
para `historico/`), registrar a versão no README do modelo e só então gerar os arquivos do app.

Conferência da reorganização (2026-12-06): 161 marcações idênticas, 1.674 tetos de detecção iguais antes e depois, detecção
real dos três modelos do app com resultado idêntico, sha256 dos modelos e dos arquivos do app iguais. Scripts em `../.reorg/`.
