"""Tables as CSV files for the downloads (app/routers/downloads.py).

Each file starts with a few note lines beginning with "# " (what the table
is, its source and baseline, the latest period, when it was downloaded),
then a header row and the rows. pandas reads it with
`pd.read_csv(url, comment="#")`; Excel and LibreOffice show the notes as
the first rows. UTF-8 with a byte-order mark, so Excel opens names such as
"Niño 3.4" correctly; CRLF line ends (RFC 4180). Empty cells are values
the dashboard has none for.
"""
from __future__ import annotations

import csv
import io
import math
from collections.abc import Iterable, Sequence

from fastapi import Response

CATEGORY = {-1: "below normal", 0: "near normal", 1: "above normal"}


def category(code: int | None) -> str | None:
    return CATEGORY.get(code) if code is not None else None


def _cell(v) -> str:
    if v is None:
        return ""
    if isinstance(v, bool):
        return "yes" if v else "no"
    if isinstance(v, float):
        if not math.isfinite(v):
            return ""
        r = round(v, 4)
        return str(int(r)) if r == int(r) else repr(r)
    return str(v)


def to_csv(notes: Sequence[str], columns: Sequence[str], rows: Iterable[Sequence]) -> str:
    buf = io.StringIO()
    for note in notes:
        buf.write("# " + " ".join(str(note).split()) + "\r\n")
    w = csv.writer(buf, lineterminator="\r\n")
    w.writerow(columns)
    for row in rows:
        if len(row) != len(columns):
            raise ValueError(f"row has {len(row)} cells for {len(columns)} columns")
        w.writerow([_cell(v) for v in row])
    return "﻿" + buf.getvalue()


def response(text: str, filename: str) -> Response:
    return Response(
        content=text.encode("utf-8"),
        media_type="text/csv; charset=utf-8",
        headers={
            "Content-Disposition": f'attachment; filename="{filename}"',
            "Cache-Control": "public, max-age=300",
        },
    )
