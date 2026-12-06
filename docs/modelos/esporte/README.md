# Classificador de esporte

Decide o esporte de uma gravação (para escolher o modelo de bola). Cabeça pequena sobre o feature print do Vision
(`head.json`), treinada com `../_lab/tools/lab/sport_cls_train.py` sobre `features.jsonl` (gerado por `SportFeatures.swift`).
Dados: `frames/` e `videos/` (gravações próprias por esporte), `public/` (Kaggle "100 Sports Image Classification", CC0 1.0),
`manifest.csv`. Antes ficava em `_lab/lab/sport-cls`.
