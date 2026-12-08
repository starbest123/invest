"""Services for Excel (.xlsx) template generation, parsing/mapping, and atomic commit (admin only)."""

from __future__ import annotations

import re
from collections import defaultdict
from datetime import date, datetime, timedelta
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
from io import BytesIO
from typing import Any

from django.db import transaction
from openpyxl import Workbook, load_workbook
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.worksheet.datavalidation import DataValidation

from apps.capital.services import add_capital, verify_capital_balance
from apps.companies.models import Company, EffortAssignment, Participation
from apps.companies.services import (
    create_company,
    create_participation,
    create_person,
    rebalance_effort_assignments,
    set_company_split,
    validate_effort_ratios,
)
from apps.core.services import audit
from calc.rounding import round_money

from .exceptions import ImportValidationError
from .models import ImportBatch

ZERO = Decimal("0.00")
ONE = Decimal("1")
RATIO_QUANT = Decimal("0.00000001")
UNALLOCATED_TOKENS = {"", "-", "غير مخصص", "غير مخصّص", "الأم", "الشركة الأم", "unallocated"}

TARGET_FIELDS: dict[str, list[dict[str, Any]]] = {
    "companies": [
        {"key": "name", "label": "اسم الشركة", "required": True},
        {"key": "company_type", "label": "النوع (أم/فرعية)", "required": True},
        {"key": "sector", "label": "القطاع", "required": False},
        {"key": "founded_on", "label": "تاريخ التأسيس", "required": True},
        {"key": "effort_share", "label": "حصة الجهد", "required": False},
        {"key": "money_share", "label": "حصة المال", "required": False},
    ],
    "participants": [
        {"key": "full_name", "label": "الاسم الكامل", "required": True},
        {"key": "kind", "label": "نوع المشاركة", "required": True},
        {"key": "started_on", "label": "تاريخ البدء", "required": True},
        {"key": "phone", "label": "الهاتف", "required": False},
    ],
    "effort_assignments": [
        {"key": "subsidiary", "label": "الشركة الفرعية", "required": True},
        {"key": "participant", "label": "المشارك", "required": True},
        {"key": "effort_ratio", "label": "نسبة الجهد", "required": True},
        {"key": "effective_from", "label": "تاريخ السريان", "required": True},
        {"key": "decision_ref", "label": "مرجع القرار", "required": False},
    ],
    "capital_opening": [
        {"key": "participant", "label": "المشارك", "required": True},
        {"key": "subsidiary", "label": "الشركة الفرعية (أو غير مخصّص)", "required": False},
        {"key": "amount", "label": "المبلغ (د.ج)", "required": True},
        {"key": "effective_on", "label": "تاريخ السريان", "required": True},
        {"key": "decision_ref", "label": "مرجع القرار", "required": False},
    ],
}

SHEET_TITLES: dict[str, str] = {
    "companies": "الشركات",
    "participants": "المشاركون",
    "effort_assignments": "نسب الجهد",
    "capital_opening": "رأس المال والتخصيص",
}

SHEET_EXECUTION_ORDER: dict[str, int] = {
    "companies": 0,
    "participants": 1,
    "effort_assignments": 2,
    "capital_opening": 3,
}

FIELD_ALIASES: dict[str, set[str]] = {
    "name": {"اسم الشركة", "الشركة", "الاسم التجاري", "name", "company", "company_name"},
    "company_type": {"النوع", "نوع الشركة", "النوع (أم/فرعية)", "company_type", "type"},
    "sector": {"القطاع", "المجال", "sector"},
    "founded_on": {"تاريخ التأسيس", "تاريخ الإنشاء", "founded_on"},
    "effort_share": {"حصة الجهد", "effort_share"},
    "money_share": {"حصة المال", "money_share"},
    "full_name": {"الاسم الكامل", "الاسم", "اسم المشارك", "المستثمر", "full_name", "name"},
    "kind": {"نوع المشاركة", "الصفة", "kind"},
    "started_on": {"تاريخ البدء", "تاريخ البداية", "started_on"},
    "phone": {"الهاتف", "رقم الهاتف", "الجوال", "phone"},
    "subsidiary": {
        "الشركة الفرعية",
        "الفرعية",
        "الشركة",
        "الشركة الفرعية (أو غير مخصّص)",
        "الشركة الفرعية (أو غير مخصص)",
        "subsidiary",
    },
    "participant": {"المشارك", "المستثمر", "الشريك", "الاسم", "participant"},
    "effort_ratio": {"نسبة الجهد", "النسبة", "نسبة الشريك", "effort_ratio", "ratio"},
    "effective_from": {"تاريخ السريان", "من تاريخ", "effective_from"},
    "effective_on": {"تاريخ السريان", "التاريخ", "effective_on"},
    "amount": {"المبلغ", "المبلغ (د.ج)", "رأس المال", "amount"},
    "decision_ref": {"مرجع القرار", "القرار", "decision_ref"},
}


_DIGIT_TRANS = str.maketrans("٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹", "01234567890123456789")
_EXCEL_SERIAL_EPOCH = date(1899, 12, 30)


def _normalize_digits(text: str) -> str:
    return text.translate(_DIGIT_TRANS)


def _normalize_text(value: Any) -> str:
    if value is None:
        return ""
    text = _normalize_digits(str(value)).strip().lower()
    text = text.replace("\u0640", "")
    text = re.sub(r"[\u064B-\u065F\u0670]", "", text)
    text = text.replace("أ", "ا").replace("إ", "ا").replace("آ", "ا")
    text = text.replace("ة", "ه").replace("ى", "ي")
    text = re.sub(r"\s+", " ", text)
    return text


def _cell_to_str(value: Any) -> str:
    if value is None:
        return ""
    if isinstance(value, datetime):
        return value.date().isoformat()
    if isinstance(value, date):
        return value.isoformat()
    if isinstance(value, Decimal):
        return str(value)
    if isinstance(value, bool):
        return "1" if value else "0"
    if isinstance(value, int):
        return str(value)
    return str(value).strip()


def _parse_date(value: Any, field_label: str, row_index: int) -> date:
    if isinstance(value, datetime):
        return value.date()
    if isinstance(value, date):
        return value
    raw = _normalize_digits(_cell_to_str(value)).replace("\u00a0", " ").strip()
    if not raw:
        raise ImportValidationError(f"الصف {row_index}: حقل '{field_label}' مطلوب.")
    # Support YYYYMMDD or DDMMYYYY (8 consecutive digits)
    if re.fullmatch(r"\d{8}", raw):
        first4 = int(raw[:4])
        if 1900 <= first4 <= 2100:
            raw = f"{raw[:4]}-{raw[4:6]}-{raw[6:8]}"
        else:
            raw = f"{raw[4:8]}-{raw[2:4]}-{raw[0:2]}"
    elif re.fullmatch(r"\d{1,6}(?:\.\d+)?", raw):
        try:
            serial_days = int(Decimal(raw))
        except (InvalidOperation, ValueError):
            serial_days = 0
        if 1 <= serial_days <= 2958465:
            return _EXCEL_SERIAL_EPOCH + timedelta(days=serial_days)
    normalized = raw.replace("/", "-")
    for fmt in ("%Y-%m-%d", "%d-%m-%Y"):
        try:
            return datetime.strptime(normalized, fmt).date()
        except ValueError:
            continue
    raise ImportValidationError(
        f"الصف {row_index}: صيغة التاريخ '{raw}' في '{field_label}' غير صالحة (المتوقع YYYY-MM-DD أو YYYY/MM/DD)."
    )


