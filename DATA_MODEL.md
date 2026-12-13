# نموذج البيانات — GROUP KDS

مشتق من `spec.md`. عند التعارض فـ`spec.md` هو المرجع. التقنية: Django + DRF + PostgreSQL.
الأسماء بالإنجليزية في الكود وقاعدة البيانات، والمصطلح العربي بجانبها عند الحاجة.

***

## 1. قواعد عامة تسري على كل الجداول

| القاعدة | التفصيل |
|---|---|
| المبالغ | `Decimal(18,2)` بالدينار الجزائري. لا `float` أبداً. |
| النسب | `Decimal(12,8)` (دقة 8 منازل). تُخزَّن ككسر (0.35) لا كنسبة مئوية. |
| التواريخ | `DateField`. السنة التجارية تحددها الإعدادات (الافتراضي 1 جانفي). |
| المفاتيح | `BigAutoField` لكل جدول. لا مفاتيح طبيعية. |
| الحذف | لا حذف فعلي لأي سجل مالي. الشركات والأشخاص: `is_active` + `archived_at`. |
| الحقول المشتركة | `created_at`, `created_by`, `updated_at`, `updated_by` على كل جدول قابل للتعديل. |
| السجلات الإلحاقية (append-only) | الجداول المعلَّمة 🔒 أدناه: لا `UPDATE` ولا `DELETE`. التصحيح بسجل عكسي أو نسخة جديدة. تُفرض في الطبقة الخدمية وبمشغّلات (triggers) في PostgreSQL. |
| تاريخ السريان | القيم المتغيرة بالزمن تُخزَّن كصفوف `effective_from` / `effective_to`، ولا تُحدَّث في مكانها. |
| تاريخ الإدخال الفعلي | كل سجل له `effective_on` (السريان) و`entered_at` (الإدخال الفعلي). قد يختلفان (مثل إعادة الضخ). |
| عدم التكرار | العمليات التي قد تُعاد (التوزيع، الاستحقاق) لها `idempotency_key` فريد. |
| اللقطات (snapshots) | ما اعتُمد يحتفظ بلقطة من مدخلاته (النسب، إصدار القاعدة)، ولا يُعاد حسابه بمدخلات جديدة. |

***

## 2. الإعدادات والقواعد

### `rule_set` — إصدارات الإعدادات
| الحقل | النوع | ملاحظة |
|---|---|---|
| `key` | char | مثل `zakat_rate`, `nisab`, `grant_rate_staff` |
| `value` | jsonb | رقم أو نص أو بنية |
| `version` | int | يزيد مع كل تغيير |
| `effective_from` | date | |
| `created_by` | fk user | |

🔒 إلحاقي. القيمة السارية = أحدث `effective_from ≤` التاريخ المطلوب. كل حساب يحفظ `rule_set_version` الذي استعمله.

الإعدادات المتوقعة: بداية السنة التجارية، نسبة الزكاة (0.026)، نسب المنح الثلاث، أسماء تصنيفات الأصول، وحد تنبيه مطابقة النتيجة (الافتراضي 0.5)، وآخر موعد للسحب `withdraw_deadline` (الافتراضي 1 أوت)، ومهلة السحب `withdraw_grace_days` (الافتراضي 30 يوماً). **النصاب يتغير كل سنة**: يُدخل بصف `rule_set` له `effective_from` = بداية السنة التجارية، ولا قيمة افتراضية، وغيابه يجعل حساب الزكاة `draft_incomplete`. **لا توجد مدة اهتلاك عامة**: المدة تُدخل مع كل أصل.

### `fiscal_year`
`id`, `label` (مثل 2026), `start_date`, `end_date`, `days_count` (365 أو 366).

***

## 3. الشركات والأشخاص

### `company`
`id`, `name`, `founded_on`, `sector`, `type` (`parent` | `subsidiary`), `is_active`, `archived_at`.
- قيد: شركة أم واحدة فقط (فهرس فريد جزئي على `type='parent'`).
- لا حذف لشركة لها مشاركات.

### `company_split` 🔒 — حصة الجهد وحصة المال
`id`, `subsidiary_id`, `effort_share`, `money_share`, `effective_from`, `decision_ref`.
- قيد: `effort_share + money_share = 1`، والشركة من النوع `subsidiary`.

### `person`
`id`, `full_name`, `phone`, `notes`, `is_active`. الشخص منفصل عن المشاركة.

