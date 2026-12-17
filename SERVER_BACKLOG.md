# سجل مهام الخادم (Server Backlog)

بنود مستقلة تُعالَج لاحقاً على فرع خادم منفصل (خارج نطاق فرع تحسين الواجهة `feat/ui-polish`).

---

## 1. `POST /api/participants/` — خطأ `HTTP 500` عند إدخال اسم مشارك أطول من 200 حرف

- **الموقع:** `backend/apps/core/api.py` (`participants_view` — معالج `POST`) و`backend/apps/companies/models.py` (`Person.full_name = CharField(max_length=200)`).
- **الوصف:** عند إرسال قيمة `full_name` يتجاوز طولها 200 حرف إلى `POST /api/participants/`، يمرّر المعالج النص مباشرةً إلى `create_person(...)` ثم `Person.objects.create(...)` دون تحقق مسبق من الطول الأقصى، ما يؤدي إلى استثناء قاعدة بيانات غير مُلتقَط (`django.db.utils.DataError: value too long for type character varying(200)`) وإرجاع استجابة `HTTP 500` بدلاً من خطأ تحقق واضح.
- **السلوك المتوقع:** التحقق من طول `full_name` (≤ 200 حرف) قبل الحفظ، وإرجاع `HTTP 400 Bad Request` برسالة عربية واضحة مثل: `{"detail": "الاسم الكامل للمشارك يجب ألا يتجاوز 200 حرف."}`.
- **ملاحظة:** تمت إضافة `maxLength={200}` في الواجهة فقط كحماية أولية في الـ commit `27e7f78`، ويبقى التحقق على مستوى الخادم ضرورياً لحماية الـ API مباشرةً.
- **تاريخ التسجيل:** 2026-12-17 (أثناء اختبار أدراج `S03`/`S04` على قاعدة اختبار معزولة).
