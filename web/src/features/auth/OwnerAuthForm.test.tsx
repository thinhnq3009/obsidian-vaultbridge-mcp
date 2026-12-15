// @vitest-environment jsdom
import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import "@testing-library/jest-dom/vitest";
import { OwnerAuthForm } from "./OwnerAuthForm.js";

afterEach(() => { cleanup(); });

describe("real owner credential forms", () => {
  it("opens offline recovery help in place and returns to login without enabling recovery", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn(() => Promise.resolve());
    const url = window.location.href;
    render(<OwnerAuthForm mode="login" busy={false} onSubmit={onSubmit} />);
    const identifier = screen.getByLabelText("Username");
    const username = `owner-${randomUUID()}`;
    await user.type(identifier, username);
    const help = screen.getByRole("button", { name: "Need help accessing your vault?" });
    expect(help).toHaveAttribute("aria-expanded", "false");
    help.focus();
    await user.keyboard("{Enter}");
    const region = screen.getByRole("region", { name: "Local owner recovery" });
    expect(help).toHaveAttribute("aria-controls", region.id);
    expect(help).toHaveAttribute("aria-expanded", "true");
    expect(region).toHaveTextContent(/local recovery guide/i);
    expect(region).toHaveTextContent(/same vault/i);
    expect(region).toHaveTextContent("10 minutes");
    expect(screen.queryByLabelText("One-time recovery token")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Back to sign-in" }));
    expect(region).not.toBeVisible();
    expect(identifier).toHaveFocus();
    expect(identifier).toHaveValue(username);
    expect(window.location.href).toBe(url);
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("submits username/password in memory and keeps the password input controlled by the browser", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn(() => Promise.resolve());
    render(<OwnerAuthForm mode="login" busy={false} onSubmit={onSubmit} />);
    const username = `owner-${randomUUID()}`;
    const password = randomUUID();
    await user.type(screen.getByLabelText("Username"), username);
    await user.type(screen.getByLabelText("Password"), password);
    await user.click(screen.getByRole("button", { name: "Sign in securely" }));
    expect(onSubmit).toHaveBeenCalledWith({ username, password });
    expect(screen.getByLabelText("Password")).toHaveAttribute("autocomplete", "current-password");
    expect(screen.queryByText(/preview only/i)).not.toBeInTheDocument();
  });

  it("requires the actual local recovery token and the backend password policy", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn(() => Promise.resolve());
    render(<OwnerAuthForm mode="recover" busy={false} onSubmit={onSubmit} />);
    expect(screen.getByText(/protected local file/i)).toBeVisible();
    expect(screen.getByLabelText("One-time recovery token")).toHaveAttribute("type", "password");
    const token = randomUUID();
    const password = `Aa1!${randomUUID()}`;
    await user.type(screen.getByLabelText("One-time recovery token"), token);
    await user.type(screen.getByLabelText("New password"), randomUUID().slice(0, 5));
    await user.click(screen.getByRole("button", { name: "Restore owner access" }));
    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent("at least three character types");
    await user.clear(screen.getByLabelText("New password"));
    await user.type(screen.getByLabelText("New password"), password);
    await user.click(screen.getByRole("button", { name: "Restore owner access" }));
    expect(onSubmit).toHaveBeenCalledWith({ token, password });
  });

  it("requires the current password for forced rotation and disables all controls while busy", () => {
    render(<OwnerAuthForm mode="rotate" busy onSubmit={vi.fn(() => Promise.resolve())} />);
    expect(screen.getByLabelText("Current password")).toHaveAttribute("autocomplete", "current-password");
    expect(screen.getByLabelText("New password")).toHaveAttribute("autocomplete", "new-password");
    expect(screen.getByLabelText("Current password")).toBeDisabled();
    expect(screen.getByLabelText("New password")).toBeDisabled();
    expect(screen.getByRole("button", { name: /please wait/i })).toBeDisabled();
  });

  it("announces rate limits without displaying response bodies", () => {
    render(<OwnerAuthForm mode="login" busy={false} cooldownSeconds={15} error="Too many attempts. Wait." onSubmit={vi.fn(() => Promise.resolve())} />);
    expect(screen.getByRole("alert")).toHaveTextContent("Too many attempts. Wait.");
    expect(screen.getByRole("status")).toHaveTextContent("Try again in 15 seconds.");
    expect(screen.getByRole("button", { name: "Sign in securely" })).toBeDisabled();
  });
});
