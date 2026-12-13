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
cur, n = "0", 0
with open(out, "w", encoding="utf-8") as f:
    while True:
        d = get("/api/stats?ready=tmexport&cur=" + cur + ("&set=x" if ctx else ""))
        for en, si in d.get("pairs", []):
            f.write(json.dumps({"en": en, "si": si}, ensure_ascii=False) + "\n"); n += 1
        for o in d.get("items", []):
            f.write(json.dumps({"en": o["e"], "si": o["s"], "prev": o.get("p", ""), "next": o.get("n", "")}, ensure_ascii=False) + "\n"); n += 1
        cur = str(d.get("next", "0"))
        if cur == "0":
            break
print("pairs downloaded:", n)
if n < int(os.environ.get("MIN_PAIRS", "20000")):
    print("Not enough pairs yet, stopping."); sys.exit(3)
