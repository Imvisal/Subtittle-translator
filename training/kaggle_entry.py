# Runs inside Kaggle (script kernel): installs libs, then trains on the dataset's pairs.
import subprocess, sys, glob
subprocess.check_call([sys.executable, "-m", "pip", "-q", "install", "transformers", "datasets", "sacrebleu", "accelerate", "sentencepiece"])
d = glob.glob("/kaggle/input/*/sinsubz-pairs.jsonl")[0]
t = glob.glob("/kaggle/input/*/train_nllb.py")[0]
subprocess.check_call([sys.executable, t, "--data", d, "--out", "/kaggle/working/sinsubz-nllb"])
