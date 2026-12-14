---
title: SinSubz Translator
emoji: 🌐
colorFrom: purple
colorTo: blue
sdk: docker
app_port: 7860
pinned: false
---

SinSubz own English -> Sinhala subtitle translator (NLLB-200 600M fine-tuned on SinSubz pairs, CTranslate2 int8, CPU).

Space secrets (Settings -> Variables and secrets):
- `MODEL_REPO`  the private model repo, e.g. `yourname/sinsubz-nllb-ct2`
- `HF_TOKEN`    a READ token that can read that model repo
- `API_KEY`     any long random text; the website sends it in the `x-api-key` header

`POST /translate`  `{"lines":[{"prev":"line before","text":"line to translate"}]}`  ->  `{"out":["..."]}`
`GET /health`
