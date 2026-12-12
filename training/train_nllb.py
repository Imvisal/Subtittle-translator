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
import argparse, json, random, os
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
a = ap.parse_args()

SRC, TGT = "eng_Latn", "sin_Sinh"
random.seed(1)
pairs = []
with open(a.data, encoding="utf-8") as f:
    for line in f:
        try:
            o = json.loads(line)
            if o.get("en") and o.get("si"):
                pairs.append((o["en"], o["si"]))
        except Exception:
            pass
random.shuffle(pairs)
n_test = max(200, int(len(pairs) * a.test))
test, train = pairs[:n_test], pairs[n_test:]
print(f"pairs: {len(pairs)}  train: {len(train)}  test: {len(test)}")

tok = AutoTokenizer.from_pretrained(a.model, src_lang=SRC, tgt_lang=TGT)
model = AutoModelForSeq2SeqLM.from_pretrained(a.model)
dev = "cuda" if torch.cuda.is_available() else "cpu"


def translate(lines, bs=32):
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


before = score("before training")


def enc(batch):
    return tok(batch["en"], text_target=batch["si"], truncation=True, max_length=a.maxlen)


ds = Dataset.from_dict({"en": [e for e, _ in train], "si": [s for _, s in train]}).map(enc, batched=True, remove_columns=["en", "si"])
args = Seq2SeqTrainingArguments(
    output_dir=a.out, per_device_train_batch_size=a.batch, gradient_accumulation_steps=2,
    learning_rate=5e-5, num_train_epochs=a.epochs, warmup_ratio=0.03, weight_decay=0.01,
    fp16=torch.cuda.is_available(), logging_steps=100, save_strategy="epoch", save_total_limit=1,
    report_to=[], predict_with_generate=False)
Seq2SeqTrainer(model=model, args=args, train_dataset=ds, data_collator=DataCollatorForSeq2Seq(tok, model=model)).train()

after = score("after training")
model.save_pretrained(a.out + "/final"); tok.save_pretrained(a.out + "/final")
json.dump({"pairs": len(pairs), "chrf_before": before, "chrf_after": after}, open(a.out + "/quality.json", "w"))
print(f"\nQUALITY: {before:.1f} -> {after:.1f}  (copy this number to the Admin 'Own translator' tab)")
