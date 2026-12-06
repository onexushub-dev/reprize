# Bola do beach tennis

**No app:** `ball_tiny_btpl` (YOLOX-Tiny 416, 1 classe), treinado sobre os datasets públicos + gravações próprias.
Origem: `modelo/producao/ball_tiny_btpl.onnx` / `.pth` (sha256 em `_lab/android-seguir-a-bola/models/SHA256SUMS`).

## Dados
- `treino/videos/arena-a/`, `arena-b/` — gravações próprias por arena (bt-own-a/b), base dos recortes `bt-own-*`,
  `btpl-bt-own-*`, `fp-bt-own-*` em `treino/recortes/` (também `pub-bt01/02` e `neg-bt01`, usados no treino do tênis).
- Datasets públicos do Roboflow (Beach_Tennis_01/02): apagados em 2026-12-06; os recortes usados no treino ficam (`pub-bt01/02`).
- `teste/videos/` — campo (`field-*`, `campo-1112`: carros atrás do alambrado), fim de clipe (`fim-*`), `2026-11-05`
  (bt-rz), `2026-11-10`, `web`, `yt-1105`, `h264` (yt-bt-06), `bt-wa`, `bt-zoom`.
  Mais testes nas cópias do celular: `_gravacoes-do-app/2026-11-11-4k` (bt4k/bt1080) e `2026-10-26-gravacao3`.
- `referencias/` — vídeos de referência de câmera (ref-beach-*, yt-g4WYPBh4UNM).
- Marcações: `treino/marcacoes/` (arenas) e `teste/marcacoes/` (inclui os bt4k/bt1080 das gravações do app).
