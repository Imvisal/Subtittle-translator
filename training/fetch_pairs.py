"""Downloads every English -> Sinhala pair from the site (admin key) into a JSONL file."""
import json, os, sys, urllib.request

site = os.environ.get("SITE", "https://sinsubs.site").rstrip("/")
key = os.environ["ADMIN_KEY"]
out = sys.argv[1]
ctx = os.environ.get("CTX") == "1"      # CTX=1: the pairs that also carry the lines before / after (set x)
cur, n = "0", 0
with open(out, "w", encoding="utf-8") as f:
    while True:
        req = urllib.request.Request(site + "/api/stats?ready=tmexport&cur=" + cur + ("&set=x" if ctx else ""), headers={"x-admin-key": key, "User-Agent": "sinsubz-training"})
        d = json.load(urllib.request.urlopen(req, timeout=60))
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
