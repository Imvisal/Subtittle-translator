"""SinSubz own translator: serves the fine-tuned NLLB model (CTranslate2, int8, CPU).
The website sends batches of lines (each with the line before it, because the model was trained with that context)."""
import os, re, threading, time
import ctranslate2
from fastapi import FastAPI, Header, HTTPException
from huggingface_hub import snapshot_download
from pydantic import BaseModel
from transformers import AutoTokenizer

SRC, TGT = "eng_Latn", "sin_Sinh"
API_KEY = os.environ.get("API_KEY", "")
CTX = os.environ.get("CTX", "1") != "0"          # the model was trained with "previous line || line" as the input
MAX_LINES = 60
BEAM = int(os.environ.get("BEAM", "4"))            # more beams = a little better and a little slower

path = snapshot_download(os.environ["MODEL_REPO"], token=os.environ.get("HF_TOKEN") or None)
tok = AutoTokenizer.from_pretrained(path, src_lang=SRC)
translator = ctranslate2.Translator(path, device="cpu", compute_type="int8", inter_threads=1, intra_threads=int(os.environ.get("THREADS", "2")))
lock = threading.Lock()                           # one batch at a time: two at once only make both slow
app = FastAPI()


class Line(BaseModel):
    prev: str = ""
    text: str


class Req(BaseModel):
    lines: list[Line]


def clean(t: str) -> str:
    return re.sub(r"\s+", " ", re.sub(r"<[^>]+>|\{\\[^}]*\}", "", t or "")).strip()


@app.get("/health")
def health():
    return {"ok": True}


@app.post("/translate")
def translate(req: Req, x_api_key: str = Header(default="")):
    if not API_KEY or x_api_key != API_KEY:
        raise HTTPException(status_code=401, detail="no")
    if not req.lines or len(req.lines) > MAX_LINES:
        raise HTTPException(status_code=400, detail="1-%d lines" % MAX_LINES)
    srcs = []
    for l in req.lines:
        t = clean(l.text)[:300]
        src = ((clean(l.prev)[:300] + " || " + t) if CTX else t)
        srcs.append(tok.convert_ids_to_tokens(tok.encode(src, truncation=True, max_length=128)))
    t0 = time.time()
    with lock:
        res = translator.translate_batch(srcs, target_prefix=[[TGT]] * len(srcs), beam_size=BEAM, max_decoding_length=128, max_batch_size=16, batch_type="examples",
                                         return_scores=True, normalize_scores=True, repetition_penalty=1.1, no_repeat_ngram_size=4)
    out, scores, ratios = [], [], []
    for i, r in enumerate(res):
        toks = r.hypotheses[0]
        if toks and toks[0] == TGT:
            toks = toks[1:]
        out.append(tok.decode(tok.convert_tokens_to_ids(toks), skip_special_tokens=True).strip())
        scores.append(round(float(r.scores[0]), 4) if r.scores else 0.0)      # average log-probability per token: closer to 0 = the model is more sure
        ratios.append(round(len(toks) / max(1, len(srcs[i])), 2))             # answer length / question length (in tokens): far from ~1.3 = something went wrong
    return {"out": out, "scores": scores, "ratios": ratios, "ms": int((time.time() - t0) * 1000)}
