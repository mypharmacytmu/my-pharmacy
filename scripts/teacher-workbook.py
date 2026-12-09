"""Generate or convert the four-sheet DEMO workbook using the existing TypeScript validators."""
import argparse
from datetime import datetime, timezone
import hashlib
import json
from pathlib import Path
import re
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory
from zipfile import BadZipFile

from openpyxl import Workbook, load_workbook
from openpyxl.comments import Comment
from openpyxl.formatting.rule import FormulaRule
from openpyxl.utils import get_column_letter
from openpyxl.utils.exceptions import InvalidFileException
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.worksheet.datavalidation import DataValidation
from openpyxl.workbook.defined_name import DefinedName

ROOT = Path(__file__).resolve().parents[1]
PUBLIC = ROOT / "public/simulation"
SHEETS = [
    "01_案例編輯", "02_藥品資料", "03_教師藥局", "04_課程設定",
]
HEADERS = [
    "案例編號|題型|病人稱呼|病人對話|題目／處方內容|教師解析|目標秒數|個人練習開放|OTC 需求|OTC 過敏分類|懷孕狀態|OTC 最大種類數|RX 正確藥品|審核狀態|案例標題",
    "藥品 ID|英文學名|商品名|劑量|劑型|藥理分類|適應症|懷孕安全代碼|教師備註|審核狀態",
    "教師版本名稱|藥架|格位|藥品|是否可選",
    "設定|內容|案例編號|個人順序|教師順序",
]
HEADERS = [line.split("|") for line in HEADERS]
SETTINGS = ["教材名稱", "教師版本", "個人練習版本", "案例來源版本", "個人 OTC 題數", "個人 RX 題數", "教師測試代碼", "教材審核狀態"]
CONFIG = dict(zip(SETTINGS, range(2, 10)))
STATUS = "DEMO_NOT_APPROVED"
FALLBACK = "未提供病人對話的案例由應用程式顯示中性備援文字；原 prompt 保留且只在確認後展示。"
STATUS_CHOICES = ["DEMO", "待審核", "已核准"]
YESNO = {"是": True, "否": False}
PREGNANCY = {"是": "yes", "否": "no", "未知": "unknown"}
SAFETY = ["allowed", "contraindicated", "review", "unknown"]
LIMIT = 501


def read(path):
    return json.loads(path.read_text(encoding="utf-8"))


