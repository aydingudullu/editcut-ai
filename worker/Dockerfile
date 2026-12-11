# GPU worker image. Build from the repo root:
#   docker build -f worker/Dockerfile -t clipcut-gpu-worker worker
FROM nvidia/cuda:12.4.1-cudnn-runtime-ubuntu22.04
ENV DEBIAN_FRONTEND=noninteractive PYTHONUNBUFFERED=1 PIP_NO_CACHE_DIR=1
RUN apt-get update && apt-get install -y --no-install-recommends \
      python3 python3-pip ffmpeg libass9 git ca-certificates \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /opt/worker
COPY requirements-gpu.txt .
RUN pip3 install -r requirements-gpu.txt
COPY clipcut_worker ./clipcut_worker
RUN useradd -m worker && mkdir -p /scratch && chown worker /scratch
USER worker
ENV WORKER_SCRATCH=/scratch HF_HOME=/home/worker/.cache/huggingface
CMD ["python3", "-m", "clipcut_worker"]
