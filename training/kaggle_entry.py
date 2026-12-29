# Runs inside Kaggle (script kernel): installs libs, then trains on the dataset's pairs.
# The settings come from config.json (training/config.json in the website repo, copied into the dataset).
import glob, json, os, subprocess, sys
subprocess.check_call([sys.executable, "-m", "pip", "-q", "install", "transformers", "datasets", "sacrebleu", "accelerate", "sentencepiece"])
d = glob.glob("/kaggle/input/**/sinsubz-pairs.jsonl", recursive=True)[0]
t = glob.glob("/kaggle/input/**/train_nllb.py", recursive=True)[0]
cfgs = glob.glob("/kaggle/input/**/config.json", recursive=True)
cfg = json.load(open(cfgs[0])) if cfgs else {}
print("config:", cfg)
env = dict(os.environ, CUDA_VISIBLE_DEVICES="0")      # one GPU only: two T4s together crash with the newest torch
with open(d, encoding="utf-8") as fh:
    ctx = '"prev"' in fh.readline()                   # pairs with context carry a "prev" field
print("context mode:", ctx)
cmd = [sys.executable, t, "--data", d, "--out", "/kaggle/working/sinsubz-nllb",
       "--batch", str(cfg.get("batch", 8)), "--accum", str(cfg.get("accum", 2)), "--lr", str(cfg.get("lr", 5e-5)), "--optim", cfg.get("optim", "adamw_torch")]
if cfg.get("size"):                       # "1.3b" = bigger model with the memory-saving settings
    cmd += ["--size", str(cfg["size"])]
if cfg.get("epochs"):
    cmd += ["--epochs", str(cfg["epochs"])]
if cfg.get("max_steps"):
    cmd += ["--max-steps", str(cfg["max_steps"])]
if cfg.get("max_hours"):
    cmd += ["--max-hours", str(cfg["max_hours"])]
if cfg.get("maxlen"):
    cmd += ["--maxlen", str(cfg["maxlen"])]
if cfg.get("model"):
    cmd += ["--model", cfg["model"]]
if cfg.get("grad_ckpt"):
    cmd += ["--grad-ckpt"]
if cfg.get("skip_before"):
    cmd += ["--skip-before"]
if ctx:
    cmd += ["--ctx"]
subprocess.check_call(cmd, env=env)
