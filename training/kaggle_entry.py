# Runs inside Kaggle (script kernel): installs libs, then trains on the dataset's pairs.
import glob, os, subprocess, sys
subprocess.check_call([sys.executable, "-m", "pip", "-q", "install", "transformers", "datasets", "sacrebleu", "accelerate", "sentencepiece"])
d = glob.glob("/kaggle/input/**/sinsubz-pairs.jsonl", recursive=True)[0]
t = glob.glob("/kaggle/input/**/train_nllb.py", recursive=True)[0]
env = dict(os.environ, CUDA_VISIBLE_DEVICES="0")      # one GPU only: two T4s together crash with the newest torch
with open(d, encoding="utf-8") as fh:
    ctx = '"prev"' in fh.readline()                   # pairs with context carry a "prev" field
print("context mode:", ctx)
subprocess.check_call([sys.executable, t, "--batch", "8", "--data", d, "--out", "/kaggle/working/sinsubz-nllb"] + (["--ctx"] if ctx else []), env=env)
