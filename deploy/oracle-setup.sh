#!/usr/bin/env bash
# SinSubz own model on an always-on Linux VM (Oracle Cloud Always Free, ARM or x86, Ubuntu).
# Run once as a normal user with sudo:
#   HF_TOKEN=hf_xxx ADMIN_KEY=xxxx bash oracle-setup.sh
# Optional: MODEL_REPO (default visalhmg/sinsubz-nllb-ct2), CTX (1), THREADS (4), CODE_TOKEN (GitHub token if the website repo is private).
# It installs the model server, starts it at boot, opens a Cloudflare quick tunnel and tells the site its address
# (re-told every 30 minutes and whenever the tunnel restarts).
set -euo pipefail
: "${HF_TOKEN:?set HF_TOKEN}"; : "${ADMIN_KEY:?set ADMIN_KEY}"
MODEL_REPO="${MODEL_REPO:-visalhmg/sinsubz-nllb-ct2}"; CTX="${CTX:-1}"; THREADS="${THREADS:-4}"; SITE="${SITE_URL:-https://sinsubs.site}"
D=/opt/sinsubz
sudo apt-get update -y && sudo apt-get install -y python3-venv python3-pip curl git
sudo mkdir -p $D && sudo chown "$USER" $D && cd $D

# model server code from the website repo
curl -fsSL ${CODE_TOKEN:+-H "Authorization: Bearer $CODE_TOKEN"} -o site.tar.gz https://api.github.com/repos/Imvisal/Subtittle-translator/tarball/main
rm -rf src && mkdir src && tar -xzf site.tar.gz -C src --strip-components=1 --wildcards '*/hf-space/*'
python3 -m venv venv
./venv/bin/pip install -q --upgrade pip
./venv/bin/pip install -q -r src/hf-space/requirements.txt --extra-index-url https://download.pytorch.org/whl/cpu
./venv/bin/pip install -q patchelf
find venv -name 'libctranslate2*.so*' -exec ./venv/bin/patchelf --clear-execstack {} \; 2>/dev/null || true

# secrets (only this user can read them)
KEY=$(python3 -c 'import secrets; print(secrets.token_urlsafe(24))')
umask 077
cat > $D/env <<EOF
API_KEY=$KEY
HF_TOKEN=$HF_TOKEN
MODEL_REPO=$MODEL_REPO
CTX=$CTX
THREADS=$THREADS
ADMIN_KEY=$ADMIN_KEY
SITE_URL=$SITE
EOF
umask 022

# cloudflared for this CPU
case "$(uname -m)" in aarch64|arm64) A=arm64;; *) A=amd64;; esac
curl -fsSL -o cloudflared https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-$A
chmod +x cloudflared

# tunnel + register loop
cat > $D/tunnel.sh <<'EOF'
#!/usr/bin/env bash
set -u
cd /opt/sinsubz; set -a; . ./env; set +a
while true; do
  rm -f tunnel.log
  ./cloudflared tunnel --no-autoupdate --url http://127.0.0.1:7860 > tunnel.log 2>&1 &
  CF=$!; URL=""
  for i in $(seq 1 30); do
    URL=$(grep -o 'https://[a-z0-9-]*\.trycloudflare\.com' tunnel.log | head -1)
    [ -n "$URL" ] && break
    kill -0 $CF 2>/dev/null || break
    sleep 2
  done
  if [ -z "$URL" ]; then kill $CF 2>/dev/null; sleep 60; continue; fi    # 429 etc: wait and try again
  for i in $(seq 1 40); do curl -fs --max-time 10 "$URL/health" >/dev/null && break; sleep 3; done
  while kill -0 $CF 2>/dev/null; do
    curl -fsS -X POST "$SITE_URL/api/stats?ready=ownreg" -H "x-admin-key: $ADMIN_KEY" -H "Content-Type: application/json" \
      -d "{\"url\":\"$URL\",\"key\":\"$API_KEY\"}" >/dev/null && echo "registered $URL" || echo "register failed"
    for i in $(seq 1 30); do kill -0 $CF 2>/dev/null || break; sleep 60; done
  done
  sleep 10
done
EOF
chmod +x $D/tunnel.sh

sudo tee /etc/systemd/system/sinsubz-model.service >/dev/null <<EOF
[Unit]
Description=SinSubz own translation model
After=network-online.target
[Service]
User=$USER
WorkingDirectory=$D/src/hf-space
EnvironmentFile=$D/env
ExecStart=$D/venv/bin/python -m uvicorn app:app --host 127.0.0.1 --port 7860
Restart=always
RestartSec=10
[Install]
WantedBy=multi-user.target
EOF
sudo tee /etc/systemd/system/sinsubz-tunnel.service >/dev/null <<EOF
[Unit]
Description=SinSubz tunnel to the model
After=sinsubz-model.service
[Service]
User=$USER
ExecStart=$D/tunnel.sh
Restart=always
RestartSec=10
[Install]
WantedBy=multi-user.target
EOF
sudo systemctl daemon-reload
sudo systemctl enable --now sinsubz-model sinsubz-tunnel
echo "Started. Watch:  journalctl -u sinsubz-model -f     and     journalctl -u sinsubz-tunnel -f"
echo "In 2-3 minutes Admin -> Own translator should say the model is running."
