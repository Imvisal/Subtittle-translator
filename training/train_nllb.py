"""
SinSubz own translator: fine-tune NLLB-200 (600M) on the English -> Sinhala pairs
that the AI translated (Admin > Own translator > Download pairs).

Run on Kaggle (Notebook > Accelerator: GPU T4 x2 or P100) or Colab (T4):
    !pip -q install transformers datasets sacrebleu accelerate sentencepiece
    # upload sinsubz-pairs.jsonl (Kaggle: "Add data" > Upload), then:
    !python train_nllb.py --data /kaggle/input/<your-dataset>/sinsubz-pairs.jsonl

It prints a quality score (chrF, 0-100) for the model before and after training,
measured on 2% of the pairs that are never used for training. The "reference" is
what the AI wrote, so 100 would mean "identical to the AI".
"""
import argparse, json, random, os, re
import torch
from datasets import Dataset
from transformers import (AutoTokenizer, AutoModelForSeq2SeqLM, DataCollatorForSeq2Seq,
                          Seq2SeqTrainer, Seq2SeqTrainingArguments)
import sacrebleu

ap = argparse.ArgumentParser()
ap.add_argument("--data", required=True)
ap.add_argument("--model", default="facebook/nllb-200-distilled-600M")
ap.add_argument("--out", default="sinsubz-nllb")
ap.add_argument("--epochs", type=float, default=2)
ap.add_argument("--batch", type=int, default=16)
ap.add_argument("--maxlen", type=int, default=96)
ap.add_argument("--test", type=float, default=0.02)
ap.add_argument("--ctx", action="store_true", help="feed the previous subtitle line too (data needs a \"prev\" field)")
ap.add_argument("--accum", type=int, default=2, help="gradient accumulation steps")
ap.add_argument("--lr", type=float, default=5e-5)
ap.add_argument("--optim", default="adamw_torch", help="adafactor keeps the optimizer small (needed for the 1.3B model on a 16 GB GPU)")
ap.add_argument("--grad-ckpt", action="store_true", help="gradient checkpointing: slower, but much less GPU memory")
ap.add_argument("--skip-before", action="store_true", help="do not measure the untrained model again")
a = ap.parse_args()

SRC, TGT = "eng_Latn", "sin_Sinh"
random.seed(1)
pairs = []
with open(a.data, encoding="utf-8") as f:
    for line in f:
        try:
            o = json.loads(line)
            if o.get("en") and o.get("si") and not re.search(r"[\u0600-\u06FF\u0400-\u04FF\u0590-\u05FF\u0900-\u097F\u0E00-\u0E7F\u3040-\u30FF\u4E00-\u9FFF\uAC00-\uD7AF]", o["en"] + o.get("prev", "")):   # skip lines whose "English" is really Arabic / Russian / CJK ...
                src = (o.get("prev", "") + " || " + o["en"]) if a.ctx and o.get("prev") else o["en"]
                if a.ctx and not o.get("prev"):
                    src = " || " + o["en"]            # first line of a chunk: no line before it
                pairs.append((src, o["si"]))
        except Exception:
            pass
random.shuffle(pairs)
n_test = max(200, int(len(pairs) * a.test))
test, train = pairs[:n_test], pairs[n_test:]
print(f"pairs: {len(pairs)}  train: {len(train)}  test: {len(test)}")

tok = AutoTokenizer.from_pretrained(a.model, src_lang=SRC, tgt_lang=TGT)
model = AutoModelForSeq2SeqLM.from_pretrained(a.model)
dev = "cuda" if torch.cuda.is_available() else "cpu"
try:
    model.generation_config.max_length = None   # silences the max_length / max_new_tokens warning
except Exception:
    pass


def translate(lines, bs=16):
    model.eval().to(dev)
    out = []
    for i in range(0, len(lines), bs):
        b = tok(lines[i:i + bs], return_tensors="pt", padding=True, truncation=True, max_length=a.maxlen).to(dev)
        with torch.no_grad():
            g = model.generate(**b, forced_bos_token_id=tok.convert_tokens_to_ids(TGT), max_new_tokens=a.maxlen, num_beams=4)
        out += tok.batch_decode(g, skip_special_tokens=True)
    return out


def score(tag):
    hyp = translate([e for e, _ in test])
    ref = [s for _, s in test]
    chrf = sacrebleu.corpus_chrf(hyp, [ref]).score
    print(f"[{tag}] chrF vs AI = {chrf:.1f} / 100")
    for i in range(5):
        print("  EN:", test[i][0], "\n  AI:", ref[i], "\n  ME:", hyp[i])
    return chrf


before = 42.0 if a.skip_before else score("before training")


def enc(batch):
    return tok(batch["en"], text_target=batch["si"], truncation=True, max_length=a.maxlen)


ds = Dataset.from_dict({"en": [e for e, _ in train], "si": [s for _, s in train]}).map(enc, batched=True, remove_columns=["en", "si"])
import inspect
_kw = dict(output_dir=a.out, per_device_train_batch_size=a.batch, gradient_accumulation_steps=a.accum,
           learning_rate=a.lr, optim=a.optim, gradient_checkpointing=a.grad_ckpt, num_train_epochs=a.epochs, weight_decay=0.01,
           fp16=torch.cuda.is_available(), logging_steps=100, save_strategy="no", report_to="none")
_ok = inspect.signature(Seq2SeqTrainingArguments.__init__).parameters
# newer transformers versions renamed / removed some options: keep only what this version knows
if "warmup_ratio" in _ok:
    _kw["warmup_ratio"] = 0.03
elif "warmup_steps" in _ok:
    _kw["warmup_steps"] = 0.03
args = Seq2SeqTrainingArguments(**{k: v for k, v in _kw.items() if k in _ok})
if a.grad_ckpt:
    model.config.use_cache = False
trainer = Seq2SeqTrainer(model=model, args=args, train_dataset=ds, data_collator=DataCollatorForSeq2Seq(tok, model=model))
trainer.train()
del trainer
import gc; gc.collect(); torch.cuda.empty_cache()
model.config.use_cache = True

after = score("after training")
model.half().save_pretrained(a.out + "/final"); tok.save_pretrained(a.out + "/final")      # saved in half precision: half the disk
json.dump({"pairs": len(pairs), "chrf_before": before, "chrf_after": after}, open(a.out + "/quality.json", "w"))
print(f"\nQUALITY: {before:.1f} -> {after:.1f}  (copy this number to the Admin 'Own translator' tab)")
