# Bola do tênis

**No app:** `ball_tiny_tenis6` (YOLOX-Tiny 416, 1 classe) + zoom 1,5x numa faixa do fundo de até 20% da altura.
Origem: `modelo/producao/ball_tiny_tenis6.onnx` / `.pth`; `modelo/historico/` tem o v4. Câmera: "câmera de tênis" (a0.3/b30), corte 9:16, rastro novo,
filtro de quadra principal. Decisões e números completos: memória do projeto (Tênis: modelo, v2/v3, câmera).

## Versões
| Versão | Dados | Resultado | Decisão |
|---|---|---|---|
| v1 `tenis` | btpl + aula t-01..21 | aula: teto 95%, rastro 82/78 | substituída |
| v2/v3 | + Tennist | YouTube 76% → 63–68% | descartadas (Tennist tem bolas paradas) |
| v4 `tenis4` | btpl + aula + YouTube limpo | jogos rastro 90/72 | guardada para comparação |
| v5 | v4 com 2400 it | pior nos jogos | descartada |
| **v6 `tenis6`** | v4 + bolas sintéticas no fundo | jogos 87/72, aula 85/79; com zoom 92/87 | **no app** |

## Dados
- `treino/videos/aula-quadra-a/` — gravações do Victor pelo app (quadra coberta azul, 23/11). t-01..21 usadas; o resto é estoque.
  `treino-prioridade.txt` = ordem sugerida.
- `treino/videos/aula-vertical/` — gravação vertical da aula.
- `treino/videos/yt/` — jogos amadores do YouTube (clipes tenis-yv-11..23). **Leia `ORIGEM.txt`:** treino interno autorizado
  pelos donos; nenhuma imagem dos jogadores pode aparecer no app nem ir para o Git.
- `treino/publicos/tennist/train/` — 7 golpes do data set Tennist (Mendeley 75m8vz7jr2, CC BY 4.0) usados no v2/v3, que não ajudou.
  O resto do data set foi apagado em 2026-12-06 (dá para baixar de novo).
- `teste/videos/aula-quadra-a/` — tenis-own-a-01..06. `teste/videos/yt/` — tenis-yh-06/08/09/10 (alta resolução, = o que o
  app vê) e `gravacao-tela/` tenis-yt-01..05 (baixa resolução). `yt-camera/`, `yt-camera2/` — testes de câmera.
  `tennist/` — tennist-in/out-01/02. `fim-camera/` — fim de clipe.
- `referencias/` — vídeos de TV/YouTube de referência de câmera.
- Marcações: `treino/marcacoes/`, `teste/marcacoes/`. Recortes: `treino/recortes/` (tenis-own-t, tenis-yv, clean, synth...).
- `lab/` — experimentos do tênis (antigo `_peek_tenis`): simulador de câmera, zoom no fundo, vídeos v7 (decisão final).
  Rodar de dentro de `_lab/`: `python3 ../bola-tenis/lab/<script>.py`.

Baixar mais do YouTube: `cd _lab/tools && bash fetch-refs.sh <lista> ../../bola-tenis/treino/videos/yt`.