def _clean_number_str(value: Any) -> str:
    raw = _normalize_digits(_cell_to_str(value))
    return (
        raw.replace("\u00a0", "")
        .replace(",", "")
        .replace("\u066c", "")
        .replace("\u066b", ".")
        .replace(" ", "")
        .strip()
    )


def _parse_decimal(value: Any, field_label: str, row_index: int) -> Decimal:
    raw = _clean_number_str(value)
    if not raw:
        raise ImportValidationError(f"الصف {row_index}: حقل '{field_label}' مطلوب.")
    try:
        return Decimal(raw)
    except InvalidOperation as exc:
        raise ImportValidationError(
            f"الصف {row_index}: القيمة '{raw}' في '{field_label}' ليست رقماً عشرياً صالحاً."
        ) from exc


def _parse_ratio(value: Any, field_label: str, row_index: int) -> Decimal:
    raw = _clean_number_str(value)
    if not raw:
        raise ImportValidationError(f"الصف {row_index}: حقل '{field_label}' مطلوب.")
    is_percent = raw.endswith("%") or raw.endswith("٪")
    if is_percent:
        raw = raw[:-1].strip()
    try:
        dec = Decimal(raw)
    except InvalidOperation as exc:
        raise ImportValidationError(
            f"الصف {row_index}: النسبة '{raw}' في '{field_label}' غير صالحة."
        ) from exc
    if is_percent or dec > ONE:
        dec = dec / Decimal("100")
    dec = dec.quantize(RATIO_QUANT, rounding=ROUND_HALF_UP)
    if dec < Decimal("0") or dec > ONE:
        raise ImportValidationError(
            f"الصف {row_index}: النسبة في '{field_label}' يجب أن تكون بين 0 و 100%."
        )
    return dec


def _parse_company_type(value: Any, row_index: int) -> str:
    norm = _normalize_text(value)
    if norm in {"ام", "الشركه الام", "شركه ام", "parent"}:
        return Company.CompanyType.PARENT
    if norm in {"فرعيه", "شركه فرعيه", "subsidiary"}:
        return Company.CompanyType.SUBSIDIARY
    raise ImportValidationError(
        f"الصف {row_index}: نوع الشركة '{value}' غير صالح (المقبول: أم / فرعية)."
    )


def _parse_participation_kind(value: Any, row_index: int) -> str:
    norm = _normalize_text(value)
    if norm in {"مال فقط", "مستثمر", "شريك مال", "money_only"}:
        return Participation.Kind.MONEY_ONLY
    if norm in {"جهد فقط", "شريك جهد", "effort_only"}:
        return Participation.Kind.EFFORT_ONLY
    if norm in {"جهد ومال", "مال وجهد", "جهد ومال معا", "effort_and_money"}:
        return Participation.Kind.EFFORT_AND_MONEY
    raise ImportValidationError(
        f"الصف {row_index}: نوع المشاركة '{value}' غير صالح (المقبول: مال فقط / جهد فقط / جهد ومال)."
    )


def generate_excel_template() -> bytes:
    """Generate an RTL Arabic Excel (.xlsx) template with 4 core sheets + live reference sheet."""
    wb = Workbook()
    header_fill = PatternFill(start_color="1E3A8A", end_color="1E3A8A", fill_type="solid")
    header_font = Font(bold=True, size=11, color="FFFFFF")
    rtl_align = Alignment(horizontal="right", vertical="center")

    sheets_by_type: dict[str, Any] = {}
    first = True
    for target_type, fields in TARGET_FIELDS.items():
        ws = wb.active if first else wb.create_sheet()
        first = False
        assert ws is not None
        ws.title = SHEET_TITLES[target_type]
        ws.sheet_view.rightToLeft = True
        sheets_by_type[target_type] = ws

        headers = [f["label"] for f in fields]
        ws.append(headers)
        for idx, cell in enumerate(ws[1], start=1):
            cell.fill = header_fill
            cell.font = header_font
            cell.alignment = rtl_align
            col_letter = cell.column_letter
            ws.column_dimensions[col_letter].width = max(22, len(headers[idx - 1]) + 6)

    # Reference sheet with existing companies & participants
    ref_ws = wb.create_sheet(title="المرجع_الحالي")
    ref_ws.sheet_view.rightToLeft = True
    ref_ws.append(["النوع", "المعرف", "الاسم", "التصنيف / الحالة", "قائمة الفرعيات", "قائمة المشاركين"])
    for cell in ref_ws[1]:
        cell.fill = header_fill
        cell.font = header_font
        cell.alignment = rtl_align

    sub_names: list[str] = []
    for company in Company.objects.order_by("type", "id"):
        type_label = "شركة أم" if company.type == Company.CompanyType.PARENT else "شركة فرعية"
        state_label = "نشطة" if company.is_active else "مؤرشفة"
        ref_ws.append(["شركة", company.pk, company.name, f"{type_label} ({state_label})"])
        if company.type == Company.CompanyType.SUBSIDIARY:
            sub_names.append(company.name)

    part_names: list[str] = []
    for part in Participation.objects.select_related("person").order_by("id"):
        ref_ws.append(["مشارك", part.pk, part.person.full_name, part.get_kind_display()])
        part_names.append(part.person.full_name)

    for idx, s_name in enumerate(sub_names, start=2):
        ref_ws.cell(row=idx, column=5, value=s_name)
    for idx, p_name in enumerate(part_names, start=2):
        ref_ws.cell(row=idx, column=6, value=p_name)

    for col in ("A", "B", "C", "D", "E", "F"):
        ref_ws.column_dimensions[col].width = 24

    # Smart dropdown validations (rows 2..200; showDropDown=False shows the arrow in OOXML)
    dv_company_type = DataValidation(
        type="list",
        formula1='"أم,فرعية"',
        allow_blank=True,
        showDropDown=False,
    )
    sheets_by_type["companies"].add_data_validation(dv_company_type)
    dv_company_type.add("B2:B200")

    dv_part_kind = DataValidation(
        type="list",
        formula1='"مال فقط,جهد فقط,جهد ومال"',
        allow_blank=True,
        showDropDown=False,
    )
    sheets_by_type["participants"].add_data_validation(dv_part_kind)
    dv_part_kind.add("B2:B200")

    sub_end_row = max(2, 1 + len(sub_names))
    part_end_row = max(2, 1 + len(part_names))
    sub_range = f"='المرجع_الحالي'!$E$2:$E${sub_end_row}"
    part_range = f"='المرجع_الحالي'!$F$2:$F${part_end_row}"

    dv_eff_sub = DataValidation(
        type="list",
        formula1=sub_range,
        allow_blank=True,
        showDropDown=False,
        errorStyle="warning",
    )
    sheets_by_type["effort_assignments"].add_data_validation(dv_eff_sub)
    dv_eff_sub.add("A2:A200")

    dv_eff_part = DataValidation(
        type="list",
        formula1=part_range,
        allow_blank=True,
        showDropDown=False,
        errorStyle="warning",
    )
    sheets_by_type["effort_assignments"].add_data_validation(dv_eff_part)
    dv_eff_part.add("B2:B200")

    dv_cap_part = DataValidation(
        type="list",
        formula1=part_range,
        allow_blank=True,
        showDropDown=False,
        errorStyle="warning",
    )
    sheets_by_type["capital_opening"].add_data_validation(dv_cap_part)
    dv_cap_part.add("A2:A200")

    dv_cap_sub = DataValidation(
        type="list",
        formula1=sub_range,
        allow_blank=True,
        showDropDown=False,
        errorStyle="warning",
    )
    sheets_by_type["capital_opening"].add_data_validation(dv_cap_sub)
    dv_cap_sub.add("B2:B200")

    buf = BytesIO()
    wb.save(buf)
    return buf.getvalue()


