"""Build a Windows Wallet Helper executable for signing and release testing."""
import argparse
import os
from pathlib import Path
import shutil
import subprocess
from tempfile import TemporaryDirectory

ROOT = Path(__file__).resolve().parent.parent


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--arch", choices=("amd64", "arm64"), default="amd64")
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    output = args.output.resolve()
    if output.suffix.lower() != ".exe" or output.is_relative_to(ROOT / "dist"):
        parser.error("Use an .exe output path outside the website directory.")
    output.parent.mkdir(parents=True, exist_ok=True)

    with TemporaryDirectory(prefix="reep-windows-build-") as work:
        work = Path(work)
        shutil.copy(ROOT / "tools/windows-wallet-helper/main.go", work)
        shutil.copy(ROOT / "dist/reep-wallet-helper.mjs", work)
        env = {**os.environ, "GOOS": "windows", "GOARCH": args.arch, "CGO_ENABLED": "0"}
        subprocess.run(
            ["go", "build", "-trimpath", "-buildvcs=false", "-ldflags=-s -w", "-o", str(output), "main.go"],
            cwd=work,
            env=env,
            check=True,
        )
    print(f"Unsigned Windows build for signing and testing: {output}")


if __name__ == "__main__":
    main()