### `participation` — المشاركة في الشركة الأم
| الحقل | ملاحظة |
|---|---|
| `person_id` | |
| `kind` | `money_only` (مستثمر) \| `effort_only` \| `effort_and_money` |
| `started_on`, `ended_on` | |

- قيد: المشاركة `money_only` لا يكون لها `effort_assignment`.
- الشخص ذو الصفتين له **مشاركة واحدة** من نوع `effort_and_money` وزكاة واحدة مجمّعة (قرار محسوم).

### `effort_assignment` 🔒 — نسبة الشريك من الجهد
`id`, `participation_id`, `subsidiary_id`, `effort_ratio`, `effective_from`, `effective_to`, `decision_ref`.
- قيد (على مستوى الخدمة وأمر فحص): مجموع `effort_ratio` للفرعية الواحدة = 1 في كل يوم له شريك جهد.
- التغيير = إغلاق الصف الحالي بـ`effective_to` وفتح صف جديد بمجموع 100% مُعاد موازنته.
- **لا فرعية بدون شريك جهد:** تُرفض أي عملية تترك يوماً واحداً بمجموع نسب أقل من 100% (قرار محسوم).

***

## 4. رأس المال والتخصيص

كل عملية رأسمالية تُسجَّل برأس واحد وأسطر تابعة في **معاملة واحدة** حتى لا يُكسر التوازن.

### `capital_operation` — رأس العملية
`id`, `kind`, `effective_on`, `entered_at`, `decision_ref`, `performed_by` (admin), `note`.

أنواع `kind`:
`initial`, `addition`, `withdrawal`, `reduction`, `loss_reduction`, `profit_reinvest`, `allocation`, `reallocation`, `opening_balance`.

### `capital_movement` 🔒 — حركة في رأس مال الأم
`id`, `operation_id`, `participation_id`, `amount` (موجب إضافة، سالب سحب أو تخفيض), `effective_on`, `source_entitlement_id` (لإعادة الضخ، اختياري).

### `allocation_movement` 🔒 — حركة تخصيص لفرعية
`id`, `operation_id`, `subsidiary_id`, `amount` (موجب أو سالب), `effective_on`.

**قاعدة التوازن (أهم قيد في النظام):** في كل وقت،
`مجموع allocation_movement = مجموع capital_movement`
وفي كل عملية: صافي أسطرها في الأم = صافي أسطرها في الفرعيات. تُفحص داخل المعاملة وتُفحص دورياً بأمر إدارة (`check_capital_balance`). أي عملية تكسرها تُرفض بالكامل.

- `reallocation`: لا حركة في الأم، وسطرا تخصيص بمجموع صفر (سالب في المصدر وموجب في المستقبِل).
- `loss_reduction`: تُنشأ تلقائياً عند اعتماد نتيجة سالبة، `effective_on` = أول يوم في السنة التالية.
- `profit_reinvest`: `effective_on` = أول يوم في السنة التالية، وتُخصَّص أولاً للفرعية المولِّدة للربح.

**الأرصدة المشتقة (لا تُخزَّن):** رصيد المشارك في تاريخ، رأس المال المجمّع، رصيد تخصيص فرعية، رأس المال الموزون بالأيام. تُحسب من الحركات.

***

## 5. الميزانيات والنتائج

### `budget_item` — تعريف البنود (ثابت، يُحمَّل بـ fixture)
`code`, `section` (`asset` \| `liability`), `group_code`, `name_ar`, `is_derived`, `derived_source`, `sort_order`.

البنود المشتقة ومصدرها:
| البند | المصدر |
|---|---|
| الاستثمارات الأربعة | سجل الأصول (القيمة الصافية بعد الاهتلاك) |
| مستحقات الوحدات الأخرى، ديون الوحدات الأخرى | سجل السلف |
| رؤوس أموال الشركاء | رصيد تخصيص الفرعية |
| ديون مختلفة (مكوّن مشتق) | الاستحقاقات غير المدفوعة من توزيعات السنوات السابقة |
| المنح | نسب الإعدادات على النتيجة قبل المنح |
| النتيجة قبل خصم المنح | الأصول − (رؤوس الأموال + الديون) |