def _detect_target_type(sheet_name: str, explicit_target: str | None) -> str:
    if explicit_target and explicit_target in TARGET_FIELDS:
        return explicit_target
    norm_sheet = _normalize_text(sheet_name)
    for t_type, title in SHEET_TITLES.items():
        if norm_sheet == _normalize_text(title) or norm_sheet == t_type:
            return t_type
    if "شرك" in norm_sheet:
        return "companies"
    if "مشارك" in norm_sheet or "مستثمر" in norm_sheet:
        return "participants"
    if "جهد" in norm_sheet:
        return "effort_assignments"
    if "راس" in norm_sheet or "مال" in norm_sheet or "تخصيص" in norm_sheet:
        return "capital_opening"
    return "companies"


def _suggest_column_mapping(columns: list[str], target_type: str) -> dict[str, str]:
    mapping: dict[str, str] = {}
    norm_cols = {_normalize_text(col): col for col in columns}
    for field in TARGET_FIELDS[target_type]:
        key = field["key"]
        aliases = {_normalize_text(a) for a in FIELD_ALIASES.get(key, set())}
        aliases.add(_normalize_text(field["label"]))
        aliases.add(_normalize_text(key))
        matched_col = ""
        for norm_col, orig_col in norm_cols.items():
            if norm_col in aliases:
                matched_col = orig_col
                break
        if not matched_col:
            for norm_col, orig_col in norm_cols.items():
                if any(alias and (alias in norm_col or norm_col in alias) for alias in aliases):
                    matched_col = orig_col
                    break
        mapping[key] = matched_col
    return mapping


def _match_by_name(
    raw_name: str,
    candidates: list[tuple[int, str]],
) -> tuple[int | None, str, str]:
    """Return (matched_id, match_status, match_reason)."""
    norm = _normalize_text(raw_name)
    if not norm:
        return None, "needs_review", "الاسم فارغ"
    for cid, cname in candidates:
        if _normalize_text(cname) == norm:
            return cid, "auto_matched", f"مطابقة تلقائية مع '{cname}'"
    for cid, cname in candidates:
        cnorm = _normalize_text(cname)
        if norm in cnorm or cnorm in norm:
            return cid, "needs_review", f"مطابقة جزئية مقترحة مع '{cname}'"
    return None, "new", "لم يُعثر على سجل مطابق في القاعدة"


def _build_db_records(
    resolved_target: str,
    companies: list[Company],
    participations: list[Participation],
    effort_assignments: list[EffortAssignment],
) -> list[dict[str, Any]]:
    if resolved_target == "companies":
        return [
            {
                "id": c.pk,
                "label": f"{c.name} ({'أم' if c.type == Company.CompanyType.PARENT else 'فرعية'})",
                "name": c.name,
                "company_type": c.type,
            }
            for c in companies
        ]
    if resolved_target == "participants":
        return [
            {
                "id": p.pk,
                "label": f"{p.person.full_name} ({p.get_kind_display()})",
                "full_name": p.person.full_name,
                "kind": p.kind,
            }
            for p in participations
        ]
    if resolved_target == "effort_assignments":
        return [
            {
                "id": ea.pk,
                "label": f"{ea.subsidiary.name} — {ea.participation.person.full_name} ({(ea.effort_ratio * 100).normalize()}%)",
                "subsidiary_id": ea.subsidiary_id,
                "participation_id": ea.participation_id,
            }
            for ea in effort_assignments
        ]
    if resolved_target == "capital_opening":
        return [
            {
                "id": p.pk,
                "label": f"{p.person.full_name} ({p.get_kind_display()})",
                "full_name": p.person.full_name,
                "kind": p.kind,
            }
            for p in participations
        ]
    return []


