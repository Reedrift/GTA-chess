"""Build the site's public developer kit from an explicit file list."""

from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

SITE = Path(__file__).resolve().parents[1]
FILES = {
    "README.md": "sdk/README.md",
    "xiaozu-m-config.json": "public/xiaozu-m-config.json",
    "requirements.txt": "sdk/requirements.txt",
    "xiangqi_model.py": "public/train-model.py",
    "prepare_data.py": "sdk/prepare_data.py",
    "check_example.py": "sdk/check_example.py",
    "examples/games.jsonl": "sdk/examples/games.jsonl",
    "examples/positions.jsonl": "sdk/examples/positions.jsonl",
    "vendor/xiaozu/__init__.py": "vendor/xiaozu/__init__.py",
    "vendor/xiaozu/rules.py": "vendor/xiaozu/rules.py",
    "vendor/xiaozu/LICENSE": "vendor/xiaozu/LICENSE",
}


def main():
    output = SITE / "public" / "xiangqi-model-kit.zip"
    entries = {name: (SITE / path).read_bytes().replace(b"\r\n", b"\n") for name, path in FILES.items()}
    with ZipFile(output, "w") as archive:
        for name, content in entries.items():
            entry = ZipInfo(f"xiangqi-model-kit/{name}", (2026, 1, 1, 0, 0, 0))
            entry.create_system = 3
            entry.external_attr = 0o100644 << 16
            archive.writestr(entry, content, compress_type=ZIP_DEFLATED, compresslevel=9)
    print(output)


if __name__ == "__main__":
    main()
