import React from "react";
import { render, screen, fireEvent } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { Sidebar } from "./Sidebar";

const props = () => ({
  mobileMenuOpen: true,
  setMobileMenuOpen: vi.fn(),
  isAdmin: true,
  screen: "S02" as const,
  setScreen: vi.fn(),
  clearMessages: vi.fn(),
  setSelectedBudget: vi.fn(),
  setShowNotifPanel: vi.fn(),
  onLogout: vi.fn(),
});

describe("Sidebar", () => {
  it("closes the drawer from its own close button", () => {
    const p = props();
    render(<Sidebar {...p} />);
    fireEvent.click(screen.getByRole("button", { name: "إغلاق القائمة" }));
    expect(p.setMobileMenuOpen).toHaveBeenCalledWith(false);
  });

  it("keeps admin settings and logout outside the scrolling nav, in the footer", () => {
    const { container } = render(<Sidebar {...props()} />);
    const adminBtn = screen.getByRole("button", { name: "إدارة النظام" });
    const logout = screen.getByRole("button", { name: "تسجيل الخروج" });
    expect(adminBtn.closest(".sidebar-footer")).not.toBeNull();
    expect(logout.closest(".sidebar-footer")).not.toBeNull();
    expect(container.querySelector(".sidebar-nav")?.contains(adminBtn)).toBe(false);
    expect(container.querySelector(".sidebar-nav")?.contains(logout)).toBe(false);
  });

  it("hides admin footer item from non-admin users", () => {
    render(<Sidebar {...props()} isAdmin={false} />);
    expect(screen.queryByRole("button", { name: "إدارة النظام" })).toBeNull();
  });

  it("closes the drawer after choosing a screen", () => {
    const p = props();
    render(<Sidebar {...p} />);
    fireEvent.click(screen.getByRole("button", { name: "الرئيسية والمهام" }));
    expect(p.setScreen).toHaveBeenCalledWith("S02");
    expect(p.setMobileMenuOpen).toHaveBeenCalledWith(false);
  });

  it("collapses and expands a main group dropdown when its heading is clicked", () => {
    render(<Sidebar {...props()} />);
    const headingBtn = screen.getByRole("button", { name: /2\. رأس المال والعمليات/ });
    expect(headingBtn).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("button", { name: "رأس المال" })).toBeInTheDocument();

    fireEvent.click(headingBtn);
    expect(headingBtn).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("button", { name: "رأس المال" })).toBeNull();

    fireEvent.click(headingBtn);
    expect(headingBtn).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("button", { name: "رأس المال" })).toBeInTheDocument();
  });
});
