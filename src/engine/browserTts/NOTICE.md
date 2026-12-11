# Browser voices: sources and licences

The free Turkish voices in this folder run in the browser on onnxruntime-web.
Model files are not stored in this repository: each model downloads from Hugging Face
on first use and is kept in the browser's Cache Storage.

| Model | Files | Licence |
|---|---|---|
| EMA Lightning | huggingface.co/ozcancelik/ema-lightning-onnx (from canberkkkkkk/ema-lightning) | Apache-2.0 |
| Antalia-2 Mini (PatientDesk AI) | huggingface.co/spaces/cloud0day3/antalia-mini (`models/`, `assets/frontend-data.json.gz`) | Apache-2.0 |
| Ahenk Cep | huggingface.co/ozgurguler/ahenk-cep-tr (`onnx/`) | Weights CC BY 4.0, code Apache-2.0 |

Attribution for Ahenk Cep (CC BY 4.0): "Ahenk Cep" by Özgür Güler,
https://huggingface.co/ozgurguler/ahenk-cep-tr, used unchanged.

## Code in this folder

- `antaliaMini/tts.js`, `antaliaMini/frontend.js`: copied unchanged from the Antalia Mini Space (Apache-2.0).
  `*.d.ts` beside them are ours.
- `trnorm/`: @ozgurguler/trnorm 0.1.3 (`src/` and `index.d.ts`), Apache-2.0, Özgür Güler. Licence in `trnorm/LICENSE`.
- `ema.ts`, `ahenkCep.ts`: adapted from Harfiyen (github.com/ozcancelik/harfiyen), MIT,
  Copyright (c) 2026 Özcan Çelik. They port ema-lightning-web's tts.js and the Ahenk Cep web demo
  (github.com/ozguradmin/ahenk-turkish-tts, Apache-2.0).

The MIT licence of the Harfiyen-derived files is in `LICENSE-harfiyen`.
