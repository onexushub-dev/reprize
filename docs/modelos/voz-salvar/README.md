# Palavra "salvar" (gatilho de voz)

**No app:** `salvar-v2-rc4` (aprovado em 2026-11-26) = `voice_embedding` (openWakeWord, Apache-2.0) + classificador nosso.
Proveniência e licenças: `MODELS.md`. Teste de campo: `2026-11-23-voice-trigger-field-test.md`. Bancada: `bench-protocol.md`.

- Gravações de campo (treino e teste): `2026-11-23/`, `2026-11-24*/`, `2026-11-25-real-recording-01/` — têm voz de outras
  pessoas: nunca vão para o Git.
- Ruído de quadra: `ruido/`, `ruido-tenis/`. Os datasets públicos de voz (Common Voice, MSWC, Piper)
  foram apagados em 2026-12-06: para retreinar, baixar de novo (ver `lab/tools`).
- Scripts: `lab/tools/` (`export_detector.py` gera os arquivos do app). Bancada iOS: `lab/ios-bench/`.