def _parse_sheet_rows(
    raw_rows: list[tuple[Any, ...]],
    resolved_target: str,
    company_candidates: list[tuple[int, str]],
    sub_candidates: list[tuple[int, str]],
    part_candidates: list[tuple[int, str]],
    effort_assignments: list[EffortAssignment],
) -> dict[str, Any] | None:
    header_idx: int | None = None
    columns: list[str] = []
    for idx, row_vals in enumerate(raw_rows):
        cells = [_cell_to_str(v) for v in row_vals]
        if any(cells):
            header_idx = idx
            seen: dict[str, int] = {}
            for col_i, cell_val in enumerate(cells):
                col_name = cell_val or f"عمود_{col_i + 1}"
                if col_name in seen:
                    seen[col_name] += 1
                    col_name = f"{col_name}_{seen[col_name]}"
                else:
                    seen[col_name] = 1
                columns.append(col_name)
            break

    if header_idx is None or not columns:
        return None

    suggested_mapping = _suggest_column_mapping(columns, resolved_target)
    parsed_rows: list[dict[str, Any]] = []
    for offset, row_vals in enumerate(raw_rows[header_idx + 1 :], start=header_idx + 2):
        cells = [_cell_to_str(row_vals[i] if i < len(row_vals) else None) for i in range(len(columns))]
        if not any(cells):
            continue
        raw_dict = dict(zip(columns, cells))

        suggested_action = "create_new"
        suggested_target_id: int | None = None
        match_status = "new"
        match_reason = "سجل جديد"
        suggested_subsidiary_id: int | None = None
        suggested_participation_id: int | None = None

        if resolved_target == "companies":
            name_col = suggested_mapping.get("name", "")
            mid, mstatus, mreason = _match_by_name(raw_dict.get(name_col, ""), company_candidates)
            if mid is not None:
                suggested_action = "link"
                suggested_target_id = mid
            match_status, match_reason = mstatus, mreason

        elif resolved_target == "participants":
            name_col = suggested_mapping.get("full_name", "")
            mid, mstatus, mreason = _match_by_name(raw_dict.get(name_col, ""), part_candidates)
            if mid is not None:
                suggested_action = "link"
                suggested_target_id = mid
            match_status, match_reason = mstatus, mreason

        elif resolved_target == "effort_assignments":
            sub_col = suggested_mapping.get("subsidiary", "")
            part_col = suggested_mapping.get("participant", "")
            sub_id, sub_status, _ = _match_by_name(raw_dict.get(sub_col, ""), sub_candidates)
            part_id, part_status, _ = _match_by_name(raw_dict.get(part_col, ""), part_candidates)
            suggested_subsidiary_id = sub_id
            suggested_participation_id = part_id

            existing_ea = next(
                (ea for ea in effort_assignments if ea.subsidiary_id == sub_id and ea.participation_id == part_id),
                None,
            )
            if existing_ea is not None:
                suggested_action = "link"
                suggested_target_id = existing_ea.pk
                match_status = "auto_matched" if sub_status == "auto_matched" and part_status == "auto_matched" else "needs_review"
                match_reason = f"مطابقة مع نسبة الجهد الحالية في {existing_ea.subsidiary.name}"
            elif sub_id is not None and part_id is not None:
                suggested_action = "create_new"
                match_status = "auto_matched" if sub_status == "auto_matched" and part_status == "auto_matched" else "needs_review"
                match_reason = "تعيين جهد جديد لشركة ومشارك معروفين"
            else:
                suggested_action = "create_new"
                match_status = "needs_review"
                match_reason = "يرجى تحديد الشركة الفرعية والمشارك يدوياً"

        elif resolved_target == "capital_opening":
            part_col = suggested_mapping.get("participant", "")
            sub_col = suggested_mapping.get("subsidiary", "")
            part_id, part_status, part_reason = _match_by_name(raw_dict.get(part_col, ""), part_candidates)
            suggested_participation_id = part_id

            sub_raw = _normalize_text(raw_dict.get(sub_col, ""))
            if sub_raw not in {_normalize_text(t) for t in UNALLOCATED_TOKENS}:
                sub_id, sub_status, _ = _match_by_name(raw_dict.get(sub_col, ""), sub_candidates)
                suggested_subsidiary_id = sub_id
            else:
                sub_status = "auto_matched"

            if part_id is not None:
                suggested_action = "link"
                suggested_target_id = part_id
                if sub_raw not in {_normalize_text(t) for t in UNALLOCATED_TOKENS} and suggested_subsidiary_id is None:
                    match_status = "needs_review"
                    match_reason = "المشارك مطابق لكن الشركة الفرعية غير معروفة"
                else:
                    match_status = part_status if sub_status == "auto_matched" else "needs_review"
                    match_reason = part_reason
            else:
                suggested_action = "create_new"
                match_status = "new"
                match_reason = "مشارك جديد (سيُنشأ كمستثمر بالمال عند الحفظ)"

        parsed_rows.append(
            {
                "row_index": offset,
                "raw": raw_dict,
                "suggested_action": suggested_action,
                "suggested_target_id": suggested_target_id,
                "match_status": match_status,
                "match_reason": match_reason,
                "suggested_subsidiary_id": suggested_subsidiary_id,
                "suggested_participation_id": suggested_participation_id,
            }
        )

    return {
        "columns": columns,
        "suggested_mapping": suggested_mapping,
        "rows": parsed_rows,
    }


def parse_excel_workbook(
    *,
    file_obj: Any,
    sheet_name: str | None = None,
    target_type: str | None = None,
) -> dict[str, Any]:
    """Read-only parse of an .xlsx file returning all importable sheets, columns, and row match suggestions."""
    if target_type and target_type not in TARGET_FIELDS:
        raise ImportValidationError(f"نوع البيانات المستهدف غير صالح: {target_type}")

    try:
        wb = load_workbook(file_obj, data_only=True, read_only=True)
    except Exception as exc:
        raise ImportValidationError(
            "تعذر قراءة ملف Excel. تأكد من رفع ملف صالح بصيغة .xlsx."
        ) from exc

    raw_rows_by_sheet: dict[str, list[tuple[Any, ...]]] = {}
    try:
        sheets = list(wb.sheetnames)
        if not sheets:
            raise ImportValidationError("ملف Excel لا يحتوي على أي أوراق عمل.")

        selected_sheet = sheet_name if sheet_name in sheets else None
        if selected_sheet is None and target_type:
            expected_title = SHEET_TITLES[target_type]
            if expected_title in sheets:
                selected_sheet = expected_title
        if selected_sheet is None:
            non_ref = [s for s in sheets if _normalize_text(s) != _normalize_text("المرجع_الحالي")]
            selected_sheet = non_ref[0] if non_ref else sheets[0]

        ref_norm = _normalize_text("المرجع_الحالي")
        for s_name in sheets:
            if s_name == selected_sheet or _normalize_text(s_name) != ref_norm:
                raw_rows_by_sheet[s_name] = list(wb[s_name].iter_rows(values_only=True))
    finally:
        wb.close()

    resolved_target = _detect_target_type(selected_sheet, target_type)

    # Load DB reference lists (read-only)
    companies = list(Company.objects.order_by("type", "id"))
    subsidiaries = [c for c in companies if c.type == Company.CompanyType.SUBSIDIARY]
    participations = list(Participation.objects.select_related("person").order_by("id"))
    effort_assignments = list(
        EffortAssignment.objects.select_related("subsidiary", "participation__person")
        .filter(effective_to__isnull=True)
        .order_by("subsidiary_id", "id")
    )

    company_candidates = [(c.pk, c.name) for c in companies]
    sub_candidates = [(c.pk, c.name) for c in subsidiaries]
    part_candidates = [(p.pk, p.person.full_name) for p in participations]

    selected_parsed = _parse_sheet_rows(
        raw_rows_by_sheet[selected_sheet],
        resolved_target,
        company_candidates,
        sub_candidates,
        part_candidates,
        effort_assignments,
    )
    if selected_parsed is None:
        raise ImportValidationError(f"الورقة '{selected_sheet}' فارغة ولا تحتوي على صف عناوين.")

    parsed_sheets: list[dict[str, Any]] = []
    ref_norm = _normalize_text("المرجع_الحالي")
    for s_name in sheets:
        if _normalize_text(s_name) == ref_norm:
            continue
        if s_name == selected_sheet:
            s_target = resolved_target
            s_parsed = selected_parsed
        else:
            s_target = _detect_target_type(s_name, None)
            s_parsed = _parse_sheet_rows(
                raw_rows_by_sheet[s_name],
                s_target,
                company_candidates,
                sub_candidates,
                part_candidates,
                effort_assignments,
            )
        if s_parsed is None:
            continue
        parsed_sheets.append(
            {
                "sheet_name": s_name,
                "detected_target_type": s_target,
                "target_type": s_target,
                "target_fields": TARGET_FIELDS[s_target],
                "columns": s_parsed["columns"],
                "suggested_column_mapping": s_parsed["suggested_mapping"],
                "suggested_mapping": s_parsed["suggested_mapping"],
                "rows": s_parsed["rows"],
                "row_suggestions": s_parsed["rows"],
                "db_records": _build_db_records(s_target, companies, participations, effort_assignments),
                "has_data": len(s_parsed["rows"]) > 0,
            }
        )

    return {
        "sheets": sheets,
        "selected_sheet": selected_sheet,
        "target_type": resolved_target,
        "target_fields": TARGET_FIELDS[resolved_target],
        "all_target_fields": TARGET_FIELDS,
        "columns": selected_parsed["columns"],
        "suggested_mapping": selected_parsed["suggested_mapping"],
        "rows": selected_parsed["rows"],
        "db_records": _build_db_records(resolved_target, companies, participations, effort_assignments),
        "parsed_sheets": parsed_sheets,
        "reference_data": {
            "subsidiaries": [{"id": s.pk, "name": s.name, "is_active": s.is_active} for s in subsidiaries],
            "participants": [{"id": p.pk, "full_name": p.person.full_name, "kind": p.kind} for p in participations],
        },
    }


