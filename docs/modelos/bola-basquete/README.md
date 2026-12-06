# Bola do basquete

**No app:** `ball_tiny_gym` (YOLOX-Tiny 416, 1 classe). Base: `ball_tiny_pub` (dataset público).
Origem: `modelo/producao/ball_tiny_gym.onnx`; base `modelo/historico/ball_tiny_pub` (sha256 em `_lab/android-seguir-a-bola/models/SHA256SUMS`).

## Dados
- `treino/videos/2026-11-07/`, `2026-11-08/` — gravações próprias no ginásio (recortes `basket-app-11xx` em `treino/recortes/`).
- `teste/videos/app/` — clipes de basquete gravados pelo app em outubro (`manifest.csv` descreve cada um).
- `teste/videos/` — `2026-11-05` (basket-rp), `2026-11-09` (gravações de tela externas), `2026-11-10`, `yt-1105`, `h264`
  (yt-basket-04), `misc`, `basket-app-2026-10-31-*`.
- `referencias/` — ref-basket-*, yt-FVUuK2ZGQtw.
- Mais gravações do app em `_gravacoes-do-app/clips/` (16 dos clipes de teste estão só lá, pelo `clips.txt`).
- Marcações: `treino/marcacoes/`, `teste/marcacoes/`.
