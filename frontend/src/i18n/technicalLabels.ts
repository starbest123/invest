/**
 * Arabic display labels for technical keys stored in audit_log and rule_set.
 * These helpers are display-only: the stored/submitted keys and values stay raw.
 */
import { formatDate, formatDateTime, formatMoney, formatRatio } from "../utils/format";

const ACTION_LABELS: Record<string, string> = {
  create_company: "إنشاء شركة",
  archive_company: "أرشفة شركة",
  unarchive_company: "إلغاء أرشفة شركة",
  set_company_split: "تحديد تقسيم الشركة",
  create_person: "إنشاء شخص",
  create_participation: "إضافة مشاركة",
  rebalance_effort_assignments: "إعادة موازنة توزيع الجهد",
  create_fiscal_year: "إنشاء سنة تجارية",
  set_rule: "إصدار قاعدة جديدة",
  create_app_user: "إنشاء حساب مستخدم",
  update_app_user: "تحديث حساب مستخدم",
  create_budget: "إنشاء ميزانية",
  update_budget_line: "تعديل بند ميزانية",
  update_manual_budget_line: "تعديل بند ميزانية",
  submit_budget: "تقديم ميزانية",
  return_budget_to_draft: "إعادة الميزانية للمسودة",
  approve_budget: "اعتماد ميزانية",
  original: "أصلية",
  correction: "تصحيحية",
  create_asset: "إنشاء أصل",
  approve_asset: "اعتماد أصل",
  update_asset: "تعديل خصائص أصل",
  set_asset_market_valuation: "تحديد قيمة سوقية لأصل",
  create_depreciation_entry: "تسجيل إهلاك",
  create_intercompany_loan: "إنشاء سلفة بين الشركات",
  approve_intercompany_loan: "اعتماد سلفة بين الشركات",
  record_loan_repayment: "تسجيل تسديد سلفة",
  prepare_distribution: "تحضير توزيع",
  review_distribution: "مراجعة توزيع",
  approve_distribution: "اعتماد توزيع",
  record_entitlement_choice: "تسجيل اختيار الاستحقاق",
  record_payment: "تسجيل دفعة",
  reverse_payment: "عكس دفعة",
  record_zakat_advance: "تسجيل تسبيق زكاة",
  compute_fiscal_year_zakat: "حساب زكاة السنة",
  approve_fiscal_year_zakat: "اعتماد زكاة السنة",
  import_migration_2025: "استيراد ترحيل 2025",
  capital_initial: "رأس مال أصلي",
  capital_addition: "إضافة رأسمالية",
  capital_withdrawal: "سحب رأس مال",
  capital_reduction: "تخفيض رأس مال",
  capital_loss_reduction: "تخفيض رأس مال بسبب خسارة",
  capital_profit_reinvest: "إعادة ضخ أرباح",
  capital_allocation: "تخصيص رأس مال",
  capital_reallocation: "إعادة تخصيص رأس مال",
  capital_opening_balance: "رصيد افتتاحي",
  "capital profit reinvest": "إعادة ضخ أرباح رأس المال",
  profit_reinvest: "إعادة ضخ أرباح رأس المال",
};

/** أنواع الحركات الرأسمالية كما تُخزَّن في `kind` (بلا بادئة). */
const CAPITAL_KIND_LABELS: Record<string, string> = {
  initial: "رأس مال أصلي",
  addition: "إيداع رأس مال",
  withdrawal: "سحب رأس مال",
  allocation: "تخصيص رأس مال",
  reallocation: "إعادة تخصيص رأس مال",
  reduction: "تخفيض رأس مال",
  loss_reduction: "تخفيض رأس مال بسبب خسارة",
  profit_reinvest: "إعادة ضخ أرباح",
};

const OBJECT_TYPE_LABELS: Record<string, string> = {
  Budget: "ميزانية",
  BudgetLine: "بند ميزانية",
  BudgetLineEdit: "سجل تعديل بند ميزانية",
  Company: "شركة",
  CompanySplit: "تقسيم شركة",
  Person: "شخص",
  Participation: "مشاركة",
  EffortAssignment: "توزيع جهد",
  CapitalOperation: "عملية رأس المال",
  CapitalMovement: "حركة رأس المال",
  AllocationMovement: "حركة تخصيص",
  Asset: "أصل",
  AssetValuation: "تقييم سوقي لأصل",
  DepreciationEntry: "إهلاك",
  Distribution: "توزيع",
  DistributionLine: "بند توزيع",
  Entitlement: "استحقاق",
  EntitlementChoice: "اختيار استحقاق",
  Payment: "دفعة",
  IntercompanyLoan: "سلفة بين الشركات",
  LoanRepayment: "تسديد سلفة",
  ZakatCalculation: "حساب زكاة",
  ZakatAdvance: "تسبيق زكاة",
  ZakatCarryover: "مرحّل زكاة",
  FiscalYear: "سنة تجارية",
  RuleSet: "إعداد",
  AppUser: "حساب مستخدم",
  ImportBatch: "دفعة استيراد",
  AuditLog: "سجل تدقيق",
};

