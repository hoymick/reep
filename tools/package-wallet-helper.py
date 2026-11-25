"""Package the dependency-free macOS helper in the REEP static site."""
from pathlib import Path
from plistlib import dumps
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

root = Path(__file__).resolve().parent.parent
app = "REEP Wallet Helper.app/Contents/"
launcher = r"""#!/bin/sh
PATH="/opt/homebrew/bin:/usr/local/bin:$HOME/.npm-global/bin:$HOME/.volta/bin:$HOME/.local/bin:$PATH"
if ! command -v node >/dev/null || ! command -v baw >/dev/null; then
  for dir in "$HOME"/.nvm/versions/node/*/bin; do
    if [ -x "$dir/node" ] && [ -x "$dir/baw" ]; then PATH="$dir:$PATH"; fi
  done
fi
export PATH
if ! command -v node >/dev/null || ! command -v baw >/dev/null ||
   ! node -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 22 ? 0 : 1)'; then
  /usr/bin/osascript -e 'display alert "REEP Wallet Helper needs setup" message "Install Node.js 22 or newer and pair your wallet with the official Binance Agentic Wallet CLI first."'
  exit 1
fi
dir="$(dirname "$0")"
exec node "$dir/../Resources/reep-wallet-helper.mjs" --open
"""
with ZipFile(root / "dist/reep-wallet-helper-mac.zip", "w", ZIP_DEFLATED) as package:
    metadata = dumps({
        "CFBundleName": "REEP Wallet Helper",
        "CFBundleIdentifier": "com.reep.wallet-helper",
        "CFBundleExecutable": "launch",
        "CFBundlePackageType": "APPL",
        "CFBundleVersion": "2",
        "LSUIElement": True,
    })
    for name, data, mode in [
        ("Info.plist", metadata, 0o100644),
        ("MacOS/launch", launcher, 0o100755),
        ("Resources/reep-wallet-helper.mjs", (root / "dist/reep-wallet-helper.mjs").read_bytes(), 0o100644),
    ]:
        entry = ZipInfo(app + name)
        entry.create_system = 3
        entry.external_attr = mode << 16
        entry.compress_type = ZIP_DEFLATED
        package.writestr(entry, data)
