import React, { useEffect, useState } from "react";
import { apiFetch } from "../../api";
import { SubmitGuard } from "../../hooks/useSubmitGuard";
import { formatRuleValue, translateRuleKey } from "../../i18n/technicalLabels";
import { DateField } from "../../components/DateField";
import { formatDate } from "../../utils/format";
import { DataTable } from "../../components/DataTable";
import { ImpactSummary, SubmitReason } from "../../components/SharedComponents";

const RATE_KEYS = new Set([
  "zakat_rate",
  "grant_rate_staff",
  "grant_rate_charity",
  "grant_rate_sadaqa",
  "reconciliation_diff_threshold",
]);
const MONTH_DAY_KEYS = new Set(["withdraw_deadline", "fiscal_year_start"]);

export interface AdminSettingsScreenProps {
  guard: SubmitGuard;
  token: string | null;
  settingsList: any[];
  setSettingsList: React.Dispatch<React.SetStateAction<any[]>>;
  ruleKey: string;
  setRuleKey: React.Dispatch<React.SetStateAction<string>>;
  ruleVal: string;
  setRuleVal: React.Dispatch<React.SetStateAction<string>>;
  ruleDate: string;
  setRuleDate: React.Dispatch<React.SetStateAction<string>>;
  clearMessages: () => void;
  setSuccessMsg: React.Dispatch<React.SetStateAction<string>>;
  setErrorMsg: React.Dispatch<React.SetStateAction<string>>;
}

