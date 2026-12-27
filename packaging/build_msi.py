"""Builds dist/BikeFitter-<version>.msi. Windows only.

    pip install ".[msi]"
    python packaging/build_msi.py
"""
import os
import shutil
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from cx_Freeze import Executable, setup  # noqa: E402
from cx_Freeze.command import bdist_msi as msi  # noqa: E402

from bikefitter import __version__, assets  # noqa: E402

NAME = "Bike Fitter"
UPGRADE_CODE = "{6E0B7C1C-52C5-4B0E-9C39-5B1B4B0C7A61}"  # never change: lets new versions replace old


# Ask the running app to close, give it 3 s, then make sure. conhost keeps the console window hidden.
CLOSE_APP = ('--headless [%ComSpec] /c "taskkill /IM BikeFitter.exe /T & ping -n 4 127.0.0.1 >nul & taskkill /IM BikeFitter.exe /T /F"')


class Installer(msi.bdist_msi):
    """Closes a running copy first, asks nothing when updating, and opens the app at the end.

    Removing the old version is already done by Windows Installer, through UPGRADE_CODE.
    """

    def add_config(self) -> None:
        super().add_config()
        msi.add_data(self.db, "CustomAction", [
            ("SetConhost", 51, "CONHOST", r"[System64Folder]conhost.exe"),
            ("CloseApp", 50 + 64, "CONHOST", CLOSE_APP),  # wait, ignore the result
            ("OpenApp", 34 + 192, "TARGETDIR", '"[TARGETDIR]BikeFitter.exe"'),  # do not wait
        ])
        msi.add_data(self.db, "InstallExecuteSequence", [  # before 1400, where Windows looks for files in use
            ("SetConhost", None, 1380), ("CloseApp", None, 1390),
            ("OpenApp", 'NOT REMOVE~="ALL" AND UILevel > 2', 6650),
        ])
        for action, when in (("SelectDirectoryDlg", "not Installed and not REMOVEOLDVERSION"), ("ExitDialog", 'REMOVE~="ALL"')):
            view = self.db.OpenView(f"UPDATE `InstallUISequence` SET `Condition`='{when}' WHERE `Action`='{action}'")
            view.Execute(None)
            view.Close()


def main() -> None:
    work = Path(tempfile.mkdtemp(prefix="bikefitter-msi-"))
    model = work / "assets"
    if not assets.missing() and (assets.ASSETS / "NOTICE-mediapipe.txt").exists():
        shutil.copytree(assets.ASSETS, model)
    else:
        assets.ensure(model)
    os.chdir(work)  # keep build files out of the project, and its pyproject out of the build
    setup(
        name=NAME, version=__version__, description="Camera-guided bike fitting", author="Bike Fitter contributors",
        script_args=["bdist_msi"], cmdclass={"bdist_msi": Installer},
        options={
            "build_exe": {
                "packages": ["bikefitter", "aiohttp", "cryptography", "segno"], "excludes": ["tkinter", "unittest", "pydoc_data", "test", "pip", "setuptools"],
                "include_files": [(str(model), "assets"), (str(ROOT / "LICENSE"), "LICENSE.txt")],
            },
            "bdist_msi": {
                "upgrade_code": UPGRADE_CODE, "all_users": False, "install_icon": str(ROOT / "packaging" / "icon.ico"),
                "initial_target_dir": r"[LocalAppDataFolder]\Programs\Bike Fitter",
                "summary_data": {"author": "Bike Fitter contributors", "comments": "Camera-guided bike fitting"},
            },
        },
        executables=[Executable(str(ROOT / "packaging" / "launcher.py"), base="gui", target_name="BikeFitter.exe",
                                icon=str(ROOT / "packaging" / "icon.ico"), shortcut_name=NAME, shortcut_dir="ProgramMenuFolder")],
    )
    built = next((work / "dist").glob("*.msi"))
    out = ROOT / "dist"
    out.mkdir(exist_ok=True)
    final = out / f"BikeFitter-{__version__}.msi"
    shutil.copyfile(built, final)
    os.chdir(ROOT)
    shutil.rmtree(work, ignore_errors=True)
    print(f"Built {final} ({final.stat().st_size / 1e6:.0f} MB)")


if __name__ == "__main__":
    main()
