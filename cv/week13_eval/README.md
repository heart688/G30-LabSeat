# week13_eval (reference only)

Copied unchanged from the week-13 evaluation code (`week13_vision_improve/scripts`):
shared constants (`common.py`), the official-val dump (`run_val_dump.py`), the evaluation
protocols (`eval_protocols.py`, `eval_core.py`), subset builder and error analysis.
They were used for the 400-image indoor COCO study (belongings merge, seat-matching
protocol, task-weighted mAP). They are **not** needed to run the API.
Paths default to the original machines; override with `WEEK13_ROOT`, `CS353_DATA`,
`CS353_WEIGHTS`, `CS353_COCO_ANN`.