export const AdminSettingsScreen: React.FC<AdminSettingsScreenProps> = ({
  guard,
  token,
  settingsList,
  setSettingsList,
  ruleKey,
  setRuleKey,
  ruleVal,
  setRuleVal,
  ruleDate,
  setRuleDate,
  clearMessages,
  setSuccessMsg,
  setErrorMsg,
}) => {
  const [pctInput, setPctInput] = useState("");
  const [mdMonth, setMdMonth] = useState("1");
  const [mdDay, setMdDay] = useState("1");

  const activeRule = settingsList.find((s) => s.key === ruleKey);
  const isRate = RATE_KEYS.has(ruleKey);
  const isMonthDay = MONTH_DAY_KEYS.has(ruleKey);
  const isGraceDays = ruleKey === "withdraw_grace_days";

  useEffect(() => {
    setPctInput("");
    if (isMonthDay && activeRule?.value && typeof activeRule.value === "object") {
      setMdMonth(String(activeRule.value.month ?? 1));
      setMdDay(String(activeRule.value.day ?? 1));
    } else if (isMonthDay) {
      setMdMonth("1");
      setMdDay("1");
    }
  }, [ruleKey]);

  const resolvedPayloadValue = (): unknown => {
    if (isMonthDay) {
      return { month: Number(mdMonth || 1), day: Number(mdDay || 1) };
    }
    if (isGraceDays) {
      const n = Number(ruleVal);
      return Number.isFinite(n) && ruleVal.trim() !== "" ? Math.trunc(n) : ruleVal;
    }
    return ruleVal;
  };

  const hasValidValue = isMonthDay
    ? Number(mdMonth) >= 1 && Number(mdMonth) <= 12 && Number(mdDay) >= 1 && Number(mdDay) <= 31
    : isRate
      ? pctInput.trim() !== "" && !Number.isNaN(Number(pctInput)) && Number(pctInput) >= 0
      : isGraceDays
        ? ruleVal.trim() !== "" && Number.isInteger(Number(ruleVal)) && Number(ruleVal) >= 0
        : ruleVal.trim() !== "";

  const reasons = [
    ...(hasValidValue ? [] : ["أدخل قيمة صالحة للإعداد."]),
    ...(ruleDate ? [] : ["أدخل تاريخ السريان."]),
  ];

  return (
    <div>
      <div className="page-header">
        <div>
          <h2>الإعدادات وإصدارات القواعد</h2>
          <p className="page-subtitle">
            إدارة محددات ومعاملات الحسابات المعتمدة وصلاحيات النظام (سجل إلحاقي بتواريخ سريان 🔒)
          </p>
        </div>
      </div>

      <div className="panel">
        <h3>إصدار قاعدة جديدة (إلحاقي 🔒)</h3>
        {activeRule && (
          <div className="alert-info" style={{ marginBottom: "0.75rem" }}>
            <strong>القيمة السارية حالياً لـ «{translateRuleKey(ruleKey)}»: </strong>
            <span>{formatRuleValue(activeRule.value, ruleKey)}</span>
            <span className="muted" style={{ marginInlineStart: "0.5rem" }}>
              (الإصدار {activeRule.version} · منذ {formatDate(activeRule.effective_from)})
            </span>
          </div>
        )}
        <ImpactSummary
          summaryText={`سيُسجَّل إصدار جديد لـ «${translateRuleKey(ruleKey)}» بقيمة ${
            isMonthDay
              ? `${mdDay}/${mdMonth}`
              : isRate
                ? `${pctInput || "0"}% (تُرسل للخادم: ${ruleVal || "—"})`
                : ruleVal || "—"
          } يسري اعتباراً من ${ruleDate || "—"}.`}
        />
        <div className="form-row">
          <div className="form-field">
            <label htmlFor="rule-key">الإعداد</label>
            <select
              id="rule-key"
              value={ruleKey}
              onChange={(e) => {
                setRuleKey(e.target.value);
                setRuleVal("");
              }}
            >
              <option value="nisab">نصاب الزكاة للسنة</option>
              <option value="zakat_rate">نسبة الزكاة الشرعية</option>
              <option value="grant_rate_staff">نسبة منح الموظفين</option>
              <option value="grant_rate_charity">نسبة المشاريع الخيرية</option>
              <option value="grant_rate_sadaqa">نسبة صدقة جارية</option>
              <option value="withdraw_deadline">آخر موعد لسحب الأرباح (شهر-يوم)</option>
              <option value="withdraw_grace_days">مهلة السحب بعد الاعتماد المتأخر (أيام)</option>
              <option value="reconciliation_diff_threshold">
                حد تنبيه مطابقة النتيجة مع السنة السابقة
              </option>
              <option value="fiscal_year_start">بداية السنة التجارية (شهر-يوم)</option>
            </select>
          </div>

          {isMonthDay ? (
            <>
              <div className="form-field">
                <label htmlFor="rule-month">الشهر (1–12)</label>
                <input
                  id="rule-month"
                  type="number"
                  min="1"
                  max="12"
                  value={mdMonth}
                  onChange={(e) => setMdMonth(e.target.value)}
                />
              </div>
              <div className="form-field">
                <label htmlFor="rule-day">اليوم (1–31)</label>
                <input
                  id="rule-day"
                  type="number"
                  min="1"
                  max="31"
                  value={mdDay}
                  onChange={(e) => setMdDay(e.target.value)}
                />
              </div>
            </>
          ) : isRate ? (
            <div className="form-field">
              <label htmlFor="rule-val">النسبة الجديدة (%)</label>
              <input
                id="rule-val"
                type="number"
                step="0.01"
                min="0"
                placeholder="مثال: 2.6"
                value={pctInput}
                onChange={(e) => {
                  const raw = e.target.value;
                  setPctInput(raw);
                  if (raw.trim() === "" || Number.isNaN(Number(raw))) {
                    setRuleVal("");
                  } else {
                    setRuleVal(Number((Number(raw) / 100).toFixed(8)).toString());
                  }
                }}
              />
            </div>
          ) : (
            <div className="form-field">
              <label htmlFor="rule-val">القيمة الجديدة</label>
              <input
                id="rule-val"
                type={ruleKey === "nisab" || isGraceDays ? "number" : "text"}
                step={isGraceDays ? "1" : "0.01"}
                min="0"
                value={ruleVal}
                onChange={(e) => setRuleVal(e.target.value)}
              />
            </div>
          )}

          <DateField
            id="rule-date"
            label="تاريخ السريان"
            value={ruleDate}
            onChange={setRuleDate}
          />
          <button
            type="button"
            className="btn"
            disabled={!ruleDate || !hasValidValue || guard.isBusy("settings-create")}
            aria-describedby="settings-save-reason"
            onClick={() =>
              guard.run("settings-create", async () => {
                clearMessages();
                try {
                  await apiFetch(
                    "/api/settings/",
                    {
                      method: "POST",
                      body: JSON.stringify({
                        key: ruleKey,
                        value: resolvedPayloadValue(),
                        effective_from: ruleDate,
                      }),
                    },
                    token
                  );
                  setSuccessMsg("تم حفظ الإصدار الجديد للإعداد بنجاح.");
                  setSettingsList(await apiFetch("/api/settings/", {}, token));
                } catch (err: any) {
                  setErrorMsg(err.message);
                }
              })
            }
          >
            إصدار جديد
          </button>
        </div>
        <SubmitReason id="settings-save-reason" reasons={reasons} />
      </div>

      <div className="panel mobile-cards-panel">
        <h3>سجل إصدارات الإعدادات</h3>
        <DataTable
          caption="إصدارات قواعد الإعدادات"
          head={
            <>
              <th>المفتاح</th>
              <th>القيمة</th>
              <th>الإصدار</th>
              <th>تاريخ السريان</th>
            </>
          }
          colSpan={4}
        >
          {settingsList.map((s) => (
            <tr key={s.id}>
              <td data-label="المفتاح">
                <strong>{translateRuleKey(s.key)}</strong>
              </td>
              <td data-label="القيمة">{formatRuleValue(s.value, s.key)}</td>
              <td data-label="الإصدار">{s.version}</td>
              <td data-label="تاريخ السريان">{formatDate(s.effective_from)}</td>
            </tr>
          ))}
        </DataTable>
      </div>
    </div>
  );
};
