from openpyxl import Workbook

from excelbot.summary import format_summary, summarise


def test_summary_counts(tmp_path):
    wb = Workbook()
    ws = wb.active
    ws.title = "Loads"
    ws.append(["Miles", "Rate", "RPM"])
    ws.append([800, 2000, "=B2/A2"])
    f = tmp_path / "t.xlsx"
    wb.save(f)
    info = summarise(f)
    s = info["sheets"][0]
    assert s["name"] == "Loads"
    assert s["filled_cells"] == 6
    assert s["formulas"] == 1
    assert "Loads: 2 rows x 3 columns" in format_summary(info)
