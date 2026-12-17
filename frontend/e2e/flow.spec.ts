/**
 * Playwright E2E full flow test (PHASES.md Phase 13):
 * تسجيل الدخول ← ميزانية ← إدخال البنود ← تقديم ← شاشة المطابقة واعتماد ← توزيع ← استحقاق
 * Verifies RTL direction and that no visible English text appears in the UI.
 */
import { test, expect } from "@playwright/test";

test("Full financial flow: budget -> approval -> distribution -> entitlement (RTL, Arabic only)", async ({
  page,
}) => {
  let budgetStatus = "draft";
  let cashAmount = "0.00";
  let resultBeforeGrants = "0.00";
  let netResult = "0.00";
  let distributionApproved = false;
  let distributionApproveCalls = 0;

  await page.route("**/api/**", async (route) => {
    const url = new URL(route.request().url()).pathname;
    const method = route.request().method();

    if (url.endsWith("/api/auth/login/") && method === "POST") {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          access: "e2e-jwt-token",
          refresh: "e2e-refresh",
          user: {
            id: 1,
            username: "مدير_المجموعة",
            role: "admin",
            is_admin: true,
            subsidiary_ids: [1],
          },
        }),
      });
    }

    if (url.endsWith("/api/dashboard/")) {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          cards: {
            companies_count: 2,
            subsidiaries_count: 1,
            investors_count: 1,
            participants_count: 2,
            pool_balance: "600000.00",
            allocated_balance: "600000.00",
            total_entitled: distributionApproved ? "150000.00" : "0.00",
            total_paid: "0.00",
            pending_entitlements: distributionApproved ? "150000.00" : "0.00",
          },
          company_results: [],
          recent_capital_operations: [],
          active_loans: [],
          consistency_checks: [
            {
              command: "check_capital_balance",
              title_ar: "توازن رأس المال والتخصيصات",
              passed: true,
              message: "متوازن",
            },
          ],
          alerts: [],
        }),
      });
    }

    if (url.endsWith("/api/companies/")) {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify([
          {
            id: 1,
            name: "فرعية التوزيع",
            type: "subsidiary",
            sector: "التجارة",
            founded_on: "2026-01-01",
            is_active: true,
          },
        ]),
      });
    }

    if (url.endsWith("/api/participants/")) {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify([
          {
            id: 1,
            person_id: 1,
            full_name: "أمين شريك الجهد والمال",
            kind: "effort_and_money",
            started_on: "2026-01-01",
          },
        ]),
      });
    }

    if (url.endsWith("/api/fiscal-years/")) {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify([
          {
            id: 1,
            label: "2026",
            start_date: "2026-01-01",
            end_date: "2026-12-31",
            days_count: 365,
          },
        ]),
      });
    }

    if (url.endsWith("/api/budgets/") && method === "GET") {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify([
          {
            id: 101,
            subsidiary_id: 1,
            subsidiary_name: "فرعية التوزيع",
            fiscal_year: "2026",
            version: 1,
            kind: "original",
            status: budgetStatus,
            needs_review: false,
          },
        ]),
      });
    }

    if (url.endsWith("/api/budgets/") && method === "POST") {
      return route.fulfill({
        status: 201,
        contentType: "application/json",
        body: JSON.stringify({ id: 101, status: "draft", version: 1 }),
      });
    }

    if (url.endsWith("/api/budgets/101/") && method === "PATCH") {
      const payload = route.request().postDataJSON();
      const bankLine = Array.isArray(payload.lines)
        ? payload.lines.find(
            (l: { item_code: string; amount: string }) => l.item_code === "bank_current"
          )
        : null;
      cashAmount = String(bankLine?.amount ?? payload.amount ?? "0.00");
      const diff = Number(cashAmount) - 600000;
      resultBeforeGrants = diff.toFixed(2);
      netResult = diff.toFixed(2);
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          lines: payload.lines ?? [{ item_code: payload.item_code, amount: cashAmount }],
        }),
      });
    }

    if (url.endsWith("/api/budgets/101/") && method === "GET") {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          id: 101,
          subsidiary_id: 1,
          subsidiary_name: "فرعية التوزيع",
          fiscal_year: "2026",
          version: 1,
          kind: "original",
          status: budgetStatus,
          prev_result: "120000.00",
          diff_ratio: "0.25000000",
          needs_review: false,
          totals: {
            total_assets: cashAmount,
            total_capital: "600000.00",
            total_debts: "0.00",
            result_before_grants: resultBeforeGrants,
            grants_total: "0.00",
            net_result: netResult,
          },
          lines: [
            {
              code: "inv_shop_fitout",
              name_ar: "تهيئة المحلات",
              section: "asset",
              group_code: "investments",
              is_derived: true,
              amount: "0.00",
            },
            {
              code: "bank_current",
              name_ar: "الحساب الجاري البنكي",
              section: "asset",
              group_code: "liquidity",
              is_derived: false,
              amount: cashAmount,
            },
            {
              code: "partners_capital",
              name_ar: "رؤوس أموال الشركاء",
              section: "liability",
              group_code: "capital",
              is_derived: true,
              amount: "600000.00",
            },
            {
              code: "result_before_grants",
              name_ar: "النتيجة قبل خصم المنح",
              section: "liability",
              group_code: "result_before_grants",
              is_derived: true,
              amount: resultBeforeGrants,
            },
            {
              code: "net_result",
              name_ar: "النتيجة الصافية للدورة",
              section: "liability",
              group_code: "net_result",
              is_derived: true,
              amount: netResult,
            },
          ],
        }),
      });
    }

    if (url.endsWith("/api/budgets/101/submit/") && method === "POST") {
      budgetStatus = "submitted";
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ id: 101, status: "submitted" }),
      });
    }

    if (url.endsWith("/api/budgets/101/approve/") && method === "POST") {
      budgetStatus = "approved";
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ id: 101, status: "approved" }),
      });
    }

    if (url.endsWith("/api/distributions/preview/") && method === "POST") {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          budget_id: 101,
          subsidiary_name: "فرعية التوزيع",
          fiscal_year: "2026",
          result_before_grants: "150000.00",
          grants_total: "0.00",
          net_result: "150000.00",
          lines: [
            {
              id: 1,
              participation_id: 1,
              participant_name: "أمين شريك الجهد والمال",
              component: "effort",
              share_amount: "97500.00",
            },
            {
              id: 2,
              participation_id: 1,
              participant_name: "أمين شريك الجهد والمال",
              component: "money",
              share_amount: "52500.00",
            },
          ],
        }),
      });
    }

    if (url.endsWith("/api/distributions/approve/") && method === "POST") {
      distributionApproveCalls += 1;
      distributionApproved = true;
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          distribution_id: 501,
          status: "approved",
          entitlement_ids: [901],
        }),
      });
    }

    if (url.endsWith("/api/distributions/")) {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(
          distributionApproved
            ? [
                {
                  id: 501,
                  budget_id: 101,
                  subsidiary_name: "فرعية التوزيع",
                  fiscal_year: "2026",
                  result_before_grants: "150000.00",
                  grants_total: "0.00",
                  net_result: "150000.00",
                  status: "approved",
                  lines: [
                    {
                      id: 1,
                      participation_id: 1,
                      participant_name: "أمين شريك الجهد والمال",
                      component: "effort",
                      share_amount: "97500.00",
                    },
                    {
                      id: 2,
                      participation_id: 1,
                      participant_name: "أمين شريك الجهد والمال",
                      component: "money",
                      share_amount: "52500.00",
                    },
                  ],
                },
              ]
            : []
        ),
      });
    }

    if (url.endsWith("/api/entitlements/")) {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(
          distributionApproved
            ? [
                {
                  id: 901,
                  participation_id: 1,
                  participant_name: "أمين شريك الجهد والمال",
                  fiscal_year: "2026",
                  kind: "normal",
                  kind_display: "استحقاق عادي",
                  amount: "150000.00",
                  paid: "0.00",
                  reinvested: "0.00",
                  remaining: "150000.00",
                  deadline: "2027-08-01",
                },
              ]
            : []
        ),
      });
    }

    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify([]),
    });
  });

  // 1. Navigate to login screen and verify RTL and Arabic-only text
  await page.clock.setFixedTime(new Date("2026-11-26T12:00:00Z"));
  await page.goto("/");
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await page.getByLabel("اسم المستخدم").fill("مدير_المجموعة");
  await page.getByLabel("كلمة المرور", { exact: true }).fill("123456");
  await page.getByRole("button", { name: "دخول إلى النظام" }).click();

  await expect(page.getByRole("heading", { name: "الرئيسية والمهام" })).toBeVisible();

  // Verify no English words appear in visible body text (exempting known brand name KDS)
  const visibleBodyText = await page.locator("body").innerText();
  expect(visibleBodyText.replace(/\b(?:GROUP\s+KDS|KDS)\b/g, "")).not.toMatch(/[A-Za-z]{3,}/);

  // 2. Navigate to Budgets (S06) -> Create/open budget (S07)
  await page.getByRole("button", { name: "الدورة السنوية" }).click();
  await page.getByRole("button", { name: "ميزانية جديدة" }).click();

  // Derived item 'تهيئة المحلات' is locked (disabled), manual item 'الحساب الجاري البنكي' is editable
  await expect(page.getByLabel("تهيئة المحلات")).toBeDisabled();
  const bankInput = page.getByLabel("الحساب الجاري البنكي");
  await expect(bankInput).toBeEnabled();
  await bankInput.fill("750000.00");
  await page.getByRole("button", { name: "حفظ المسودة" }).click();

  // Totals update after saving draft: Assets 750,000.00 - Capital 600,000.00 = Net Result 150,000.00
  await expect(page.getByTestId("budget-net-result")).toContainText("150,000.00 د.ج");

  // 3. Submit budget -> Reconciliation screen (S08) -> Approve budget
  await page.getByRole("button", { name: "تقديم للاعتماد" }).click();
  await expect(page.getByText("شاشة مطابقة الميزانية")).toBeVisible();
  await page.getByRole("button", { name: "اعتماد الميزانية" }).click();
  await page.getByRole("button", { name: "تأكيد الاعتماد النهائي" }).click();
  await expect(page.getByText("تم اعتماد الميزانية والنتيجة الختامية بنجاح.")).toBeVisible();

  // 4. Navigate to Results & Distributions (S09) -> Preview & Approve distribution
  await page.getByRole("button", { name: "2. التوزيعات" }).click();
  await page.getByRole("button", { name: "معاينة واعتماد توزيع فرعية التوزيع (2026)" }).click();
  await page.getByRole("button", { name: "تأكيد واعتماد التوزيع" }).click();
  await expect(page.getByText("أمين شريك الجهد والمال").first()).toBeVisible();
  await expect(page.getByText("97,500.00 د.ج")).toBeVisible();
  await expect(page.getByText("52,500.00 د.ج")).toBeVisible();
  await expect(page.getByRole("button", { name: /اعتماد توزيع/ })).toHaveCount(0);
  expect(distributionApproveCalls).toBe(1);

  // 5. Navigate to Entitlements & Payments (S10) -> Verify created entitlement
  await page.getByRole("button", { name: "3. الاستحقاقات والمدفوعات" }).click();
  await expect(page.getByText("استحقاق عادي")).toBeVisible();
  await expect(page.getByRole("cell", { name: "150,000.00 د.ج" }).first()).toBeVisible();
  await expect(page.getByText("متبقي 248 يوماً")).toHaveCount(1);
  await expect(page.getByText("انتهت المهلة")).toHaveCount(0);

  // Final check: zero English words visible on screen (exempting known brand name KDS)
  const finalBodyText = await page.locator("body").innerText();
  expect(finalBodyText.replace(/\b(?:GROUP\s+KDS|KDS)\b/g, "")).not.toMatch(/[A-Za-z]{3,}/);
});
