# Own translator: training guide

Everything runs in the RUNNER repo (visalhmg123-cell/sinsubz-runner1), like the other runner jobs.

## Files
| File | Where it lives | What it does |
|---|---|---|
| `runner-workflows/train-own-model.yml` | copy to runner repo as `.github/workflows/train-own-model.yml` | the weekly job |
| `training/fetch_pairs.py` | website repo (fetched by the job) | downloads the pairs from the site |
| `training/train_nllb.py` | website repo (fetched by the job) | trains the model, prints the quality (chrF) |
| `training/kaggle_entry.py` | website repo (fetched by the job) | starts the training on the Kaggle GPU |

Only ONE file has to be copied by hand: `train-own-model.yml`.

## One-time setup
1. Kaggle: sign up, verify the phone number (Settings -> Phone), then Settings -> API -> **Create New Token**.
2. Runner repo -> Settings -> Secrets and variables -> Actions -> add:
   - `KAGGLE_USERNAME` = your Kaggle username
   - `KAGGLE_API_TOKEN` = the token (Kaggle now gives one single token; the older `KAGGLE_KEY` from kaggle.json works too)
   - `ADMIN_KEY` = the admin key (already there for the backup)
   - `CODE_TOKEN` = already there for the backup (lets the job read the website repo)
3. Runner repo -> add file `.github/workflows/train-own-model.yml` (paste the content of `runner-workflows/train-own-model.yml`).
4. Actions -> "Train own translator (Kaggle)" -> Run workflow. It stops by itself with "Not enough pairs yet" until 20,000 pairs are saved (Admin -> Own translator shows the progress).

## Result
At the end of the run log, under `=== QUALITY ===`: chrF before and after training (0-100, compared with the AI's translations), plus 5 sample lines. The trained model is in the Kaggle notebook output (`sinsubz-train`).

## Limits
Kaggle gives about 30 GPU hours per week. Training is not connected to the site yet.

## Bigger model (1.3B) and the pair filter

* `train_nllb.py` drops bad pairs again while loading (empty, no Sinhala, foreign letters, stray English word, word loops,
  odd length, numbers that differ, "?" that differs, duplicates). The counts are printed (`pairs dropped by the filter`) and
  saved in `quality.json`. `--no-filter` turns it off.
* To train the bigger model, edit `training/config.json`: set `"size": "1.3b"` (it switches the model to
  `facebook/nllb-200-distilled-1.3B` and automatically uses adafactor, gradient checkpointing, batch 2, accum 8, lr 3e-5).
  Back to normal: remove `"size"` (or set `"model"` to the 600M one). It is about 2-3x slower; keep `"epochs"` at 1-2 so it
  finishes inside Kaggle's 9 hour limit. Optional keys: `"epochs"`, `"maxlen"`.
* Run: runner repo -> Actions -> "Train own translator (Kaggle)" -> Run workflow (it also runs by itself every Sunday).
  The result (`=== QUALITY ===`) is at the end of the log. The training runs on a Kaggle GPU, not on GitHub/Oracle.

## Kaggle time and GPU limits (important for the 1.3B model)

* A Kaggle session is killed after **9 hours**, and a killed run saves NOTHING. The free GPU quota is **30 hours per week** (shown in the Kaggle profile menu).
* `config.json` has `"max_steps"` (stop after that many optimizer steps; the learning rate still decays to 0 there) and `"max_hours"` (safety stop of the training loop, default 7.5, so scoring and saving still finish).
* The 1.3B model on a T4 x2 took about 3.7 s per step. 6000 steps is about 6.2 hours. If your log shows another speed, set `max_steps` to about `6.5 h x 3600 / seconds_per_step`.
