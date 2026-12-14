"""Downloads every English -> Sinhala pair from the site (admin key) into a JSONL file."""
import json, os, sys, urllib.request

site = os.environ.get("SITE", "https://sinsubs.site").rstrip("/")
key = os.environ["ADMIN_KEY"]
out = sys.argv[1]
import shutil   # the training settings (training/config.json) travel to Kaggle next to the pairs
_cfg = os.path.join(os.path.dirname(os.path.abspath(__file__)), "config.json")
if os.path.exists(_cfg):
    shutil.copy(_cfg, os.path.join(os.path.dirname(os.path.abspath(out)), "config.json"))
def get(path):
    req = urllib.request.Request(site + path, headers={"x-admin-key": key, "User-Agent": "sinsubz-training"})
    return json.load(urllib.request.urlopen(req, timeout=60))

# CTX=1 / CTX=0 forces it; by default the pairs that also carry the lines before / after (set x) are used once there are enough of them
want = os.environ.get("CTX", "auto")
have = int(get("/api/stats?ready=tmstat").get("ctx", 0))
ctx = want == "1" or (want == "auto" and have >= int(os.environ.get("MIN_CTX", "50000")))
print("context pairs on the site:", have, "-> using context:", ctx)
import re
SIN = re.compile(r"[\u0D80-\u0DFF]")
FOREIGN = re.compile(r"[^\W\d_A-Za-z\u0D80-\u0DFF]")                  # a letter that is neither Latin nor Sinhala (Turkish i, Cyrillic, ...)
LOOP = re.compile(r"(\S{2,})(\s+\1){5,}")
dropped = {}
def bad_pair(en, si):
    """Why a pair should NOT teach the model ('' = fine). The small model repeated every slip it saw in its pairs."""
    e = re.sub(r"<[^>]+>", "", en or ""); t = re.sub(r"<[^>]+>", "", si or "")
    el = len(re.findall(r"[A-Za-z]", e)); tl = len(re.findall(r"[\u0D80-\u0DFF]", t))
    if el >= 3 and tl == 0: return "no Sinhala"
    if FOREIGN.search(t): return "other-language letters"
    ew = set(w.lower() for w in re.findall(r"[A-Za-z]{3,}", e))
    if any(w.lower() not in ew for w in re.findall(r"[A-Za-z]{3,}", t)): return "stray English word"
    if LOOP.search(re.sub(r"[,.!?]", "", t)): return "word loop"
    if re.search(r"\u0DCA\s+\u0DBA(\s|[.,!?]|$)", t): return "broken joiner"
    if el >= 12 and not (0.25 <= tl / max(el, 1) <= 4): return "odd length"
    if re.search(r"settlement", e, re.I) and re.search(r"ජනාවාස|පදිංචිය", t): return "settlement slip"
    if re.search(r"\brapist", e, re.I) and "දූෂකයෙක්" in t: return "rapist slip"
    return ""
def keep(en, si):
    why = bad_pair(en, si)
    if why: dropped[why] = dropped.get(why, 0) + 1; return False
    return True

cur, n = "0", 0
with open(out, "w", encoding="utf-8") as f:
    while True:
        d = get("/api/stats?ready=tmexport&cur=" + cur + ("&set=x" if ctx else ""))
        for en, si in d.get("pairs", []):
            if not keep(en, si): continue
            f.write(json.dumps({"en": en, "si": si}, ensure_ascii=False) + "\n"); n += 1
        for o in d.get("items", []):
            if not keep(o["e"], o["s"]): continue
            f.write(json.dumps({"en": o["e"], "si": o["s"], "prev": o.get("p", ""), "next": o.get("n", "")}, ensure_ascii=False) + "\n"); n += 1
        cur = str(d.get("next", "0"))
        if cur == "0":
            break
print("pairs downloaded:", n, "| dropped as bad:", dropped)
if n < int(os.environ.get("MIN_PAIRS", "20000")):
    print("Not enough pairs yet, stopping."); sys.exit(3)