### `budget` — ميزانية فرعية لسنة
| الحقل | ملاحظة |
|---|---|
| `subsidiary_id`, `fiscal_year_id` | |
| `version` | 1 للأصلية، وأكبر للتصحيحية |
| `kind` | `original` \| `correction` |
| `status` | `draft` → `submitted` → `approved` → `superseded` |
| `supersedes_id` | النسخة التي تصححها |
| `correction_reason` | إلزامي للتصحيحية |
| `submitted_by`, `submitted_at`, `approved_by`, `approved_at` | |

- قيد: ميزانية أصلية معتمدة واحدة لكل (فرعية، سنة).
- قيد: `approved_by` هو admin الواحد. وقاعدة «من أنشأ أو عدّل لا يعتمد» تسري على شريك الجهد فقط (تُفحص من `budget_line_edit`)، ولا تسري على admin.
- عند `submitted` يُحسب `prev_result` و`diff_ratio` و`needs_review` (تنبيه للمراجعة لا يمنع الاعتماد).
- بعد `approved`: لا تعديل. التغيير بنسخة تصحيحية جديدة.
- لا ميزانية للشركة الأم.

### `budget_line`
`id`, `budget_id`, `item_code`, `amount`, `source` (`manual` \| `derived`), `last_edited_by`.
عند الاعتماد تُجمَّد قيم البنود المشتقة (لقطة) ولا تتغير بتغيّر مصادرها لاحقاً.

### `budget_line_edit` 🔒 — من عدّل ماذا
`id`, `budget_line_id`, `old_amount`, `new_amount`, `edited_by`, `edited_at`. تغذّي قاعدة «من أنشأ أو عدّل لا يعتمد».

### `company_result` — نتيجة الشركة المعتمدة
`id`, `budget_id` (1:1), `result_before_grants`, `grants_total`, `net_result`, `result_type` (`profit` \| `loss` \| `zero`), `status`, `rule_set_version`.

### `grant_share` (PrimeShare) 🔒
`id`, `result_id`, `category` (`staff` \| `charity` \| `sadaqa`), `rate`, `amount`. لا تُنشأ عند الخسارة أو الصفر.

***

## 6. الأصول والاهتلاك

### `asset`
| الحقل | ملاحظة |
|---|---|
| `subsidiary_id` | الشركة المالكة |
| `category` | تصنيف يقابل بند استثمار في الميزانية |
| `name` | |
| `original_value` | |
| `acquired_on` | تاريخ الشراء الأصلي (للأصول القديمة أيضاً) |
| `valuation_method` | `depreciation` (اهتلاك خطي، الافتراضي) أو `market_value` (تقييم سوقي سنوي للآلات) |
| `useful_life_years` | **تُدخل مع الأصل ولا تُقرأ من الإعدادات** (مطلوبة في `depreciation` وقابلة للتعديل، وفارغة في `market_value`) |
| `entered_by`, `approved_by` | يدخلها شريك الجهد ويعتمدها admin |

لا حقل لبيع الأصل أو إخراجه: يُسجَّل خارج النظام.

### `asset_valuation` — التقييم السوقي السنوي للأصل
`id`, `asset_id`, `fiscal_year_id`, `market_value` ($\ge 0$), `note`. فريد لكل `(asset_id, fiscal_year_id)`. قابل للتعديل طالما ميزانية تلك السنة غير معتمدة.

### `depreciation_entry` 🔒 — لقطة اهتلاك سنة
`id`, `asset_id`, `fiscal_year_id`, `amount`, `accumulated_after`, `net_after`, `days_counted`, `budget_id`.
تُنشأ عند اعتماد الميزانية. للأصل ذي التقييم السوقي: `amount = 0.00` و`accumulated_after = 0.00` و`net_after = market_value`. الحساب في `CALCULATIONS.md` §5.

***

## 7. التوزيع والاستحقاق والدفع

### `distribution`
`id`, `company_result_id`, `status` (`draft` → `reviewed` → `approved`), `rule_set_version`, `idempotency_key` (فريد), `approved_by`, `approved_at`, `calc_details` (jsonb: المقاطع اليومية والنسب المستعملة وأيام نشاط الفرعية).

أيام نشاط الفرعية = من تاريخ أول تخصيص لرأس مالها (أو بداية السنة إن كان قبلها) إلى نهاية السنة. ونسب المستثمرين تبقى نسب الأم للسنة كاملة.