const ROLE_LABELS: Record<string, string> = {
  admin: "مدير النظام",
  effort_partner: "شريك جهد",
  investor: "مستثمر",
};

const COMPANY_TYPE_LABELS: Record<string, string> = {
  parent: "شركة أم",
  subsidiary: "شركة فرعية",
};

/** عناوين حقول حمولة سجل التدقيق (old_value / new_value). */
const AUDIT_FIELD_LABELS: Record<string, string> = {
  id: "الرقم المرجعي",
  kind: "نوع الحركة",
  type: "النوع",
  role: "الدور",
  status: "الحالة",
  is_active: "نشط",
  password_reset: "إعادة تعيين كلمة المرور",
  key: "الإعداد",
  value: "القيمة",
  version: "الإصدار",
  amount: "المبلغ",
  entered_at: "وقت الإدخال",
  effective_on: "تاريخ السريان",
  effective_from: "تاريخ السريان",
  ended_on: "تاريخ الانتهاء",
  founded_on: "تاريخ الإنشاء",
  started_on: "تاريخ البداية",
  capital_movements: "حركات رأس المال",
  allocation_movements: "حركات التخصيص",
  subsidiary_id: "الشركة الفرعية",
  participation_id: "المشاركة",
  source_capital_movement_id: "حركة رأس المال المصدر",
  source_entitlement_id: "الاستحقاق المصدر",
  person_id: "الشخص",
  full_name: "الاسم الكامل",
  name: "الاسم",
  phone: "الهاتف",
  sector: "المجال",
  username: "اسم المستخدم",
  effort_share: "حصة الجهد",
  money_share: "حصة المال",
  reason: "السبب",
  decision_ref: "مرجع القرار",
  actor: "الفاعل",
  budget_id: "الميزانية",
  fiscal_year_id: "السنة التجارية",
  fiscal_year: "السنة التجارية",
  net_result: "النتيجة الصافية",
  gross_profit: "الربح الإجمالي",
  result_before_grants: "النتيجة قبل المنح",
  grants_total: "إجمالي المنح",
  zakat_due: "الزكاة المستحقة",
  nisab: "النصاب",
  entitlement_id: "الاستحقاق",
  paid_on: "تاريخ الدفع",
  payment_kind: "نوع الدفع",
  method: "طريقة الدفع",
  withdrawn_amount: "المسحوب",
  reinvested_amount: "المعاد ضخه",
  remaining_amount: "المتبقي",
  private_funds: "الأموال الخاصة",
  zakat_base: "وعاء الزكاة",
  advance_amount: "التسبيق",
  carry_forward: "المرحّل",
  cash_treasury: "الخزينة النقدية",
  reference: "المرجع",
  note: "ملاحظة",
  label: "التسمية",
  year: "السنة",
};

const ENUM_VALUE_LABELS: Record<string, string> = {
  draft: "مسودة",
  submitted: "مقدَّمة",
  approved: "معتمدة",
  rejected: "مرفوضة",
  draft_incomplete: "مسودة غير مكتملة",
  profit: "ربح",
  loss: "خسارة",
  cash: "سحب نقدي",
  reinvest: "إعادة ضخ",
  bank_transfer: "تحويل بنكي",
  active: "نشط",
  archived: "مؤرشف",
};

const MONTH_NAMES = [
  "جانفي",
  "فيفري",
  "مارس",
  "أفريل",
  "ماي",
  "جوان",
  "جويلية",
  "أوت",
  "سبتمبر",
  "أكتوبر",
  "نوفمبر",
  "ديسمبر",
];

const RULE_KEY_LABELS: Record<string, string> = {
  nisab: "نصاب الزكاة للسنة",
  zakat_rate: "نسبة الزكاة الشرعية",
  grant_rate_staff: "نسبة منح الموظفين",
  grant_rate_charity: "نسبة المشاريع الخيرية",
  grant_rate_sadaqa: "نسبة صدقة جارية",
  withdraw_deadline: "آخر موعد لسحب الأرباح (شهر-يوم)",
  withdraw_grace_days: "مهلة السحب بعد الاعتماد المتأخر (أيام)",
  asset_categories: "تصنيفات الأصول",
  reconciliation_threshold: "حد تنبيه مطابقة النتيجة",
  reconciliation_diff_threshold: "حد تنبيه مطابقة النتيجة مع السنة السابقة",
  reconciliation_threshold_pct: "حد تنبيه المطابقة",
  fiscal_year_start: "بداية السنة التجارية (شهر-يوم)",
};

