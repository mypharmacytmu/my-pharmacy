"""Generate the two-sheet incremental case workbook from the current four-sheet template."""
from pathlib import Path
from openpyxl import load_workbook

root = Path(__file__).resolve().parents[1]
source = root / "docs/v25/My_Pharmacy_v25_教師案例編輯模板.xlsx"
book = load_workbook(source)
for sheet in book.worksheets[2:]:
    book.remove(sheet)
for sheet in book.worksheets:
    sheet.delete_rows(2, sheet.max_row)
    # The four-sheet template's dropdowns may reference the removed course dictionary.
    sheet.data_validations.dataValidation = [
        rule for rule in sheet.data_validations.dataValidation
        if not rule.formula1 or rule.formula1.startswith(('"', '$')) or rule.type != "list"
    ]
for key in ("FormIDs", "ClassIDs", "IndicationIDs"):
    book.defined_names.pop(key, None)
folder = root / "public/templates"
folder.mkdir(parents=True, exist_ok=True)
book.save(folder / "新增案例模板.xlsx")