def _resolve_company_ref(
    ref_val: Any,
    raw_name: str,
    batch_ctx: dict[str, Any],
    *,
    subsidiary_only: bool = False,
) -> Company | None:
    if ref_val is not None and str(ref_val).strip():
        s_val = str(ref_val).strip()
        if s_val.startswith("temp:"):
            store = batch_ctx["subs_by_ref"] if subsidiary_only else batch_ctx["companies_by_ref"]
            return store.get(s_val)
        try:
            pk = int(s_val)
        except (TypeError, ValueError):
            return None
        qs = Company.objects.filter(pk=pk)
        if subsidiary_only:
            qs = qs.filter(type=Company.CompanyType.SUBSIDIARY)
        return qs.first()

    norm = _normalize_text(raw_name)
    if not norm:
        return None
    norm_store = batch_ctx["subs_by_norm_name"] if subsidiary_only else batch_ctx["companies_by_norm_name"]
    if norm in norm_store:
        return norm_store[norm]
    qs = Company.objects.filter(name__iexact=raw_name.strip())
    if subsidiary_only:
        qs = qs.filter(type=Company.CompanyType.SUBSIDIARY)
    return qs.first()


def _resolve_participation_ref(
    ref_val: Any,
    raw_name: str,
    batch_ctx: dict[str, Any],
) -> Participation | None:
    if ref_val is not None and str(ref_val).strip():
        s_val = str(ref_val).strip()
        if s_val.startswith("temp:"):
            return batch_ctx["parts_by_ref"].get(s_val)
        try:
            pk = int(s_val)
        except (TypeError, ValueError):
            return None
        return Participation.objects.select_related("person").filter(pk=pk).first()

    norm = _normalize_text(raw_name)
    if not norm:
        return None
    if norm in batch_ctx["parts_by_norm_name"]:
        return batch_ctx["parts_by_norm_name"][norm]
    part = Participation.objects.select_related("person").filter(
        person__full_name__iexact=raw_name.strip(), ended_on__isnull=True
    ).first()
    if part is not None:
        return part
    return Participation.objects.select_related("person").filter(person__full_name__iexact=raw_name.strip()).first()


