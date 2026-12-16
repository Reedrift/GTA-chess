"""Back up a chess database, then remove uploaded models and their games."""

import argparse
import json
import os
from pathlib import Path
import sqlite3
from contextlib import closing


MODEL_ROOM = """code IN (SELECT room FROM model_results)
  OR json_extract(state, '$.controllers.red.kind') = 'model'
  OR json_extract(state, '$.controllers.black.kind') = 'model'"""


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("database", type=Path)
    parser.add_argument("--backup", type=Path, required=True)
    args = parser.parse_args()
    source = args.database.resolve(strict=True).as_uri()
    backup = args.backup.resolve()
    with closing(sqlite3.connect(source + "?mode=rw", uri=True, timeout=5, isolation_level=None)) as db:
        db.execute("PRAGMA foreign_keys=ON")
        db.execute("BEGIN IMMEDIATE")
        models = db.execute("SELECT count(*) FROM models").fetchone()[0]
        rooms = db.execute(f"SELECT count(*) FROM rooms WHERE {MODEL_ROOM}").fetchone()[0]
        active = db.execute(f"""SELECT count(*) FROM rooms WHERE ({MODEL_ROOM})
            AND json_extract(state, '$.winner') IS NULL""").fetchone()[0]
        if active:
            raise SystemExit(f"Cleanup canceled: {active} active model games.")
        if models or rooms:
            with os.fdopen(os.open(backup, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600), "wb"):
                pass
            with closing(sqlite3.connect(source + "?mode=ro", uri=True, timeout=5)) as reader:
                with closing(sqlite3.connect(backup, timeout=5)) as snapshot:
                    reader.backup(snapshot)
                    assert snapshot.execute("PRAGMA integrity_check").fetchone() == ("ok",)
            db.execute(f"DELETE FROM rooms WHERE {MODEL_ROOM}")
            db.execute("DELETE FROM models")
            if db.execute("SELECT count(*) FROM model_results").fetchone()[0]:
                raise RuntimeError("Unexpected residual model results")
        db.execute("COMMIT")
        print(json.dumps({"deleted_models": models, "deleted_rooms": rooms,
                          "backup": str(backup) if models or rooms else None}))


if __name__ == "__main__":
    main()