export function translateAction(action: unknown): string {
  const key = String(action ?? "");
  return ACTION_LABELS[key] ?? CAPITAL_KIND_LABELS[key] ?? "عملية غير معرفة";
}

/** عنوان عربي لحقل في حمولة سجل التدقيق. لا يُظهر أي مفتاح إنجليزي. */
export function labelAuditField(key: unknown): string {
  return AUDIT_FIELD_LABELS[String(key ?? "")] ?? "حقل إضافي";
}

const RATIO_KEYS = /_share$/;
const MONEY_KEYS = /^(amount|price|cost|total|balance)$/;

/** قيمة حقل في سجل التدقيق معروضة بالعربية: مبلغ، نسبة، تاريخ، رمز، أو نص. */
export function formatAuditValue(key: unknown, value: unknown): string {
  if (value === null || value === undefined || value === "") return "—";
  if (typeof value === "boolean") return value ? "نعم" : "لا";

  const field = String(key ?? "");
  if (typeof value === "object") return "—";

  if (field === "kind" || field === "action") return translateAction(value);
  if (field === "type") return COMPANY_TYPE_LABELS[String(value)] ?? String(value);
  if (field === "role") return ROLE_LABELS[String(value)] ?? String(value);
  if (field === "status" || field === "payment_kind" || field === "method") {
    return ENUM_VALUE_LABELS[String(value)] ?? String(value);
  }

  if (RATIO_KEYS.test(field)) return formatRatio(value as string | number);
  if (MONEY_KEYS.test(field)) return formatMoney(value as string | number);
  if (field.endsWith("_at")) return formatDateTime(String(value));
  if (field.endsWith("_on") || field.endsWith("_from")) return formatDate(String(value));
  if (field === "id" || field.endsWith("_id")) return `#${String(value)}`;

  return String(value);
}

export function translateObjectType(objectType: unknown): string {
  return OBJECT_TYPE_LABELS[String(objectType ?? "")] ?? "كائن غير معروف";
}

export function translateRuleKey(key: unknown): string {
  return RULE_KEY_LABELS[String(key ?? "")] ?? "إعداد غير معروف";
}

/** Matches Arabic labels and raw stored keys without changing either one. */
export function auditSearchHaystack(log: any): string {
  return [
    log?.actor,
    log?.reason,
    log?.decision_ref,
    log?.action,
    translateAction(log?.action),
    log?.object_type,
    translateObjectType(log?.object_type),
  ]
    .map((value) => String(value ?? "").toLowerCase())
    .join(" ");
}

const RULE_RATE_KEYS = new Set([
  "zakat_rate",
  "grant_rate_staff",
  "grant_rate_charity",
  "grant_rate_sadaqa",
  "reconciliation_threshold",
  "reconciliation_diff_threshold",
  "reconciliation_threshold_pct",
]);

/** Formats JSON rule values for display; rates render as percentages when key is known. */
export function formatRuleValue(value: unknown, key?: unknown): string {
  if (value === null || value === undefined || value === "") return "—";
  const k = String(key ?? "");
  if (RULE_RATE_KEYS.has(k) && (typeof value === "number" || (typeof value === "string" && value.trim() !== "" && !Number.isNaN(Number(value))))) {
    const num = Number(value);
    const pct = num <= 1 ? num * 100 : num;
    return `${pct.toFixed(2)}%`;
  }
  if (k === "nisab" && (typeof value === "number" || (typeof value === "string" && value.trim() !== "" && !Number.isNaN(Number(value))))) {
    return formatMoney(value);
  }
  if (typeof value === "string") return value;
  if (typeof value === "boolean") return value ? "نعم" : "لا";
  if (typeof value === "number") return String(value);
  if (Array.isArray(value)) return value.map(formatRuleValue).join("، ");
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    if ("month" in record && "day" in record) {
      const month = Number(record.month);
      const day = Number(record.day);
      if (Number.isInteger(month) && month >= 1 && month <= 12) {
        return `${day} ${MONTH_NAMES[month - 1]}`;
      }
      return `شهر ${String(record.month)} / يوم ${String(record.day)}`;
    }
    return "بيانات متعددة الحقول";
  }
  return "قيمة غير قابلة للعرض";
}