def _execute_sheet_import(
    *,
    target_type: str,
    column_mapping: dict[str, str],
    row_mappings: list[dict[str, Any]],
    rows: list[dict[str, Any]],
    base_ref: str,
    imported_by: Any,
    batch_ctx: dict[str, Any],
    sheet_name: str = "",
) -> dict[str, int]:
    """Validate and execute a single sheet's mapped rows inside an active atomic transaction."""
    if target_type not in TARGET_FIELDS:
        raise ImportValidationError(f"نوع البيانات المستهدف غير صالح: {target_type}")

    sheet_prefix = f"ورقة '{sheet_name}': " if sheet_name else ""

    for field in TARGET_FIELDS[target_type]:
        if field["required"] and not str(column_mapping.get(field["key"], "")).strip():
            raise ImportValidationError(f"{sheet_prefix}يجب ربط العمود الإلزامي: '{field['label']}'.")

    mapping_by_row: dict[int, dict[str, Any]] = {}
    for rm in row_mappings:
        r_idx = int(rm["row_index"])
        if r_idx in mapping_by_row:
            raise ImportValidationError(f"{sheet_prefix}تكرار ربط الصف رقم {r_idx}.")
        mapping_by_row[r_idx] = rm

    active_rows: list[tuple[int, dict[str, Any], dict[str, Any]]] = []
    for row in rows:
        r_idx = int(row["row_index"])
        rm = mapping_by_row.get(r_idx)
        if rm is None:
            raise ImportValidationError(f"{sheet_prefix}الصف {r_idx} لا يحتوي على قرار ربط.")
        action = str(rm.get("action", "")).strip()
        if action not in {"link", "create_new", "ignore"}:
            raise ImportValidationError(f"{sheet_prefix}الصف {r_idx}: إجراء الربط '{action}' غير صالح.")
        if action == "ignore":
            continue
        active_rows.append((r_idx, dict(row.get("raw") or {}), rm))

    if not active_rows:
        raise ImportValidationError(f"{sheet_prefix}لا توجد صفوف فعّالة للاستيراد (كل الصفوف متجاهلة أو فارغة).")

    def val(raw: dict[str, Any], field_key: str) -> str:
        col = column_mapping.get(field_key, "")
        return _cell_to_str(raw.get(col, "")) if col else ""

    created_count = 0
    linked_count = 0
    ignored_count = len(rows) - len(active_rows)

    if target_type == "companies":
        seen_targets: set[int] = set()
        seen_company_names: dict[str, int] = {}
        seen_parent_rows: list[int] = []
        for r_idx, raw, rm in active_rows:
            action = rm["action"]
            name = val(raw, "name")
            if not name:
                raise ImportValidationError(f"{sheet_prefix}الصف {r_idx}: اسم الشركة مطلوب.")
            norm_name = _normalize_text(name)
            if norm_name in seen_company_names:
                raise ImportValidationError(
                    f"{sheet_prefix}تكرار اسم الشركة '{name}' أكثر من مرة في الملف (الصفوف {seen_company_names[norm_name]} و{r_idx})."
                )
            seen_company_names[norm_name] = r_idx
            ctype = _parse_company_type(val(raw, "company_type"), r_idx)
            if ctype == Company.CompanyType.PARENT:
                seen_parent_rows.append(r_idx)
                if len(seen_parent_rows) > 1:
                    raise ImportValidationError(
                        f"{sheet_prefix}لا يمكن وجود أكثر من شركة أم واحدة في الملف (الصفوف {', '.join(map(str, seen_parent_rows))})."
                    )
                if action == "create_new" and Company.objects.filter(type=Company.CompanyType.PARENT).exists():
                    raise ImportValidationError(
                        f"{sheet_prefix}الصف {r_idx}: توجد شركة أم مسجلة مسبقاً في قاعدة البيانات؛ اختر ربطها بدلاً من إنشاء شركة أم جديدة."
                    )
            sector = val(raw, "sector")
            founded_on = _parse_date(val(raw, "founded_on"), "تاريخ التأسيس", r_idx)
            eff_raw = val(raw, "effort_share")
            mon_raw = val(raw, "money_share")

            if action == "link":
                target_id = rm.get("target_id")
                if not target_id:
                    raise ImportValidationError(f"{sheet_prefix}الصف {r_idx}: يجب اختيار الشركة المراد ربطها.")
                tid = int(target_id)
                if tid in seen_targets:
                    raise ImportValidationError(f"{sheet_prefix}تضارب في الربط: تم ربط أكثر من صف بالشركة #{tid}.")
                seen_targets.add(tid)
                company = Company.objects.filter(pk=tid).first()
                if company is None:
                    raise ImportValidationError(f"{sheet_prefix}الصف {r_idx}: الشركة #{tid} غير موجودة.")
                if sector and sector != company.sector:
                    old_sector = company.sector
                    company.sector = sector
                    company.updated_by = imported_by
                    company.save(update_fields=["sector", "updated_by", "updated_at"])
                    audit(
                        actor=imported_by,
                        action="excel_import_update_company",
                        obj=company,
                        old={"sector": old_sector},
                        new={"sector": sector},
                        reason="تحديث بيانات شركة عبر استيراد Excel",
                        decision_ref=base_ref,
                        effective_on=founded_on,
                    )
                linked_count += 1
            else:
                if Company.objects.filter(name__iexact=name).exists():
                    raise ImportValidationError(
                        f"{sheet_prefix}الصف {r_idx}: الشركة '{name}' موجودة مسبقاً؛ اختر ربطها بالسجل الموجود بدلاً من إنشاء سجل جديد."
                    )
                company = create_company(
                    name=name,
                    founded_on=founded_on,
                    company_type=ctype,
                    sector=sector,
                    actor=imported_by,
                    decision_ref=base_ref,
                )
                created_count += 1

            batch_ctx["companies_by_norm_name"][_normalize_text(company.name)] = company
            if sheet_name:
                batch_ctx["companies_by_ref"][f"temp:{sheet_name}:{r_idx}"] = company
            if company.type == Company.CompanyType.SUBSIDIARY:
                batch_ctx["subs_by_norm_name"][_normalize_text(company.name)] = company
                if sheet_name:
                    batch_ctx["subs_by_ref"][f"temp:{sheet_name}:{r_idx}"] = company

            if (eff_raw or mon_raw) and company.type == Company.CompanyType.SUBSIDIARY:
                eff_dec = _parse_ratio(eff_raw, "حصة الجهد", r_idx)
                mon_dec = _parse_ratio(mon_raw, "حصة المال", r_idx)
                set_company_split(
                    subsidiary=company,
                    effort_share=eff_dec,
                    money_share=mon_dec,
                    effective_from=founded_on,
                    decision_ref=base_ref,
                    actor=imported_by,
                )

    elif target_type == "participants":
        seen_targets = set()
        seen_part_names: dict[str, int] = {}
        for r_idx, raw, rm in active_rows:
            action = rm["action"]
            full_name = val(raw, "full_name")
            if not full_name:
                raise ImportValidationError(f"{sheet_prefix}الصف {r_idx}: الاسم الكامل مطلوب.")
            norm_full_name = _normalize_text(full_name)
            if norm_full_name in seen_part_names:
                raise ImportValidationError(
                    f"{sheet_prefix}تكرار اسم المشارك '{full_name}' أكثر من مرة في الملف (الصفوف {seen_part_names[norm_full_name]} و{r_idx})."
                )
            seen_part_names[norm_full_name] = r_idx
            kind = _parse_participation_kind(val(raw, "kind"), r_idx)
            started_on = _parse_date(val(raw, "started_on"), "تاريخ البدء", r_idx)
            phone = val(raw, "phone")

            if action == "link":
                target_id = rm.get("target_id")
                if not target_id:
                    raise ImportValidationError(f"{sheet_prefix}الصف {r_idx}: يجب اختيار المشارك المراد ربطه.")
                tid = int(target_id)
                if tid in seen_targets:
                    raise ImportValidationError(f"{sheet_prefix}تضارب في الربط: تم ربط أكثر من صف بالمشارك #{tid}.")
                seen_targets.add(tid)
                part = Participation.objects.select_related("person").filter(pk=tid).first()
                if part is None:
                    raise ImportValidationError(f"{sheet_prefix}الصف {r_idx}: المشارك #{tid} غير موجود.")
                if phone and phone != part.person.phone:
                    old_phone = part.person.phone
                    part.person.phone = phone
                    part.person.updated_by = imported_by
                    part.person.save(update_fields=["phone", "updated_by", "updated_at"])
                    audit(
                        actor=imported_by,
                        action="excel_import_update_person",
                        obj=part.person,
                        old={"phone": old_phone},
                        new={"phone": phone},
                        reason="تحديث بيانات مشارك عبر استيراد Excel",
                        decision_ref=base_ref,
                        effective_on=started_on,
                    )
                linked_count += 1
            else:
                if Participation.objects.filter(person__full_name__iexact=full_name, ended_on__isnull=True).exists():
                    raise ImportValidationError(
                        f"{sheet_prefix}الصف {r_idx}: المشارك '{full_name}' موجود مسبقاً؛ اختر ربطه بالسجل الموجود بدلاً من إنشاء سجل جديد."
                    )
                person = create_person(full_name=full_name, phone=phone, actor=imported_by)
                part = create_participation(
                    person=person,
                    kind=kind,
                    started_on=started_on,
                    actor=imported_by,
                    decision_ref=base_ref,
                )
                created_count += 1

            batch_ctx["parts_by_norm_name"][_normalize_text(part.person.full_name)] = part
            if sheet_name:
                batch_ctx["parts_by_ref"][f"temp:{sheet_name}:{r_idx}"] = part

    elif target_type == "effort_assignments":
        grouped: dict[tuple[int, date], list[tuple[Participation, Decimal, str]]] = defaultdict(list)
        subs_cache: dict[int, Company] = {}
        seen_effort_pairs: dict[tuple[int, int], int] = {}

        for r_idx, raw, rm in active_rows:
            action = rm["action"]
            sub: Company | None = None
            part: Participation | None = None

            if action == "link" and rm.get("target_id"):
                ea = EffortAssignment.objects.select_related("subsidiary", "participation").filter(
                    pk=int(rm["target_id"])
                ).first()
                if ea is None:
                    raise ImportValidationError(f"{sheet_prefix}الصف {r_idx}: سجل نسبة الجهد #{rm['target_id']} غير موجود.")
                sub = ea.subsidiary
                part = ea.participation
                linked_count += 1
            else:
                created_count += 1

            if rm.get("subsidiary_id") or sub is None:
                resolved_sub = _resolve_company_ref(
                    rm.get("subsidiary_id"),
                    val(raw, "subsidiary"),
                    batch_ctx,
                    subsidiary_only=True,
                )
                if rm.get("subsidiary_id") or resolved_sub is not None:
                    sub = resolved_sub
            if sub is None:
                raise ImportValidationError(
                    f"{sheet_prefix}الصف {r_idx}: الشركة الفرعية '{val(raw, 'subsidiary')}' غير موجودة."
                )

            if rm.get("participation_id") or part is None:
                resolved_part = _resolve_participation_ref(
                    rm.get("participation_id"),
                    val(raw, "participant"),
                    batch_ctx,
                )
                if rm.get("participation_id") or resolved_part is not None:
                    part = resolved_part
            if part is None:
                raise ImportValidationError(
                    f"{sheet_prefix}الصف {r_idx}: المشارك '{val(raw, 'participant')}' غير موجود."
                )

            pair_key = (sub.pk, part.pk)
            if pair_key in seen_effort_pairs:
                raise ImportValidationError(
                    f"{sheet_prefix}تكرار نفس المشارك '{part.person.full_name}' مع نفس الفرعية '{sub.name}' أكثر من مرة في ورقة نسب الجهد (الصفوف {seen_effort_pairs[pair_key]} و{r_idx})."
                )
            seen_effort_pairs[pair_key] = r_idx

            ratio = _parse_ratio(val(raw, "effort_ratio"), "نسبة الجهد", r_idx)
            eff_from = _parse_date(val(raw, "effective_from"), "تاريخ السريان", r_idx)
            row_ref = val(raw, "decision_ref") or base_ref

            subs_cache[sub.pk] = sub
            grouped[(sub.pk, eff_from)].append((part, ratio, row_ref))

        touched_subs: set[int] = set()
        for (sub_id, eff_from), items in sorted(grouped.items(), key=lambda x: (x[0][0], x[0][1])):
            sub = subs_cache[sub_id]
            rebalance_effort_assignments(
                subsidiary=sub,
                effective_from=eff_from,
                assignments=[(p, r) for p, r, _ in items],
                decision_ref=items[0][2],
                actor=imported_by,
            )
            touched_subs.add(sub_id)

        for sub_id in touched_subs:
            validate_effort_ratios(subs_cache[sub_id])

    elif target_type == "capital_opening":
        cap_groups: dict[tuple[int, date], dict[str, Any]] = {}
        new_parts_by_name: dict[str, Participation] = {}

        for r_idx, raw, rm in active_rows:
            action = rm["action"]
            eff_on = _parse_date(val(raw, "effective_on"), "تاريخ السريان", r_idx)
            amount = round_money(_parse_decimal(val(raw, "amount"), "المبلغ", r_idx))
            if amount <= ZERO:
                raise ImportValidationError(f"{sheet_prefix}الصف {r_idx}: المبلغ يجب أن يكون أكبر من الصفر.")
            row_ref = val(raw, "decision_ref") or base_ref

            part: Participation | None = None
            if action == "link":
                pid = rm.get("participation_id") or rm.get("target_id")
                if not pid:
                    raise ImportValidationError(f"{sheet_prefix}الصف {r_idx}: يجب اختيار المشارك المراد ربط الصف به.")
                part = _resolve_participation_ref(pid, "", batch_ctx)
                if part is None:
                    raise ImportValidationError(f"{sheet_prefix}الصف {r_idx}: المشارك #{pid} غير موجود.")
                linked_count += 1
            else:
                part_name = val(raw, "participant")
                if not part_name:
                    raise ImportValidationError(f"{sheet_prefix}الصف {r_idx}: اسم المشارك مطلوب.")
                norm_p = _normalize_text(part_name)
                if norm_p in new_parts_by_name:
                    part = new_parts_by_name[norm_p]
                elif norm_p in batch_ctx["parts_by_norm_name"]:
                    part = batch_ctx["parts_by_norm_name"][norm_p]
                else:
                    existing_part = Participation.objects.filter(
                        person__full_name__iexact=part_name, ended_on__isnull=True
                    ).first()
                    if existing_part is not None:
                        part = existing_part
                    else:
                        person = create_person(full_name=part_name, actor=imported_by)
                        part = create_participation(
                            person=person,
                            kind=Participation.Kind.MONEY_ONLY,
                            started_on=eff_on,
                            actor=imported_by,
                            decision_ref=row_ref,
                        )
                    new_parts_by_name[norm_p] = part
                    batch_ctx["parts_by_norm_name"][norm_p] = part
                created_count += 1

            sub: Company | None = None
            if rm.get("subsidiary_id"):
                sub = _resolve_company_ref(rm["subsidiary_id"], "", batch_ctx, subsidiary_only=True)
                if sub is None:
                    raise ImportValidationError(f"{sheet_prefix}الصف {r_idx}: الشركة الفرعية المحددة غير موجودة.")
            else:
                sub_raw = val(raw, "subsidiary")
                if _normalize_text(sub_raw) not in {_normalize_text(t) for t in UNALLOCATED_TOKENS}:
                    sub = _resolve_company_ref(None, sub_raw, batch_ctx, subsidiary_only=True)
                    if sub is None:
                        raise ImportValidationError(
                            f"{sheet_prefix}الصف {r_idx}: الشركة الفرعية '{sub_raw}' غير موجودة."
                        )

            g_key = (part.pk, eff_on)
            if g_key not in cap_groups:
                cap_groups[g_key] = {
                    "participation": part,
                    "total_amount": ZERO,
                    "allocs": defaultdict(lambda: ZERO),
                    "subs": {},
                    "decision_ref": row_ref,
                }
            grp = cap_groups[g_key]
            grp["total_amount"] = round_money(grp["total_amount"] + amount)
            if sub is not None:
                grp["allocs"][sub.pk] = round_money(grp["allocs"][sub.pk] + amount)
                grp["subs"][sub.pk] = sub

        for (_, eff_on), grp in sorted(cap_groups.items(), key=lambda x: (x[0][1], x[0][0])):
            alloc_list = [(grp["subs"][sid], amt) for sid, amt in grp["allocs"].items() if amt > ZERO]
            add_capital(
                participation=grp["participation"],
                amount=grp["total_amount"],
                effective_on=eff_on,
                allocations=alloc_list,
                decision_ref=grp["decision_ref"],
                performed_by=imported_by,
                note="استيراد رأس مال عبر Excel",
            )
        verify_capital_balance()

    return {
        "created_count": created_count,
        "linked_count": linked_count,
        "ignored_count": ignored_count,
    }