### `distribution_line` 🔒
`id`, `distribution_id`, `participation_id`, `component` (`effort` \| `money` \| `loss`), `share_amount` (نصيب), `basis` (jsonb: الأيام والنسب وسبب النصيب).
- قيد: مجموع `share_amount` للتوزيع = `net_result` بالضبط. وللخسارة: `component='loss'` فقط وبلا سطور جهد.

### `entitlement` 🔒 — الاستحقاق
`id`, `distribution_line_id`, `participation_id`, `fiscal_year_id` (سنة النتيجة)، `kind` (`normal` \| `correction_diff` \| `zakat_advance_settlement`), `amount` (قد يكون سالباً للتصحيح), `correction_of_id`, `zakat_advance_allocation_id` (لاستحقاق التسوية). `distribution_line_id` يقبل null في استحقاق التسوية، ويُفرض فريد على `zakat_advance_allocation_id`.
- فريد: (`distribution_line_id`, `kind`) لمنع تكرار الاستحقاق.
- الاستحقاق ≠ الدفع.

### `entitlement_choice`
`id`, `entitlement_id`, `withdraw_amount`, `reinvest_amount`, `decided_by` (admin), `decided_at`.
- قيد: `payments + reinvest_amount ≤ amount` دائماً.
- آخر موعد للسحب: 1 أوت من السنة التالية لسنة الربح (من `rule_set` بالمفتاح `withdraw_deadline`)، وإن اعتُمد التوزيع أو أُنشئ الاستحقاق بعد هذا التاريخ فالموعد `withdraw_grace_days` (الافتراضي 30) يوماً من الاعتماد أو الإنشاء. عند حلوله يُنشئ النظام تلقائياً حركة `profit_reinvest` بما لم يُسحب (`reinvest_amount` = المتبقي)، بتاريخ سريان 1 جانفي من تلك السنة، ويُسجَّل `decided_by = system` وتاريخ الإدخال الفعلي في سجل التدقيق. وقبل الموعد يبقى الباقي ديناً في «ديون مختلفة».

### `payment` 🔒
`id`, `entitlement_id`, `amount`, `paid_on`, `method`, `note`, `created_by`. التصحيح بسجل عكسي بمبلغ سالب مع `reverses_id`.

***

## 8. السلف بين الفرعيات

### `intercompany_loan`
`id`, `lender_id`, `borrower_id`, `loan_date`, `amount`, `reason`, `status`, `due_date` (اختياري، للتذكير فقط), `entered_by`, `approved_by`.
- قيود: الطرفان `subsidiary` فقط، والطرفان مختلفان، وبلا فوائد (لا حقل فائدة).
- السلفة لا تُنشأ تلقائياً من أي عملية أخرى.

### `loan_repayment` 🔒
`id`, `loan_id`, `amount`, `repaid_on`. الرصيد المتبقي مشتق. مجموع التسديد ≤ مبلغ السلفة.

**الفصل:** السلف وإعادة التخصيص جداول وشاشات وتقارير منفصلة. لا مفتاح مشترك بينها.

***

## 9. الزكاة

### `zakat_calculation`
| الحقل | ملاحظة |
|---|---|
| `person_id`, `fiscal_year_id` | زكاة واحدة لكل شخص وسنة (للشخص ذي الصفتين مجمّعة) |
| `version`, `kind` | أصلية \| تصحيحية، `supersedes_id` |
| `status` | `draft_incomplete` \| `draft` \| `approved` |
| `own_funds` | أمواله الخاصة |
| `non_zakat_share` | نصيبه من الأموال غير الزكوية |
| `base` | الوعاء (صفر إن سالب) |
| `nisab`, `rate` | القيمتان المستعملتان |
| `due` | الزكاة المستحقة |
| `advances_share`, `carried_in`, `remaining`, `carried_out` | |
| `rule_set_version`, `computed_at`, `approved_by`, `approved_at` | |

### `zakat_component` 🔒
`id`, `calculation_id`, `kind` (`capital_end_of_year`, `result_share`, `group_investments`, `group_rent_advances`, `non_zakat_share`), `amount`, `source_ref` (jsonb: لقطة ميزانية، توزيع، حركة).

### `zakat_advance` — تسبيق زكاة مدفوع
`id`, `fiscal_year_id`, `payer_subsidiary_id`, `amount`, `paid_on`. يظهر في ميزانية الفرعية الدافعة ضمن بند «تسبيقات الزكاة».

