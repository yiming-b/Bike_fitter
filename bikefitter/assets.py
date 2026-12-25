"""Fetches the pose library and models once, checks them, and keeps them locally."""
from __future__ import annotations

import hashlib
import io
import os
import tarfile
import urllib.request
from pathlib import Path

HOME = Path(os.environ.get("BIKEFITTER_HOME", Path.home() / ".bikefitter"))
ASSETS = HOME / "assets"

LIB_VERSION = "1.5.0"
LIB_URL = f"https://registry.npmjs.org/@mediapipe/tasks-vision/-/tasks-vision-{LIB_VERSION}.tgz"
LIB_SHA = "a7c5ae711487d0d68b30d8d725d8fd468f89b3573a80d37d22879cab57db1350"
LIB_FILES = {
    "package/vision_bundle.mjs": "vision_bundle.mjs",
    "package/LICENSE": "LICENSE-mediapipe.txt",
    "package/NOTICE": "NOTICE-mediapipe.txt",
    "package/wasm/vision_wasm_internal.js": "wasm/vision_wasm_internal.js",
    "package/wasm/vision_wasm_internal.wasm": "wasm/vision_wasm_internal.wasm",
    "package/wasm/vision_wasm_module_internal.js": "wasm/vision_wasm_module_internal.js",
    "package/wasm/vision_wasm_module_internal.wasm": "wasm/vision_wasm_module_internal.wasm",
}
MODEL_URL = "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_{0}/float16/1/pose_landmarker_{0}.task"
MODELS = {
    "full": "5134a3aad27a58b93da0088d431f366da362b44e3ccfbe3462b3827a839011b1",
    "heavy": "64437af838a65d18e5ba7a0d39b465540069bc8aae8308de3e318aad31fcbc7b",
}


def _fetch(url: str, sha: str) -> bytes:
    with urllib.request.urlopen(url, timeout=60) as r:  # noqa: S310 (fixed https URLs)
        data = r.read()
    if hashlib.sha256(data).hexdigest() != sha:
        raise RuntimeError(f"Checksum mismatch for {url}; refusing to use it.")
    return data


def _write(path: Path, data: bytes) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + ".part")
    tmp.write_bytes(data)
    tmp.replace(path)


def missing(root: Path = ASSETS) -> list[str]:
    out = [] if (root / f"lib-{LIB_VERSION}.ok").exists() else ["library"]
    return out + [m for m in MODELS if not (root / f"pose_landmarker_{m}.task").exists()]


def ensure(root: Path = ASSETS, log=print) -> None:
    todo = missing(root)
    if not todo:
        return
    log("First run: downloading the pose model (about 60 MB, once only)...")
    if "library" in todo:
        tar = tarfile.open(fileobj=io.BytesIO(_fetch(LIB_URL, LIB_SHA)), mode="r:gz")
        for name, dest in LIB_FILES.items():
            _write(root / dest, tar.extractfile(name).read())
        _write(root / f"lib-{LIB_VERSION}.ok", b"")
    for m in MODELS:
        if m in todo:
            log(f"  pose model: {m}")
            _write(root / f"pose_landmarker_{m}.task", _fetch(MODEL_URL.format(m), MODELS[m]))
    log("Done. The app now works offline.")
