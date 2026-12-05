import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

import { App } from "./App";

const adminUser = {
  id: 1,
  username: "admin",
  role: "admin",
  is_admin: true,
  subsidiary_ids: [1],
};

// مستخدم مختلف لكنه إداري، حتى يبقى حقل الإيداع في S05 مرئياً بعد الدخول
// فيمكن إثبات أن ما كتبه المستخدم السابق قد مُسح فعلاً.
const secondAdminUser = {
  id: 2,
  username: "nadia_admin",
  role: "admin",
  is_admin: true,
  subsidiary_ids: [1],
};

/** API stub that records every mutation so a replay would be visible. */
const installFetch = (loginUser: unknown) => {
  const calls: { url: string; method: string; body?: string }[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      calls.push({ url, method, body: init?.body as string | undefined });
      const json = (data: unknown, status = 200) =>
        new Response(JSON.stringify(data), {
          status,
          headers: { "Content-Type": "application/json" },
        });
      if (url === "/api/auth/login/") return json({ access: "access-2", user: loginUser });
      if (url === "/api/auth/refresh/") return json({ detail: "expired" }, 401);
      if (url === "/api/dashboard/") return json({ cards: {} });
      if (url.includes("/api/capital/"))
        return json({
          pool_balance: "100.00",
          allocated_balance: "100.00",
          unallocated_balance: "0.00",
          subsidiary_allocations: [],
          investor_balances: [],
          movements: [],
          allocation_movements: [],
        });
      return json([]);
    }
  );
  return calls;
};

describe("D3 — حماية النموذج الطويل عند انتهاء الجلسة", () => {
  // jsdom هنا لا يوفّر التخزين المحلي؛ نستبدله بأداة تسجّل كل عملية، فيبقى الفحص حقيقياً:
  // يثبت أن التطبيق لم يكتب على الجهاز بدل أن يمرّ الفحص لأن التخزين غير موجود أصلاً.
  const newDeviceStorage = () => ({
    getItem: vi.fn(() => null),
    setItem: vi.fn(),
    removeItem: vi.fn(),
  });
  let storage: ReturnType<typeof newDeviceStorage>;
  let session: ReturnType<typeof newDeviceStorage>;

  beforeEach(() => {
    storage = newDeviceStorage();
    session = newDeviceStorage();
    vi.stubGlobal("localStorage", storage);
    vi.stubGlobal("sessionStorage", session);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  const openCapitalWithAmount = async (calls: { url: string; method: string }[]) => {
    render(<App initialUser={adminUser} initialToken="tok" initialScreen="S05" />);
    const amount = (await screen.findByLabelText(
      /مبلغ الإيداع في صندوق الشركة الأم/
    )) as HTMLInputElement;
    fireEvent.change(amount, { target: { value: "100.00" } });
    const postsBefore = calls.filter((c) => c.method === "POST").length;

    fireEvent(window, new Event("kds-auth-expired"));
    await screen.findByRole("dialog");
    return { amount, postsBefore };
  };

  it("يعرض نافذة دخول فوق الصفحة ويبقي ما كُتب، دون إعادة أي عملية", async () => {
    const calls = installFetch(adminUser);
    const { amount, postsBefore } = await openCapitalWithAmount(calls);

    expect(amount.value).toBe("100.00");
    expect(screen.getByRole("heading", { name: "انتهت جلسة العمل" })).toBeInTheDocument();
    expect(calls.filter((c) => c.method === "POST")).toHaveLength(postsBefore);
    expect(storage.getItem).not.toHaveBeenCalled();
    expect(storage.setItem).not.toHaveBeenCalled();
    expect(storage.removeItem).not.toHaveBeenCalled();
    expect(session.getItem).not.toHaveBeenCalled();
    expect(session.setItem).not.toHaveBeenCalled();
    expect(session.removeItem).not.toHaveBeenCalled();
  });

  it("التحقق المحلي في نافذة الجلسة لا يرسل طلب دخول فارغاً", async () => {
    const calls = installFetch(adminUser);
    await openCapitalWithAmount(calls);
    fireEvent.change(document.getElementById("session-username") as HTMLInputElement, {
      target: { value: "" },
    });
    const postsBefore = calls.filter((c) => c.method === "POST").length;
    fireEvent.click(screen.getByRole("button", { name: "متابعة العمل" }));
    expect(screen.getByText("أدخل اسم المستخدم.")).toBeInTheDocument();
    expect(screen.getByText("أدخل كلمة المرور.")).toBeInTheDocument();
    expect(document.getElementById("session-username")).toHaveAttribute(
      "aria-invalid",
      "true"
    );
    expect(calls.filter((c) => c.method === "POST")).toHaveLength(postsBefore);
  });

  it("دخول المستخدم نفسه يغلق النافذة ويبقي النموذج كما هو", async () => {    const calls = installFetch(adminUser);
    const { amount } = await openCapitalWithAmount(calls);

    fireEvent.change(document.getElementById("session-password") as HTMLInputElement, {
      target: { value: "admin123" },
    });
    fireEvent.click(screen.getByRole("button", { name: "متابعة العمل" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(amount.value).toBe("100.00");
    expect(screen.getByLabelText(/مبلغ الإيداع في صندوق الشركة الأم/)).toBe(amount);
    expect(calls.some((c) => c.url === "/api/capital/add/")).toBe(false);
  });

  it("دخول مستخدم مختلف يمسح كل بيانات الصفحة", async () => {
    const calls = installFetch(secondAdminUser);
    const { amount } = await openCapitalWithAmount(calls);

    fireEvent.change(document.getElementById("session-username") as HTMLInputElement, {
      target: { value: "nadia_admin" },
    });
    fireEvent.change(document.getElementById("session-password") as HTMLInputElement, {
      target: { value: "nadia123" },
    });
    fireEvent.click(screen.getByRole("button", { name: "متابعة العمل" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    // قرار المالك: العودة إلى لوحة المتابعة، فلا يبقى مستخدم على شاشة قد لا يملك صلاحيتها.
    expect(screen.getByRole("heading", { name: "الرئيسية والمهام" })).toBeInTheDocument();
    expect(screen.queryByLabelText(/مبلغ الإيداع في صندوق الشركة الأم/)).toBeNull();
    expect(
      screen.getByText("تم الدخول بمستخدم مختلف؛ بدأت الصفحة فارغة.")
    ).toBeInTheDocument();

    // المسح حقيقي: عند الرجوع إلى رأس المال لا نجد أثراً لما كتبه المستخدم السابق.
    fireEvent.click(screen.getByRole("button", { name: "رأس المال" }));
    const clearedAmount = (await screen.findByLabelText(
      /مبلغ الإيداع في صندوق الشركة الأم/
    )) as HTMLInputElement;
    expect(clearedAmount.value).toBe("");
    expect(clearedAmount).not.toBe(amount);
  });
});