def _new_batch_ctx() -> dict[str, Any]:
    return {
        "companies_by_ref": {},
        "companies_by_norm_name": {},
        "subs_by_ref": {},
        "subs_by_norm_name": {},
        "parts_by_ref": {},
        "parts_by_norm_name": {},
    }


@transaction.atomic
def commit_excel_import(
    *,
    target_type: str,
    column_mapping: dict[str, str],
    row_mappings: list[dict[str, Any]],
    rows: list[dict[str, Any]],
    decision_ref: str = "",
    file_name: str = "excel_import.xlsx",
    imported_by: Any = None,
) -> dict[str, Any]:
    """Atomically validate and commit mapped Excel rows (single-sheet) using domain services."""
    if target_type not in TARGET_FIELDS:
        raise ImportValidationError(f"نوع البيانات المستهدف غير صالح: {target_type}")

    base_ref = decision_ref.strip() or f"EXCEL-{target_type.upper()}-{date.today().isoformat()}"
    counts = _execute_sheet_import(
        target_type=target_type,
        column_mapping=column_mapping,
        row_mappings=row_mappings,
        rows=rows,
        base_ref=base_ref,
        imported_by=imported_by,
        batch_ctx=_new_batch_ctx(),
    )
    created_count = counts["created_count"]
    linked_count = counts["linked_count"]
    ignored_count = counts["ignored_count"]

    batch_key = f"excel-{target_type}-{datetime.now().strftime('%Y%m%d%H%M%S%f')}"
    batch = ImportBatch.objects.create(
        batch_key=batch_key,
        kind=f"excel_{target_type}",
        file_name=file_name[:255] or "excel_import.xlsx",
        imported_by=imported_by,
        status=ImportBatch.Status.COMPLETED,
        row_count=created_count + linked_count,
    )
    audit(
        actor=imported_by,
        action="excel_import_commit",
        obj=batch,
        old=None,
        new={
            "target_type": target_type,
            "created_count": created_count,
            "linked_count": linked_count,
            "ignored_count": ignored_count,
        },
        reason=f"استيراد بيانات أساسية ({SHEET_TITLES[target_type]}) عبر Excel",
        decision_ref=base_ref,
        effective_on=date.today(),
    )

    return {
        "batch_id": batch.pk,
        "target_type": target_type,
        "created_count": created_count,
        "linked_count": linked_count,
        "ignored_count": ignored_count,
        "row_count": batch.row_count,
    }