### `zakat_advance_allocation` 🔒
`id`, `advance_id`, `calculation_id`, `amount`. تُوزَّع على من بلغ وعاؤه النصاب فقط، بنسبة وعاء كل منهم.

### `zakat_carryover` 🔒
`id`, `person_id`, `from_year_id`, `to_year_id`, `amount`, `source_calculation_id`.

### إخراج الزكاة
لا يوجد جدول لدفعات الزكاة: يخرجها المستثمر بنفسه من استحقاقاته خارج النظام، ولا يخصم النظام شيئاً. و`zakat_calculation.remaining` للعرض فقط.

***

## 10. المستخدمون والتدقيق والترحيل

### `app_user`
حساب Django + `role` (`admin` \| `effort_partner`) + `person_id`. شريك الجهد يصل لميزانية فرعياته وأصولها وسلفها عبر `effort_assignment`.
قاعدة: مستخدم `admin` **واحد** فقط.

### `audit_log` 🔒
`id`, `at`, `actor_id`, `action`, `object_type`, `object_id`, `old_value` (jsonb), `new_value` (jsonb), `reason`, `decision_ref`, `effective_on`, `entered_at`.
تُكتب في المعاملة نفسها للعملية، ولا تُحذف.

### `import_batch`
`id`, `kind`, `file_name`, `imported_by`, `imported_at`, `status`, `row_count`. تربط أرصدة 1/1/2026 ونتائج 2025 بالدفعة التي أدخلتها. نتائج 2025 تُدخل أرقاماً نهائية بلا إعادة حساب.

***

## 11. فحوصات الاتساق (أوامر إدارة)

| الأمر | ما يفحصه |
|---|---|
| `check_capital_balance` | مجموع التخصيصات = رأس المال المجمّع |
| `check_effort_ratios` | مجموع نسب الجهد = 100% في كل يوم له شريك جهد |
| `check_budget_equation` | الأصول = رؤوس الأموال + الديون + النتيجة قبل المنح |
| `check_distribution_sum` | مجموع الأنصبة = النتيجة الموزَّعة |
| `check_entitlement_limits` | المدفوع + المُعاد ضخه ≤ المستحق |
| `check_approver_separation` | لا يعتمد شريك جهد أي سجل |

***

## 12. القرارات والبنود المفتوحة

### محسومة (25 نوفمبر 2026)

| البند | القرار |
|---|---|
| عدد admin | واحد. يعتمد الميزانيات والتوزيعات والزكاة والتصحيحات، وينفّذ مباشرة الحركات الرأسمالية والدفعات |
| الزكاة | النظام والشركة يحسبان فقط، والمستثمر يخرجها بنفسه من استحقاقاته، بلا خصم تلقائي ولا سجل دفعات |
| موعد السحب | 1 أوت من السنة التالية لسنة الربح (من الإعدادات)، وما لم يُسحب يُعاد ضخه تلقائياً بسريان 1 جانفي |
| تنبيه المطابقة | شاشة تقارن النتيجة بالسنة السابقة وتنبّه عند فرق > 50% (من الإعدادات) |
| فرعية بلا شريك جهد | لا تحدث: يرفض النظام أي عملية تتركها بلا شريك جهد |
| فرعية تبدأ في منتصف السنة | التوزيع على أيام نشاطها من أول تخصيص، ونسب المستثمرين نسب الأم للسنة كاملة |
| رأس مال 1/1/2026 | صافٍ نهائي، بلا حركات لسنة 2025 |
| الشخص ذو الصفتين | مشاركة واحدة `effort_and_money` وزكاة واحدة |
| كسر التعادل في التقريب | أصغر `participation_id` |
| النصاب | يتغير كل سنة، يُدخله admin لكل سنة بلا قيمة افتراضية |

### محسومة لاحقاً (25 نوفمبر 2026)

| البند | القرار |
|---|---|
| تسوية بند «تسبيقات الزكاة» | عند اعتماد الزكاة يُخصم نصيب كل شريك من التسبيق باستحقاق سالب `zakat_advance_settlement` في الفرعية الدافعة، وإن لم يكن له استحقاق يُحوَّل إلى «تسبيقات للشركاء» |
| موعد السحب إذا اعتُمد التوزيع بعد 1 أوت | 30 يوماً من الاعتماد أو إنشاء الاستحقاق (من الإعدادات) |

### مفتوحة

لا بنود مفتوحة حالياً في نموذج البيانات.
