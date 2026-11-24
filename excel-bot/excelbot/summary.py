from openpyxl import load_workbook


def summarise(path):
    """Return a dict describing each sheet: size, filled cells, formulas."""
    wb = load_workbook(path)  # formulas as text
    sheets = []
    for ws in wb.worksheets:
        filled = formulas = 0
        for row in ws.iter_rows():
            for c in row:
                if c.value is None:
                    continue
                filled += 1
                if isinstance(c.value, str) and c.value.startswith("="):
                    formulas += 1
        sheets.append({"name": ws.title, "rows": ws.max_row, "columns": ws.max_column,
                       "filled_cells": filled, "formulas": formulas})
    return {"file": str(path), "sheets": sheets}


def format_summary(info):
    lines = [f"File: {info['file']}"]
    for s in info["sheets"]:
        lines.append(f"- {s['name']}: {s['rows']} rows x {s['columns']} columns, "
                     f"{s['filled_cells']} filled cells, {s['formulas']} formulas")
    return "\n".join(lines)
