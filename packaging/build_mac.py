"""Builds dist/BikeFitter-<version>-<chip>.dmg. Mac only, for the kind of chip it runs on.

    pip install ".[mac]"
    python packaging/build_mac.py

The app is signed "ad hoc": that needs no Apple account, but macOS asks the user
to confirm the first start.
"""
import os
import platform
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from cx_Freeze import Executable, setup  # noqa: E402

from bikefitter import __version__, assets  # noqa: E402

NAME = "Bike Fitter"
CHIP = {"arm64": "apple-silicon", "x86_64": "intel"}[platform.machine()]


def main() -> None:
    work = Path(tempfile.mkdtemp(prefix="bikefitter-mac-"))
    model = work / "assets"
    assets.ensure(model)
    os.chdir(work)  # keep build files out of the project, and its pyproject out of the build
    setup(
        name=NAME, version=__version__, description="Camera-guided bike fitting", author="Bike Fitter contributors",
        script_args=["bdist_mac"],
        options={
            "build_exe": {
                "packages": ["bikefitter", "aiohttp", "cryptography", "segno"], "excludes": ["tkinter", "unittest", "pydoc_data", "test", "pip", "setuptools"],
                "include_files": [(str(model), "assets"), (str(ROOT / "LICENSE"), "LICENSE.txt")],
            },
            "bdist_mac": {
                "bundle_name": NAME, "iconfile": str(ROOT / "packaging" / "icon.icns"), "codesign_identity": "-",
                "plist_items": [
                    ("CFBundleIdentifier", "io.github.yiming-b.bikefitter"), ("CFBundleName", NAME), ("CFBundleDisplayName", NAME),
                    ("CFBundleShortVersionString", __version__), ("LSMinimumSystemVersion", "12.0"),
                    ("LSUIElement", True),  # the window belongs to the browser, so no second Dock icon
                ],
            },
        },
        executables=[Executable(str(ROOT / "packaging" / "launcher.py"), base=None, target_name="BikeFitter")],
    )
    app = next((work / "build").glob("*.app"))
    subprocess.run(["codesign", "--force", "--deep", "--sign", "-", str(app)], check=True)
    subprocess.run(["codesign", "--verify", "--deep", "--strict", str(app)], check=True)
    stage = work / "dmg"
    stage.mkdir()
    shutil.move(app, stage / app.name)
    (stage / "Applications").symlink_to("/Applications")
    out = ROOT / "dist"
    out.mkdir(exist_ok=True)
    final = out / f"BikeFitter-{__version__}-{CHIP}.dmg"
    subprocess.run(["hdiutil", "create", "-volname", NAME, "-srcfolder", str(stage), "-format", "UDZO", "-ov", str(final)], check=True)
    os.chdir(ROOT)
    shutil.rmtree(work, ignore_errors=True)
    print(f"Built {final} ({final.stat().st_size / 1e6:.0f} MB)")


if __name__ == "__main__":
    main()
