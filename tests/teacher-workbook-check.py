"""Repeatable workbook round-trip and field error checks. Requires openpyxl 3.1.x."""
import json
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest

from openpyxl import load_workbook

ROOT = Path(__file__).resolve().parents[1]
TEMPLATE = ROOT / "docs/v25/My_Pharmacy_v25_教師案例編輯模板.xlsx"
SCRIPT = ROOT / "scripts/teacher-workbook.py"
FILES = ["index.json", "personal.json", "versions/rx-multiple-teacher-v1.json", "dialogue.json", "dialogue/teacher/rx-multiple-teacher-v1.json"]


class TeacherWorkbookTests(unittest.TestCase):
    def convert(self, source, directory):
        return subprocess.run([sys.executable, str(SCRIPT), str(source), "--output", str(directory)],
                              cwd=ROOT, capture_output=True, text=True)

    def test_round_trip(self):
        with TemporaryDirectory() as tmp:
            path = Path(tmp)
            for repeat in ["first", "second"]:
                result = self.convert(TEMPLATE, path / repeat)
                self.assertEqual(result.returncode, 0, result.stderr)
            for file in FILES:
                self.assertEqual((path / "first/simulation" / file).read_bytes(),
                                 (path / "second/simulation" / file).read_bytes())
            personal = json.loads((path / "first/simulation/personal.json").read_text())
            teacher = json.loads((path / "first/simulation/versions/rx-multiple-teacher-v1.json").read_text())
            old = json.loads((ROOT / "public/simulation/versions/demo-teacher-v1.json").read_text())
            self.assertEqual(personal["source"]["rulesVersion"], "phase2a-2")
            self.assertEqual(teacher["edition"]["rulesVersion"], "phase2a-2")
            self.assertEqual(teacher["edition"]["cases"][0], old["edition"]["cases"][0])
            rx = teacher["edition"]["cases"][1]
            self.assertEqual(rx["answerMedicineIds"], [old["edition"]["cases"][1]["answerMedicineId"]])
            self.assertNotIn("answerMedicineId", rx)
            report = json.loads((path / "first/conversion-report.json").read_text())
            self.assertEqual(report["status"], "DEMO_NOT_APPROVED")
            self.assertTrue(report["sha256"])

    def test_workbook_structure_and_closed_validation(self):
        book = load_workbook(TEMPLATE)
        self.assertEqual(book.sheetnames, ["01_案例編輯", "02_藥品資料", "03_教師藥局", "04_課程設定"])
        self.assertIn("MedicineIDs", book.defined_names)
        self.assertIn("CaseIDs", book.defined_names)
        self.assertTrue(all(sheet.data_validations.count for sheet in book.worksheets))
        self.assertFalse(any("M3" in rule for rule in book.worksheets[0].data_validations.dataValidation))
        self.assertIn("MED001;MED002", book.worksheets[0]["M1"].comment.text)
        variants = [
            (0, "A3", "OTC_DEMO_01", "01_案例編輯 第 3 列「案例編號」"),
            (0, "G2", None, "01_案例編輯 第 2 列「目標秒數」"),
            (0, "M2", "A10BA02", "01_案例編輯 第 2 列「RX 正確藥品」"),
            (0, "M3", "A10BA02;", "01_案例編輯 第 3 列「RX 正確藥品」"),
            (0, "M3", "A10BA02; ;COMB_01", "01_案例編輯 第 3 列「RX 正確藥品」"),
            (0, "M3", "A10BA02; A10BA02", "01_案例編輯 第 3 列「RX 正確藥品」"),
            (0, "M3", None, "01_案例編輯 第 3 列「RX 正確藥品」"),
            (0, "M3", "NOT_REGISTERED", "01_案例編輯 第 3 列「RX 正確藥品」"),
            (1, "H2", None, "02_藥品資料 第 2 列「懷孕安全代碼」"),
            (1, "G2", "UNKNOWN_LABEL", "02_藥品資料 第 2 列「適應症」"),
            (2, "B2", "WRONG-RACK", "03_教師藥局 第 2 列「藥架」"),
            (2, "C2", 99, "03_教師藥局 第 2 列「格位」"),
            (2, "C4", 2, "03_教師藥局 第 4 列「格位」"),
            (3, "B9", "已核准", "04_課程設定 第 9 列「教材審核狀態」"),
        ]
        with TemporaryDirectory() as tmp:
            root = Path(tmp)
            excel, dest = root / "bad.xlsx", root / "out"
            for sheet, cell, value, location in variants:
                with self.subTest(location=location):
                    workbook = load_workbook(TEMPLATE)
                    workbook.worksheets[sheet][cell] = value
                    workbook.save(excel)
                    result = self.convert(excel, dest)
                    self.assertEqual(result.returncode, 1)
                    self.assertIn(location, result.stderr)
                    self.assertIn("建議：", result.stderr)
                    self.assertNotIn("Traceback", result.stderr)
                    self.assertFalse(dest.exists())

    def test_multiple_rx_answers_and_missing_stock(self):
        with TemporaryDirectory() as tmp:
            root = Path(tmp)
            excel = root / "multiple.xlsx"
            workbook = load_workbook(TEMPLATE)
            cases, _, racks, _ = workbook.worksheets
            cases["M3"] = " A10BA02 ;  COMB_01 "
            workbook.save(excel)
            result = self.convert(excel, root / "out")
            self.assertEqual(result.returncode, 0, result.stderr)
            teacher = json.loads((root / "out/simulation/versions/rx-multiple-teacher-v1.json").read_text())
            self.assertEqual(teacher["edition"]["cases"][1]["answerMedicineIds"], ["A10BA02", "COMB_01"])
            for row in racks.iter_rows(min_row=2, max_col=5):
                if row[3].value == "A10BA02":
                    row[4].value = "否"
            workbook.save(excel)
            result = self.convert(excel, root / "bad")
            self.assertEqual(result.returncode, 1)
            self.assertIn("RX_DEMO_01", result.stderr)
            self.assertIn("A10BA02", result.stderr)

    def test_equivalent_rx_ids_with_same_safety_data_can_convert(self):
        with TemporaryDirectory() as tmp:
            root = Path(tmp)
            workbook = load_workbook(TEMPLATE)
            cases, medicines, racks, _ = workbook.worksheets
            alias = next(list(row) for row in medicines.values if row[0] == "A10BA02")
            alias[0] = "METFORMIN_ALIAS"
            medicines.append(alias)
            racks.append(["rx-multiple-teacher-v1", "RX-03", 1, alias[0], "是"])
            cases["M3"] = "A10BA02;METFORMIN_ALIAS"
            workbook.save(root / "equivalent.xlsx")
            result = self.convert(root / "equivalent.xlsx", root / "out")
            self.assertEqual(result.returncode, 0, result.stderr)

    def test_separate_dialogue_and_additional_slot_keep_scoring_content(self):
        with TemporaryDirectory() as tmp:
            root = Path(tmp)
            excel, dest = root / "dialogue.xlsx", root / "out"
            workbook = load_workbook(TEMPLATE)
            cases, medicines, racks, _ = workbook.worksheets
            old_prompt = cases["E2"].value
            cases["C2"] = "測試病患"
            cases["D2"] = "這是一段欄位驗證文字。"
            medicines["C2"] = "測試商品名"
            racks.append(["rx-multiple-teacher-v1", "RX-03", 10, "A10BA02", "是"])
            workbook.save(excel)
            result = self.convert(excel, dest)
            self.assertEqual(result.returncode, 0, result.stderr)
            teacher = json.loads((dest / "simulation/versions/rx-multiple-teacher-v1.json").read_text())
            sidecar = json.loads((dest / "simulation/dialogue.json").read_text())
            self.assertEqual(teacher["edition"]["cases"][0]["prompt"], old_prompt)
            self.assertNotIn("speech", teacher["edition"]["cases"][0])
            self.assertEqual(sidecar["cases"]["OTC_DEMO_01"]["speech"], cases["D2"].value)
            self.assertEqual(sidecar["teacherBrands"]["A10BA02"], medicines["C2"].value)
            self.assertEqual(teacher["edition"]["pharmacy"]["racks"][-1]["placements"][0]["slotIndex"], 9)


if __name__ == "__main__":
    unittest.main()
