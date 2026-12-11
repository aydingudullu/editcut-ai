# ClipCut GPU worker

A small Python process that takes heavy jobs from the ClipCut studio server and
runs them on an NVIDIA GPU. It *pulls* work over HTTPS, so it can sit on another
machine (a home PC with a GPU, a rented GPU box) behind NAT.

| Job type         | Engine                                           | Needs                                        |
|------------------|--------------------------------------------------|----------------------------------------------|
| `transcribe`     | faster-whisper, WhisperX word alignment          | `faster-whisper`, optional `whisperx`        |
| `diarize`        | pyannote/speaker-diarization-3.1                 | `pyannote.audio`, `HF_TOKEN`                  |
| `scenes`         | PySceneDetect, or FFmpeg `scdet` as a fallback   | FFmpeg                                       |
| `active_speaker` | LR-ASD or TalkNet-ASD checkout                   | `LRASD_DIR` pointing at the repo             |
| `render`         | FFmpeg, NVENC when a GPU accepts it, else x264   | FFmpeg with libass                           |

The worker advertises only the job types it can run, and the studio only shows
the matching buttons while such a worker is online.

## Run it

On the studio server, set a shared secret in `.env`:

```
GPU_WORKER_TOKEN=<openssl rand -hex 32>
```

On the GPU machine:

```
pip install -r worker/requirements-gpu.txt
export CLIPCUT_SERVER=https://studio.example.com
export GPU_WORKER_TOKEN=<same value>
export HF_TOKEN=<Hugging Face token, only for speakers>
python -m clipcut_worker            # from inside worker/
```

Or with Docker on the studio machine itself (NVIDIA Container Toolkit needed):

```
docker compose --profile gpu up -d --build
```

### Settings

| Variable              | Default                     | Meaning                                         |
|-----------------------|-----------------------------|-------------------------------------------------|
| `CLIPCUT_SERVER`      | `http://127.0.0.1:3000`     | Studio address                                  |
| `GPU_WORKER_TOKEN`    | (required)                  | Same secret as the server                       |
| `WORKER_ID`           | host name and pid           | Shown in logs                                   |
| `WORKER_CAPABILITIES` | detected                    | e.g. `transcribe,render` to limit job types     |
| `WORKER_SCRATCH`      | system temp                 | Working folder; each job's files are deleted    |
| `WHISPER_DEVICE`      | `cuda` when available       | `cpu` works for testing, slowly                 |
| `HF_TOKEN`            |                             | Needed by pyannote                              |
| `LRASD_DIR`           |                             | Folder holding `Columbia_test.py`               |
| `CLIPCUT_DISABLE_NVENC` |                           | `1` forces CPU encoding                         |

### Before speakers work

pyannote's models are gated: sign in to Hugging Face, accept the terms of
`pyannote/speaker-diarization-3.1` and `pyannote/segmentation-3.0`, then create
a read token for `HF_TOKEN`. Accepting those terms is the account owner's step.

### Active speaker detection

LR-ASD (https://github.com/Junhua-Liao/LR-ASD) and TalkNet-ASD are research
code, not pip packages. Clone one, install its requirements and weights, and
set `LRASD_DIR`. The worker runs its `Columbia_test.py` and converts
`pywork/tracks.pckl` and `scores.pckl` into face tracks with a speaking score.

## How a job flows

1. The studio uploads media to `POST /api/gpu/media` and starts a job with `POST /api/gpu/jobs`.
2. The worker calls `POST /gpu-worker/lease` every few seconds and gets the oldest job it can run.
3. It downloads the media, sends progress (which also renews its 90 s lease), and posts the result.
4. Render jobs upload the MP4 first; the studio downloads it from `/api/gpu/jobs/:id/artifact`.
5. If a worker goes quiet, the job goes back to the queue (3 tries). Cancelling in the studio stops the worker at its next progress report.

Uploaded media is deleted 24 h after its last job, finished jobs after 7 days.

## Tests

```
cd worker && python -m pytest -q
```

The tests cover the pure helpers and run real FFmpeg renders and scene
detection on generated clips. Whisper, pyannote and LR-ASD need a GPU machine
and real footage to test.