def write(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def native(*args):
    return subprocess.run(["node", str(ROOT / "node_modules/tsx/dist/cli.mjs"),
                           "scripts/validate-teacher-workbook.ts", *args], cwd=ROOT,
                          check=False, capture_output=True, text=True)


def current():
    personal = read(PUBLIC / "personal.json")
    index = read(PUBLIC / "index.json")
    code, ref = next(iter(index["codes"].items()))
    return personal, read(PUBLIC / ref["manifest"]), code


def require(condition, sheet, row, field, reason, fix):
    if not condition:
        raise ValueError(f"{sheet} 第 {row} 列「{field}」：{reason}。建議：{fix}。")


def text(value, sheet, row, field, required=True):
    if not required and value is None:
        return ""
    require(isinstance(value, str) and value.strip(), sheet, row, field, "缺少文字或格式錯誤", "填寫文字")
    return value


def number(value, sheet, row, field, minimum=1, integer=True):
    valid = type(value) in (int, float) and (not integer or int(value) == value) and value >= minimum
    require(valid, sheet, row, field, f"必須為大於等於 {minimum} 的{'整數' if integer else '數值'}", "輸入合法數字")
    return int(value) if integer else value


def select(value, choices, sheet, row, field):
    require(value in choices, sheet, row, field, f"「{value}」不是允許選項", "使用下拉選單或填寫字典中的 ID")
    return value


def identifier(value, sheet, row, field, path=False):
    pattern = r"[a-zA-Z0-9][a-zA-Z0-9-]*" if path else r"[a-zA-Z0-9][a-zA-Z0-9_-]*"
    require(isinstance(value, str) and re.fullmatch(pattern, value), sheet, row, field,
            "ID 格式錯誤", "使用英數及連字號" + ("" if path else "或底線"))
    return value


def multi(value, allowed, sheet, row, field, required=False):
    values = [item.strip() for item in text(value, sheet, row, field).split(";")] if value is not None else []
    require((bool(values) or not required) and all(item in allowed for item in values)
            and len(values) == len(set(values)), sheet, row, field,
            "標籤缺少、重複或不在字典中", "使用字典 ID，以半形分號分隔，勿加尾端分號")
    return values


def enum_rule(sheet, column, values):
    formula = '"' + ",".join(values) + '"' if isinstance(values, list) else values
    rule = DataValidation(type="list", formula1=formula, allow_blank=True, showErrorMessage=True)
    rule.error = "請使用下拉選項。"
    sheet.add_data_validation(rule)
    rule.add(f"{column}2:{column}{LIMIT}")


def integer_rule(sheet, column, minimum, maximum):
    rule = DataValidation(type="whole", operator="between", formula1=minimum, formula2=maximum,
                          allow_blank=True, showErrorMessage=True)
    rule.error = f"請輸入 {minimum} 至 {maximum} 的整數。"
    sheet.add_data_validation(rule)
    rule.add(f"{column}2:{column}{LIMIT}")


def template(file, native_fields):
    personal, teacher, _ = current()
    source = personal["source"]
    config = personal["config"]
    edition = teacher["edition"]
    book = Workbook()
    book.remove(book.active)
    for name, headers in zip(SHEETS, HEADERS):
        sheet = book.create_sheet(name)
        sheet.append(headers)
        sheet.freeze_panes = "B2"
        for cell in sheet[1]:
            cell.fill = PatternFill("solid", fgColor="176A54")
            cell.font = Font(bold=True, color="FFFFFF")
            sheet.column_dimensions[cell.column_letter].width = 21
    cases, medicines, racks, course = book.worksheets
    for sheet, required, conditional in [
        (cases, "ABEFGHNO", {"I": '$B2="OTC"', "K": '$B2="OTC"', "L": '$B2="OTC"', "M": '$B2="RX"'}),
        (medicines, "ABDEFGHJ", {}),
        (racks, "ABCDE", {}),
    ]:
        for col in required:
            sheet[f"{col}1"].comment = Comment("必填", "My Pharmacy")
        for col, condition in conditional.items():
            sheet[f"{col}1"].comment = Comment("依題型必填", "My Pharmacy")
            sheet.conditional_formatting.add(f"{col}2:{col}{LIMIT}", FormulaRule(
                formula=[f'AND({condition},{col}2="")'], fill=PatternFill("solid", fgColor="FFE1D0")))
        for col in required:
            if col == "A":
                continue
            sheet.conditional_formatting.add(f"{col}2:{col}{LIMIT}", FormulaRule(
                formula=[f'AND($A2<>"",{col}2="")'], fill=PatternFill("solid", fgColor="FFE1D0")))
    cases["M1"].comment = Comment(
        "RX 必填：填寫第 02 表藥品 ID，例如 MED001 或 MED001;MED002;MED003。"
        "使用半形分號，可留分隔空白，勿重複、留空項或加結尾分號。OTC 請留白。", "My Pharmacy")
    for question in source["cases"]:
        otc = question["kind"] == "otc"
        cases.append([question["id"], "OTC" if otc else "RX", None, None, question["prompt"],
                      question["explanation"], question["targetSeconds"], "是" if question["allowPersonalPractice"] else "否",
                      ";".join(question.get("requiredIndicationIds", [])), ";".join(question.get("allergyDrugClassIds", [])),
                      next((label for label, value in PREGNANCY.items() if question.get("pregnancy") == value), None),
                      question.get("maxDistinctMedicines"), ";".join(question["answerMedicineIds"]) if "answerMedicineIds" in question else question.get("answerMedicineId"), "DEMO", question["title"]])
    for item in source["medicines"]:
        medicines.append([item["id"], item["genericName"], None, item["strength"], item["dosageFormId"],
                          item.get("drugClassId"), (";".join(item["indicationIds"]) or "無") if "indicationIds" in item else None,
                          item.get("pregnancyStatus"), None, "DEMO"])
    for rack in edition["pharmacy"]["racks"]:
        for placement in rack["placements"]:
            racks.append(["rx-multiple-teacher-v1", rack["rackId"], placement["slotIndex"] + 1,
                          placement["medicineId"], "是" if placement["selectable"] else "否"])
    values = ["My Pharmacy v25 RX 範例", "rx-multiple-teacher-v1", "rx-multiple-practice-v1", "rx-multiple-source-v1",
              config["targetCounts"]["otc"], config["targetCounts"]["prescription"], "RX2501", STATUS]
    for row, (label, value) in enumerate(zip(SETTINGS, values), 2):
        course.cell(row, 1, label)
        course.cell(row, 2, value)
    for row, question in enumerate(source["cases"], 2):
        eligible_ids = config.get("eligibleCaseIds", config.get("approvedCaseIds", []))
        for column, value in enumerate([question["id"], eligible_ids.index(question["id"]) + 1,
                                       teacher["schedule"]["caseIds"].index(question["id"]) + 1], 3):
            course.cell(row, column, value)
    course["G1"] = "填寫說明"
    for row, instruction in enumerate([
      "必填：案例編號、題型、prompt、解析、目標秒數、開放及標題。舊審核欄僅為相容保留。",
      "OTC 必填需求、懷孕與種類上限；過敏可空。RX 在 M 欄以半形分號填寫一個或多個正確藥品 ID。",
      "稱呼及對話均可略過，但若填寫，請兩欄都填。對話不是正式 prompt。",
      "課程 D/E 欄以數字排序，空白表示不納入。第 1 格對應 JSON slotIndex 0。",
      "多個標籤用半形分號分隔；ID 不可含分號，不支援跳脫。已確認無標籤輸入「無」。",
      "藥理分類、適應症與安全狀態須確認；案例舊審核值不影響儲存或發布。",
      "未知字典值先走人工審核並更新版本化字典；勿自行新增臨床定義。",
      FALLBACK,
    ], 2):
        course.cell(row, 7, instruction).alignment = Alignment(wrap_text=True)
        course.row_dimensions[row].height = 34
    course.column_dimensions["G"].width = 68
    source_taxonomy = source["taxonomy"]
    enums = [
      ("FormIDs", [form["id"] for form in native_fields["forms"]]),
      ("ClassIDs", [item["id"] for item in source_taxonomy["drugClasses"]]),
      ("IndicationIDs", [item["id"] for item in source_taxonomy["indications"]]),
    ]
    for col, (key, options) in zip("IJK", enums):
        for row, value in enumerate(options, 2):
            course[f"{col}{row}"] = value
        book.defined_names.add(DefinedName(key, attr_text=f"'{course.title}'!${col}$2:${col}${len(options) + 1}"))
    course["L1"] = "適應症對照"
    for row, item in enumerate(source_taxonomy["indications"], 2):
        course[f"L{row}"] = f"{item['id']} · {item['label']}"
    course.column_dimensions["L"].width = 32
    course["M1"] = "藥理分類對照"
    for row, item in enumerate(source_taxonomy["drugClasses"], 2):
        course[f"M{row}"] = f"{item['id']} · {item['label']}"
    course["N1"] = "劑型對照"
    for row, form in enumerate(native_fields["forms"], 2):
        course[f"N{row}"] = f"{form['id']} · {form['label']}"
    course.column_dimensions["N"].width = 34
    for col in "IJK":
        course.column_dimensions[col].hidden = True
    book.defined_names.add(DefinedName("MedicineIDs", attr_text=f"'{medicines.title}'!$A$2:$A${LIMIT}"))
    book.defined_names.add(DefinedName("CaseIDs", attr_text=f"'{cases.title}'!$A$2:$A${LIMIT}"))
    for sheet, col, options in [(cases, "B", ["OTC", "RX"]), (cases, "H", list(YESNO)),
                                (cases, "K", list(PREGNANCY)),
                                (cases, "N", STATUS_CHOICES), (medicines, "E", "FormIDs"),
                                (medicines, "F", "ClassIDs"), (medicines, "H", SAFETY),
                                (medicines, "J", STATUS_CHOICES), (racks, "B", native_fields["racks"]),
                                (racks, "D", "MedicineIDs"), (racks, "E", list(YESNO)), (course, "C", "CaseIDs")]:
        enum_rule(sheet, col, options)
    integer_rule(racks, "C", 1, native_fields["slots"])
    integer_rule(cases, "L", 1, 1000)
    for col in "DEF":
        cases.column_dimensions[col].width = 36
    book.save(file)


def records(sheet, columns, start=1):
    for index, row in enumerate(sheet.iter_rows(min_row=2, min_col=start, max_col=start + columns - 1), 2):
        cells = [item.value for item in row]
        if not any(value is not None for value in cells):
            continue
        for col, item in enumerate(row, start):
            require(item.data_type != "f", sheet.title, index, get_column_letter(col), "不可使用公式", "貼上純文字或數值")
        yield index, cells


def convert(workbook, output, native_fields):
    personal, teacher, _ = current()
    taxonomy = personal["source"]["taxonomy"]
    class_ids = {item["id"] for item in taxonomy["drugClasses"]}
    indication_ids = {item["id"] for item in taxonomy["indications"]}
    forms = {item["id"] for item in native_fields["forms"]}
    book = load_workbook(workbook, read_only=True)
    require(book.sheetnames == SHEETS, "活頁簿", 1, "工作表", "工作表缺少或順序不符", "使用原始四張表模板")
    for sheet, headers in zip(book, HEADERS):
        actual = [cell.value for cell in next(sheet.iter_rows(max_row=1, max_col=len(headers)))]
        if sheet.title == SHEETS[0]:
            actual = ["病人稱呼" if value == "病患稱呼" else "病人對話" if value == "病患對話" else value
                      for value in actual]
        require(actual == headers, sheet.title, 1, "欄位標題", "標題不符", "保留模板欄名")
    case_sheet, medicine_sheet, rack_sheet, course_sheet = book.worksheets
    cn, mn, rn, sn = SHEETS
    settings = {key: (i, value) for i, (key, value) in records(course_sheet, 2)}
    for key, row in CONFIG.items():
        require(key in settings and settings[key][0] == row, sn, row, key, "缺少設定或列位已移動", "依模板設定列填寫")
    for row in CONFIG.values():
        require(course_sheet[f"B{row}"].data_type != "f", sn, row, "內容", "不可使用公式", "貼上純文字或數值")
    get = lambda key: settings[key][1]
    text(get("教材名稱"), sn, 2, "教材名稱")
    teacher_version = identifier(get("教師版本"), sn, 3, "教師版本", True)
    practice_version = identifier(get("個人練習版本"), sn, 4, "個人練習版本")
    source_version = identifier(get("案例來源版本"), sn, 5, "案例來源版本", True)
    counts = dict(otc=number(get("個人 OTC 題數"), sn, 6, "個人 OTC 題數", 0),
                  prescription=number(get("個人 RX 題數"), sn, 7, "個人 RX 題數", 0))
    code = get("教師測試代碼")
    require(isinstance(code, str) and re.fullmatch(r"(?=.*[A-Z])(?=.*[0-9])[A-Z0-9]{6}", code),
            sn, 8, "教師測試代碼", "需為六位大寫英數混合", "輸入如 DEMO31 的測試代碼")
    select(get("教材審核狀態"), [STATUS], sn, 9, "教材審核狀態")

    medicines, review, med_rows = {}, {}, {}
    for i, (key, name, brand, strength, form, pharm, indication, safety, note, status) in records(medicine_sheet, 10):
        identifier(key, mn, i, "藥品 ID")
        require(key not in medicines, mn, i, "藥品 ID", "藥品 ID 重複", "提供唯一 ID")
        medicines[key] = dict(id=key, genericName=text(name, mn, i, "英文學名"),
                              strength=text(strength, mn, i, "劑量"), dosageFormId=select(form, forms, mn, i, "劑型"),
                              drugClassId=select(pharm, class_ids, mn, i, "藥理分類"),
                              pregnancyStatus=select(safety, SAFETY, mn, i, "懷孕安全代碼"),
                              indicationIds=[] if indication == "無" else multi(indication, indication_ids, mn, i, "適應症", True))
        review[key] = dict(status=select(status, STATUS_CHOICES, mn, i, "審核狀態"),
                           brand=text(brand, mn, i, "商品名", False), note=text(note, mn, i, "教師備註", False))
        med_rows[key] = i

    cases, dialogues, case_status, case_rows = {}, {}, {}, {}
    for i, cells in records(case_sheet, 15):
        key, kind, patient, speech, prompt, explanation, target, personal_open, needs, allergies, pregnancy, cap, rx, status, title = cells
        identifier(key, cn, i, "案例編號")
        require(key not in cases, cn, i, "案例編號", "案例 ID 重複", "提供唯一 ID")
        kind = select(kind, ["OTC", "RX"], cn, i, "題型")
        question = dict(id=key, kind="otc" if kind == "OTC" else "prescription",
                        title=text(title, cn, i, "案例標題"), prompt=text(prompt, cn, i, "題目／處方內容"),
                        explanation=text(explanation, cn, i, "教師解析"), targetSeconds=number(target, cn, i, "目標秒數", 0, False),
                        allowPersonalPractice=YESNO[select(personal_open, YESNO, cn, i, "個人練習開放")])
        require(question["targetSeconds"] > 0, cn, i, "目標秒數", "必須大於 0", "輸入正數")
        if kind == "OTC":
            require(rx is None, cn, i, "RX 正確藥品", "OTC 案例不使用 RX 答案", "清空欄位")
            question.update(requiredIndicationIds=multi(needs, indication_ids, cn, i, "OTC 需求", True),
                            allergyDrugClassIds=multi(allergies, class_ids, cn, i, "OTC 過敏分類"),
                            pregnancy=PREGNANCY[select(pregnancy, PREGNANCY, cn, i, "懷孕狀態")],
                            maxDistinctMedicines=number(cap, cn, i, "OTC 最大種類數"))
        else:
            require(all(value is None for value in (needs, allergies, pregnancy, cap)), cn, i, "OTC 欄位", "RX 案例不使用 OTC 欄位", "清空 OTC 欄位")
            field = "RX 正確藥品"
            answers = [item.strip() for item in text(rx, cn, i, field).split(";")]
            require(all(answers), cn, i, field, "藥品 ID 不可有空項或結尾分號", "使用半形分號分隔藥品 ID")
            require(len(answers) == len(set(answers)), cn, i, field, "藥品 ID 重複", "每個藥品 ID 只填一次")
            for answer in answers:
                require(answer in medicines, cn, i, field, f"找不到藥品 ID：{answer}", "使用第 02 表的藥品 ID")
            question["answerMedicineIds"] = answers
        if patient is not None or speech is not None:
            dialogues[key] = dict(name=text(patient, cn, i, "病人稱呼"), speech=text(speech, cn, i, "病人對話"))
        cases[key] = question
        case_status[key] = select(status, STATUS_CHOICES, cn, i, "審核狀態")
        case_rows[key] = i

    slots, placement_rows = {}, {}
    for i, (version, rack, slot, medicine, available) in records(rack_sheet, 5):
        select(version, [teacher_version], rn, i, "教師版本名稱")
        select(rack, native_fields["racks"], rn, i, "藥架")
        slot = number(slot, rn, i, "格位")
        require(slot <= native_fields["slots"], rn, i, "格位", "格位超過此藥架範圍", f"填寫 1 至 {native_fields['slots']}")
        require((rack, slot) not in placement_rows, rn, i, "格位", f"{rack} 第 {slot} 格重複上架", "每格只保留一筆")
        placement_rows[rack, slot] = i
        slots.setdefault(rack, []).append(dict(slotIndex=slot - 1, medicineId=select(medicine, medicines, rn, i, "藥品"),
                                               selectable=YESNO[select(available, YESNO, rn, i, "是否可選")]))

    personal_order, teacher_order, seen = {}, {}, set()
    for i, (key, personal_pos, teacher_pos) in records(course_sheet, 3, 3):
        select(key, cases, sn, i, "案例編號")
        require(key not in seen, sn, i, "案例編號", "同一案例重複設定", "每題僅保留一列")
        seen.add(key)
        for value, target, field in [(personal_pos, personal_order, "個人順序"), (teacher_pos, teacher_order, "教師順序")]:
            if value is None:
                continue
            order = number(value, sn, i, field)
            require(order not in target, sn, i, field, "順序重複", "每個順序僅對應一題")
            require(target is teacher_order or cases[key]["allowPersonalPractice"], sn, i, field,
                    "案例未開放個人練習", "開放個人模式或取消納入")
            target[order] = key
    ordered = lambda values: [values[i] for i in sorted(values)]
    p_ids, t_ids = ordered(personal_order), ordered(teacher_order)
    require(t_ids, sn, 2, "教師順序", "沒有教師案例", "為至少一題設定教師順序")
    require(p_ids, sn, 6, "個人題數", "沒有個人練習案例", "至少設定一題個人順序")
    base = dict(schemaVersion=2, rulesVersion="phase2a-2", taxonomy=taxonomy)
    medicine_values = list(medicines.values())
    manifest = f"versions/{teacher_version}.json"
    selected = set(p_ids + t_ids)
    report = dict(workbook=workbook.name, sha256=hashlib.sha256(workbook.read_bytes()).hexdigest(),
                  convertedAt=datetime.now(timezone.utc).isoformat(), converterVersion="1.0.0",
                  schemaVersion=2, dialogueSchemaVersion=1, sourceVersion=source_version, taxonomyVersion=taxonomy["taxonomyVersion"],
                  status=STATUS, courseName=get("教材名稱"), fallback=FALLBACK,
                  cases=[dict(id=key, status=case_status[key], modes=[mode for mode, ids in [("personal", p_ids), ("teacher", t_ids)] if key in ids],
                              reason="課程順序納入" if key in selected else "課程未設定納入順序") for key in cases], medicineReview=review)
    products = {
        "index.json": dict(schemaVersion=2, codes={code: dict(active=True, manifest=manifest)}),
        "personal.json": dict(source=dict(**base, version=source_version, cases=[cases[key] for key in p_ids], medicines=medicine_values),
                              config=dict(version=practice_version, sourceVersion=source_version, taxonomyVersion=taxonomy["taxonomyVersion"],
                                          eligibleCaseIds=p_ids, targetCounts=counts),
                              bindings=[dict(identity={key: item[key] for key in ("genericName", "strength", "dosageFormId")},
                                             teachingMedicineId=item["id"]) for item in medicine_values]),
        manifest: dict(edition=dict(**base, version=teacher_version, cases=[cases[key] for key in t_ids],
                                    pharmacy=dict(source="teacher", layoutVersion="c05", medicines=medicine_values,
                                                  racks=[dict(rackId=key, placements=value) for key, value in slots.items()])),
                       schedule=dict(kind="fixed", caseIds=t_ids),
                       review=dict(taxonomyVersion=taxonomy["taxonomyVersion"], approvedCaseIds=t_ids)),
        "dialogue.json": dict(schemaVersion=1, personalSourceVersion=source_version, teacherVersion=teacher_version,
                              cases={key: value for key, value in dialogues.items() if key in selected}),
    }
    brands = {key: entry["brand"] for key, entry in review.items() if entry["brand"]}
    if brands:
        products["dialogue.json"]["teacherBrands"] = brands
    products[f"dialogue/teacher/{teacher_version}.json"] = products["dialogue.json"]
    with TemporaryDirectory() as temporary:
        folder = Path(temporary) / "simulation"
        for file, data in products.items():
            write(folder / file, data)
        result = native(str(folder))
        if result.returncode:
            try:
                failure = json.loads(result.stderr.strip().splitlines()[-1])
            except (IndexError, json.JSONDecodeError):
                failure = {"reason": "驗證器無法執行，請確認已執行 npm ci"}
            key = failure.get("caseId")
            if key in case_rows:
                issue_at = (cn, case_rows[key], "案例／上架可行性")
            elif failure.get("medicineIds"):
                item = failure["medicineIds"][0]
                issue_at = (mn, med_rows.get(item, 2), "藥品／安全資料")
            else:
                issue_at = (sn, 2, "課程資料")
            ids = "、".join(failure.get("medicineIds") or [])
            context = (f"案例 {key}：" if key else "") + (f"藥品 {ids}：" if ids else "")
            require(False, *issue_at, f"{context}{failure['reason']}（{failure.get('path', '驗證器')}）", "核對現有驗證規則、案例與有貨解")
        write(Path(temporary) / "conversion-report.json", report)
        output.mkdir(parents=True, exist_ok=False)
        for child in Path(temporary).iterdir():
            if child.is_dir():
                shutil.copytree(child, output / child.name)
            else:
                shutil.copy2(child, output / child.name)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("workbook", type=Path)
    parser.add_argument("--output", type=Path)
    parser.add_argument("--template", action="store_true")
    args = parser.parse_args()
    command = native("--fields")
    if command.returncode:
        raise ValueError("無法載入專案欄位規格。請先執行 npm ci。")
    fields = json.loads(command.stdout)
    if args.template:
        if args.workbook.exists():
            raise ValueError("模板已存在。請使用新檔名。")
        template(args.workbook, fields)
    else:
        if not args.output:
            parser.error("請提供新的 --output 資料夾")
        out = args.output.resolve()
        if out.exists() or out.is_relative_to(ROOT / "public") or out.is_relative_to(ROOT / "teaching"):
            raise ValueError("請指定不存在的全新輸出目錄，且不可位於 public 或 teaching。")
        convert(args.workbook, out, fields)
        print(f"四表驗證通過：{out}")


if __name__ == "__main__":
    try:
        main()
    except (ValueError, OSError, KeyError, TypeError, BadZipFile, InvalidFileException) as error:
        print(f"轉換錯誤：{error}", file=sys.stderr)
        sys.exit(1)
