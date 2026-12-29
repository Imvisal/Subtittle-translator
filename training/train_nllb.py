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
import time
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
ap.add_argument("--size", choices=["600m", "1.3b"], default=None, help="1.3b = the bigger NLLB model with memory-saving settings (adafactor, gradient checkpointing, small batch) set for a 16 GB GPU")
ap.add_argument("--max-steps", type=int, default=0, help="stop after this many optimizer steps (the learning rate still decays to 0 by then). 0 = use --epochs")
ap.add_argument("--max-hours", type=float, default=7.5, help="safety stop for the training loop: Kaggle kills a session at 9 hours and then NOTHING is saved")
ap.add_argument("--no-filter", action="store_true", help="do not drop bad pairs while loading")
ap.add_argument("--skip-before", action="store_true", help="do not measure the untrained model again")
a = ap.parse_args()
if a.size == "1.3b":
    # facebook/nllb-200-distilled-1.3B does not fit on a 16 GB GPU with plain AdamW: adafactor + checkpointing + small batches
    if a.model.endswith("600M"):
        a.model = "facebook/nllb-200-distilled-1.3B"
    a.optim = "adafactor"; a.grad_ckpt = True
    a.batch = min(a.batch, 2); a.accum = max(a.accum, 8); a.lr = min(a.lr, 3e-5)
    print(f"1.3B preset: model={a.model} optim={a.optim} batch={a.batch} accum={a.accum} lr={a.lr} grad_ckpt=True")

SRC, TGT = "eng_Latn", "sin_Sinh"
random.seed(1)
FOREIGN_EN = re.compile(r"[\u0600-\u06FF\u0400-\u04FF\u0590-\u05FF\u0900-\u097F\u0E00-\u0E7F\u3040-\u30FF\u4E00-\u9FFF\uAC00-\uD7AF]")
FOREIGN = re.compile(r"[^\W\d_A-Za-z\u0D80-\u0DFF]")              # a letter that is neither Latin nor Sinhala (Turkish i, Cyrillic, ...)
LOOP = re.compile(r"(\S{2,})(\s+\1){5,}")
DIG = re.compile(r"\d+")


def bad_pair(en, si):
    """Why a pair should NOT teach the model ('' = fine). The small model copies every slip it sees in its pairs."""
    e = re.sub(r"<[^>]+>|\{\\[^}]*\}", "", en or "").strip(); t = re.sub(r"<[^>]+>|\{\\[^}]*\}", "", si or "").strip()
    if not e or not t: return "empty"
    if FOREIGN_EN.search(e): return "foreign letters in English"
    el = len(re.findall(r"[A-Za-z]", e)); tl = len(re.findall(r"[\u0D80-\u0DFF]", t))
    if el >= 3 and tl == 0: return "no Sinhala"
    if FOREIGN.search(t): return "other-language letters"
    ew = set(w.lower() for w in re.findall(r"[A-Za-z]{3,}", e))
    if any(w.lower() not in ew for w in re.findall(r"[A-Za-z]{3,}", t)): return "stray English word"
    if LOOP.search(re.sub(r"[,.!?]", "", t)): return "word loop"
    if re.search(r"\u0DCA\s+\u0DBA(\s|[.,!?]|$)", t): return "broken joiner"
    if el >= 12 and not (0.25 <= tl / max(el, 1) <= 4): return "odd length"
    if len(t) > 6 * max(len(e), 8) or len(e) > 400 or len(t) > 600: return "too long"
    if sorted(DIG.findall(e)) != sorted(DIG.findall(t)) and len(DIG.findall(e)) <= 3: return "numbers differ"
    if e.rstrip().endswith("?") != ("?" in t[-3:]) and el >= 8: return "question mark differs"
    if re.search(r"settlement", e, re.I) and re.search(r"\u0DA2\u0DB1\u0DCF\u0DC0\u0DCF\u0DC3|\u0DB4\u0DAF\u0DD2\u0D82\u0DA0\u0DD2\u0DBA", t): return "settlement slip"
    if re.search(r"\brapist", e, re.I) and "\u0DAF\u0DD6\u0DC2\u0D9A\u0DBA\u0DD9\u0D9A\u0DCA" in t: return "rapist slip"
    return ""


pairs = []
dropped = {}
seen = set()
with open(a.data, encoding="utf-8") as f:
    for line in f:
        try:
            o = json.loads(line)
        except Exception:
            continue
        if not (o.get("en") and o.get("si")):
            continue
        if not a.no_filter:
            why = bad_pair(o["en"], o["si"])
            if not why and (o["en"].strip().lower(), o["si"].strip()) in seen:
                why = "duplicate"
            if why:
                dropped[why] = dropped.get(why, 0) + 1
                continue
            seen.add((o["en"].strip().lower(), o["si"].strip()))
        elif FOREIGN_EN.search(o["en"] + o.get("prev", "")):
            continue
        src = (o.get("prev", "") + " || " + o["en"]) if a.ctx and o.get("prev") else o["en"]
        if a.ctx and not o.get("prev"):
            src = " || " + o["en"]            # first line of a chunk: no line before it
        pairs.append((src, o["si"]))
if dropped:
    print("pairs dropped by the filter:", sum(dropped.values()), dropped)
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


before = None if a.skip_before else score("before training")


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
if a.max_steps > 0:
    _kw["max_steps"] = a.max_steps
args = Seq2SeqTrainingArguments(**{k: v for k, v in _kw.items() if k in _ok})
from transformers import TrainerCallback
class TimeBudget(TrainerCallback):
    def __init__(self, hours):
        self.end = time.time() + hours * 3600
    def on_step_end(self, args, state, control, **kw):
        if time.time() > self.end:
            print(f"\nTIME BUDGET reached at step {state.global_step}: stopping training here so the model still gets scored and saved")
            control.should_training_stop = True
        return control
if a.grad_ckpt:
    model.config.use_cache = False
trainer = Seq2SeqTrainer(model=model, args=args, train_dataset=ds, data_collator=DataCollatorForSeq2Seq(tok, model=model), callbacks=[TimeBudget(a.max_hours)])
trainer.train()
del trainer
import gc; gc.collect(); torch.cuda.empty_cache()
model.config.use_cache = True

after = score("after training")
model.half().save_pretrained(a.out + "/final"); tok.save_pretrained(a.out + "/final")      # saved in half precision: half the disk
json.dump({"pairs": len(pairs), "dropped": dropped, "model": a.model, "chrf_before": before, "chrf_after": after}, open(a.out + "/quality.json", "w"))
print(f"\nQUALITY: {('%.1f' % before) if before is not None else 'not measured'} -> {after:.1f}")
