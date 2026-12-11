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

## 1ª Copa SESI de Basquete 3x3 (2026-12-05) — dados do evento
Originais (só leitura): `~/Movies/Reprize/PROD/Eventos/1º Copa SESI de Basquete 3x3/<jogo>/.reprize/NN.mp4` (gravações do app
baixadas pelo Reprize Studio; `work/` tem o que o Studio calculou: pessoas do Vision, Modo Foco, detecções do Core ML e o
Seguir a Bola exportado). Uma quadra só, meia quadra do 3x3, câmera fixa no mesmo canto em todos os jogos (operadores
Victor e Marcus); bola do 3x3 amarela e azul. 20 "jogos" (18 jogos + campeonato de 3 pontos + torneio de enterradas),
329 clipes, 80,9 min, quase todos 15 s em 1080p (30 ou 60 fps); g23 e g24 em 4K (copiados em 1080p); 3 pontos com 30 s;
enterradas em vertical (outra posição da câmera).

Separação por JOGO (nenhum jogo nos dois lados), inventário completo em `lab/sesi3x3/inventario.csv`:

| Papel | Jogos | Clipes | Min |
|---|---|---|---|
| **teste** | g10 (Marcus, 30 fps), g13 (Victor, 59,94), g17 (Marcus, 30), g23 (Victor, 4K), g26e (enterradas, vertical) | 74 | 17,1 |
| treino rodada v1 | g07, g09, g12, g15, g18, g20, g22 | 94 | — |
| treino (v2 = todos) | + g08, g11, g14, g16, g19, g21, g24 | 230 | — |
| **fora** | g26p (campeonato de 3 pontos) | 25 | — |

Cópias 1080p: `teste/videos/copa-sesi-3x3/<jogo>/NN.mp4` e `treino/videos/copa-sesi-3x3/<jogo>/NN.mp4`; no `clips.txt` como
`basket-sesi-<jogo>-NN`. Scripts e resultados do experimento: `lab/sesi3x3/` e `relatorio-3x3.md`.

**Campeonato de 3 pontos (g26p) excluído do teste e do treino** (decisão de 2026-12-07): há várias bolas em jogo ao mesmo
tempo (os carrinhos de bolas), então não existe "a bola" para o Seguir a Bola rastrear, e treinar nele exigiria marcar
todas as bolas de cada quadro — bola não marcada vira negativo falso, o mesmo problema que já tivemos no tênis. Pode virar
uma rodada separada depois, só se faltarem exemplos.

## Casos-problema do Reprize Studio ("Marcar problema") — regressão do modelo (2026-12-08)

No Studio, o botão do cérebro (tecla T) agora é **Marcar problema do Modo Foco**: o clipe vira um **caso de teste**
do modelo dele, e toda versão nova precisa **melhorar nele ou não piorar**. Casos **não** entram no treino, a não ser
que o Victor peça. Os arquivos continuam em `~/Movies/Reprize/treino-modelos/<esporte>/` (basquete, beach-tennis,
tenis): o vídeo inteiro do celular (`- original`), o Modo Foco daquele momento (`- modo-foco`, o "antes") e um `.json`
com `model` (`bola-basquete`, `jogadores-basquete`, `bola-beach-tennis`, ...: Bola ou Jogadores conforme o modo do
clipe), `kind: "problema"`, `problem` ("O que está errado") e `court` ("Quadra / local"), ambos opcionais. Os 9
marcados antes desses campos valem como `bola-basquete`.

No lab (de dentro de `docs/modelos/_lab`):

```bash
PY=lab/.venv/bin/python; T=../bola-basquete/lab/ginasios/treino_studio.py
$PY $T listar                 # todos os casos, por modelo: problema, quadra, e onde já estão no lab
$PY $T registrar --preparar   # casos novos (vídeo que o lab não tem) -> clipes de TESTE + pré-marcação da bola
$PY tools/lab/server.py       # Victor confere a bola nos casos novos
$PY $T medir                  # regressão: cada caso em cada versão (hoje, + verificador, + jogada)
```

- `medir --det a,b,c` compara outras versões; uma versão nova só vale se nenhum caso piorar (e ganhar nos conjuntos
  de sempre).
- Um caso que já está no lab (mesmo vídeo do 3x3 ou de um ginásio) é medido onde está. Um caso que é clipe de treino
  do verificador mede com viés (o verificador já viu aquele vídeo): está marcado na tabela.
- Validar no Studio: ligar as chaves em Padrão e usar **Refazer** no clipe; o `- modo-foco` da pasta é o antes.
- Não desmarcar um caso que o lab usa: o Studio manda as cópias para o Lixo e o link do lab quebra.
- Para usar casos no treino (só a pedido do Victor): `registrar --treino` (até 2 gravações por quadra ficam de prova).
- Resultados dos casos: `relatorio-3x3.md`, seção "Casos-problema"; vídeos em `resultados/sesi3x3/casos/`.

**Enterradas fora (Victor, 2026-12-08):** o torneio de enterradas da Copa SESI (g26e) foi filmado à mão seguindo a jogada e não entra em treino nem em teste do Modo Foco (`inventario.csv` papel `fora`). Detalhes em `relatorio-3x3.md`.
