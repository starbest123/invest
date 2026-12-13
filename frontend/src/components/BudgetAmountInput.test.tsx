import React from "react";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { BudgetAmountInput } from "./BudgetAmountInput";

function Harness({ initialValue = "" }: { initialValue?: string }) {
  const [value, setValue] = React.useState(initialValue);
  const [error, setError] = React.useState("");

  return (
    <div>
      <BudgetAmountInput
        ariaLabel="السعر"
        value={value}
        error={error}
        onChangeCanonical={(canonical, parseError) => {
          if (parseError) {
            setError(parseError);
            return;
          }
          setValue(canonical);
          setError("");
        }}
      />
      <output data-testid="canonical">{value}</output>
      <output data-testid="error">{error}</output>
    </div>
  );
}

describe("BudgetAmountInput — live typing, editing, and pasting", () => {
  it("keeps 10000 as 10000 (formatted 10,000) instead of turning into 1.0000 when typed", async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const input = screen.getByLabelText("السعر") as HTMLInputElement;

    await user.type(input, "10000");

    expect(screen.getByTestId("canonical")).toHaveTextContent("10000");
    expect(input.value).toBe("10,000");
    expect(screen.getByTestId("error")).toHaveTextContent("");
  });

  it("handles typing large amounts with decimals digit by digit", async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const input = screen.getByLabelText("السعر") as HTMLInputElement;

    await user.type(input, "12500000.75");

    expect(screen.getByTestId("canonical")).toHaveTextContent("12500000.75");
    expect(input.value).toBe("12,500,000.75");
    expect(screen.getByTestId("error")).toHaveTextContent("");
  });

  it("handles backspacing across thousands separator boundaries without turning into decimals", async () => {
    const user = userEvent.setup();
    render(<Harness initialValue="1250000" />);
    const input = screen.getByLabelText("السعر") as HTMLInputElement;
    expect(input.value).toBe("1,250,000");

    await user.click(input);
    await user.keyboard("{Backspace}");
    expect(screen.getByTestId("canonical")).toHaveTextContent("125000");
    expect(input.value).toBe("125,000");

    await user.keyboard("{Backspace}{Backspace}{Backspace}");
    expect(screen.getByTestId("canonical")).toHaveTextContent("125");
    expect(input.value).toBe("125");
    expect(screen.getByTestId("error")).toHaveTextContent("");
  });

  it("handles backspacing from 1,000 to 100 without turning into 1.00", async () => {
    const user = userEvent.setup();
    render(<Harness initialValue="1000" />);
    const input = screen.getByLabelText("السعر") as HTMLInputElement;
    expect(input.value).toBe("1,000");

    await user.click(input);
    await user.keyboard("{Backspace}");

    expect(screen.getByTestId("canonical")).toHaveTextContent("100");
    expect(input.value).toBe("100");
    expect(screen.getByTestId("error")).toHaveTextContent("");
  });

  it("supports deleting decimal part from 1,250.50 to 1,250 without ambiguity error", async () => {
    const user = userEvent.setup();
    render(<Harness initialValue="1250.50" />);
    const input = screen.getByLabelText("السعر") as HTMLInputElement;
    expect(input.value).toBe("1,250.50");

    await user.click(input);
    await user.keyboard("{Backspace}{Backspace}{Backspace}");

    expect(screen.getByTestId("canonical")).toHaveTextContent("1250");
    expect(input.value).toBe("1,250");
    expect(screen.getByTestId("error")).toHaveTextContent("");
  });

  it("recovers cleanly after deleting a stray letter typed after a formatted number", async () => {
    const user = userEvent.setup();
    render(<Harness initialValue="1000" />);
    const input = screen.getByLabelText("السعر") as HTMLInputElement;

    await user.click(input);
    await user.keyboard("a");
    expect(screen.getByTestId("error")).not.toHaveTextContent("");

    await user.keyboard("{Backspace}");
    expect(screen.getByTestId("canonical")).toHaveTextContent("1000");
    expect(input.value).toBe("1,000");
    expect(screen.getByTestId("error")).toHaveTextContent("");
  });

  it("still rejects explicitly typing a comma after a formatted number and recovers on backspace", async () => {
    const user = userEvent.setup();
    render(<Harness initialValue="1250" />);
    const input = screen.getByLabelText("السعر") as HTMLInputElement;

    await user.click(input);
    await user.keyboard(",");
    expect(screen.getByTestId("error")).not.toHaveTextContent("");

    await user.keyboard("{Backspace}");
    expect(screen.getByTestId("canonical")).toHaveTextContent("1250");
    expect(input.value).toBe("1,250");
    expect(screen.getByTestId("error")).toHaveTextContent("");
  });

  it("supports inserting digits in the middle of a formatted amount while preserving cursor position", async () => {
    const user = userEvent.setup();
    render(<Harness initialValue="1250000.50" />);
    const input = screen.getByLabelText("السعر") as HTMLInputElement;
    expect(input.value).toBe("1,250,000.50");

    await user.click(input);
    input.setSelectionRange(4, 4); // right after "1,25"
    await user.keyboard("9");

    expect(screen.getByTestId("canonical")).toHaveTextContent("12590000.50");
    expect(input.value).toBe("12,590,000.50");
    expect(input.selectionStart).toBe(5); // right after "12,59"
    expect(screen.getByTestId("error")).toHaveTextContent("");
  });

  it("does not trap the cursor when backspacing right after a thousands comma", async () => {
    const user = userEvent.setup();
    render(<Harness initialValue="1000" />);
    const input = screen.getByLabelText("السعر") as HTMLInputElement;
    expect(input.value).toBe("1,000");

    await user.click(input);
    input.setSelectionRange(2, 2); // right after "1,"
    await user.keyboard("{Backspace}");
    expect(input.value).toBe("1,000");
    expect(input.selectionStart).toBe(1); // moved before ","

    await user.keyboard("{Backspace}");
    expect(screen.getByTestId("canonical")).toHaveTextContent("000");
    expect(input.value).toBe("000");
  });

  it("accepts Arabic-Indic digits typed on Arabic keypads", async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const input = screen.getByLabelText("السعر") as HTMLInputElement;

    await user.type(input, "١٠٠٠٠");

    expect(screen.getByTestId("canonical")).toHaveTextContent("10000");
    expect(input.value).toBe("10,000");
    expect(screen.getByTestId("error")).toHaveTextContent("");
  });

  it("still rejects ambiguous pasted strings like 1,250 while accepting 1,250,000", async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const input = screen.getByLabelText("السعر") as HTMLInputElement;

    await user.click(input);
    await user.paste("1,250");
    expect(screen.getByTestId("error")).not.toHaveTextContent("");

    await user.paste("1,250,000");
    expect(screen.getByTestId("canonical")).toHaveTextContent("1250000");
    expect(input.value).toBe("1,250,000");
    expect(screen.getByTestId("error")).toHaveTextContent("");
  });
});
