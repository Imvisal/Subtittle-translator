FROM python:3.11-slim
RUN useradd -m -u 1000 user
USER user
ENV PATH="/home/user/.local/bin:$PATH" HF_HOME=/home/user/hf OMP_NUM_THREADS=2
WORKDIR /home/user/app
COPY --chown=user requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
# some hosts refuse the executable-stack flag of the ctranslate2 library ("cannot enable executable stack"): clear it
RUN pip install --no-cache-dir patchelf && find /home/user/.local -name 'libctranslate2*.so*' -exec patchelf --clear-execstack {} \; && python -c "import ctranslate2; print(ctranslate2.__version__)"
COPY --chown=user app.py .
EXPOSE 7860
CMD ["uvicorn", "app:app", "--host", "0.0.0.0", "--port", "7860"]