@transaction.atomic
def commit_excel_multi_import(
    *,
    sheets: list[dict[str, Any]],
    decision_ref: str = "",
    file_name: str = "excel_import.xlsx",
    imported_by: Any = None,
) -> dict[str, Any]:
    """Atomically validate and commit multiple Excel sheets in logical dependency order."""
    if not isinstance(sheets, list) or not sheets:
        raise ImportValidationError("يرجى تفعيل ورقة عمل واحدة على الأقل للاستيراد.")

    indexed_sheets: list[tuple[int, int, dict[str, Any]]] = []
    for idx, sheet in enumerate(sheets):
        if not isinstance(sheet, dict):
            raise ImportValidationError("صيغة بيانات الورقة غير صالحة.")
        t_type = str(sheet.get("target_type", "")).strip()
        if t_type not in TARGET_FIELDS:
            raise ImportValidationError(f"نوع البيانات المستهدف غير صالح: {t_type}")
        indexed_sheets.append((SHEET_EXECUTION_ORDER.get(t_type, 99), idx, sheet))

    indexed_sheets.sort(key=lambda item: (item[0], item[1]))

    base_ref = decision_ref.strip() or f"EXCEL-MULTI-{date.today().isoformat()}"
    batch_ctx = _new_batch_ctx()
    total_created = 0
    total_linked = 0
    total_ignored = 0
    sheets_summary: list[dict[str, Any]] = []

    for _, _, sheet in indexed_sheets:
        s_name = str(sheet.get("sheet_name", "")).strip()
        t_type = str(sheet.get("target_type", "")).strip()
        counts = _execute_sheet_import(
            target_type=t_type,
            column_mapping=dict(sheet.get("column_mapping") or {}),
            row_mappings=list(sheet.get("row_mappings") or []),
            rows=list(sheet.get("rows") or []),
            base_ref=base_ref,
            imported_by=imported_by,
            batch_ctx=batch_ctx,
            sheet_name=s_name,
        )
        total_created += counts["created_count"]
        total_linked += counts["linked_count"]
        total_ignored += counts["ignored_count"]
        sheets_summary.append(
            {
                "sheet_name": s_name or SHEET_TITLES[t_type],
                "target_type": t_type,
                **counts,
            }
        )

    verify_capital_balance()

    batch_key = f"excel-multi-{datetime.now().strftime('%Y%m%d%H%M%S%f')}"
    batch = ImportBatch.objects.create(
        batch_key=batch_key,
        kind="excel_multi",
        file_name=file_name[:255] or "excel_import.xlsx",
        imported_by=imported_by,
        status=ImportBatch.Status.COMPLETED,
        row_count=total_created + total_linked,
    )
    audit(
        actor=imported_by,
        action="excel_import_commit",
        obj=batch,
        old=None,
        new={
            "target_type": "multi",
            "created_count": total_created,
            "linked_count": total_linked,
            "ignored_count": total_ignored,
            "sheets_summary": sheets_summary,
        },
        reason="استيراد بيانات أساسية متعدد الأوراق عبر Excel",
        decision_ref=base_ref,
        effective_on=date.today(),
    )

    return {
        "batch_id": batch.pk,
        "target_type": "multi",
        "created_count": total_created,
        "linked_count": total_linked,
        "ignored_count": total_ignored,
        "row_count": batch.row_count,
        "sheets_summary": sheets_summary,
    }
