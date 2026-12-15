import { randomUUID } from "node:crypto";
import { JSDOM } from "jsdom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ownerHtml, ownerScript } from "../src/auth/ui.js";

let dom: JSDOM | undefined;
afterEach(() => { dom?.window.close(); });

function page(state: { hasOwner: boolean; recovering: boolean }, loggedIn = false, grants: unknown[] = [], mustChangePassword = false) {
  dom = new JSDOM(ownerHtml, { url: "http://127.0.0.1:39146", runScripts: "outside-only" });
  const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
    await Promise.resolve();
    if (init?.method === "POST") return Response.json({ success: true });
    if (url === "/owner-state") return Response.json(state);
    if (url === "/oauth/grants") return loggedIn ? Response.json({ grants }) : new Response(null, { status: 401 });
    return loggedIn ? Response.json({ username: "<img src=x onerror=alert(1)>", mustChangePassword, expiresAt: "tomorrow" }) : new Response(null, { status: 401 });
  });
  Object.assign(dom.window, { fetch: fetcher });
  dom.window.eval(ownerScript);
  return { window: dom.window, document: dom.window.document, fetcher };
}
async function ready() {
  await vi.waitFor(() => expect(dom!.window.document.getElementById("status")!.textContent).toContain("Ready"));
}
function formData(document: Document, id: string, values: Record<string, string>) {
  const form = document.getElementById(id)! as HTMLFormElement;
  for (const [name, value] of Object.entries(values)) (form.elements.namedItem(name) as HTMLInputElement).value = value;
  return form;
}

describe("shared consent UI session lifecycle", () => {
  function consentPage(previews: Promise<Response>[]) {
    dom = new JSDOM(ownerHtml, { url: "http://127.0.0.1:39146/consent?fixture", runScripts: "outside-only" });
    const { window } = dom;
    let signedIn = true;
    const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === "/owner-state") return Response.json({ hasOwner: true, recovering: false });
      if (url === "/api/auth/get-session") return signedIn
        ? Response.json({ username: "local-owner", mustChangePassword: false }) : new Response(null, { status: 401 });
      if (url === "/oauth/grants" && init?.method !== "POST") return Response.json({ grants: [] });
      if (url === "/oauth/preview") return await previews.shift()!;
      if (url === "/api/auth/sign-in/email") signedIn = true;
      else if (["/api/auth/sign-out", "/api/auth/revoke-sessions", "/api/auth/change-password"].includes(url)) signedIn = false;
      else throw new Error("Unexpected fixture operation");
      return Response.json({ success: true });
    });
    Object.assign(window, { fetch: fetcher });
    window.eval(ownerScript);
    const el = (id: string) => window.document.getElementById(id)!;
    const submit = (id: string) => el(id).dispatchEvent(new window.Event("submit", { cancelable: true }));
    const path = el("grant-path") as HTMLInputElement;
    function expectCleared() {
      expect(el("oauth").hidden).toBe(true);
      expect(el("oauth-details").textContent).toBe("");
      expect(path.value).toBe("");
      expect((el("oauth-accept") as HTMLButtonElement).disabled).toBe(true);
      expect((el("oauth-deny") as HTMLButtonElement).disabled).toBe(true);
    }
    return { el, path, submit, fetcher, expectCleared };
  }
  const preview = (clientId: string) => Response.json({ clientId, scopes: "vault:read", resource: "https://example.test/mcp" });
  it.each(["logout", "revoke", "change-password-form"])("clears consent on %s and requires a fresh preview", async (id) => {
    let release!: (response: Response) => void;
    const next = new Promise<Response>((resolve) => { release = resolve; });
    const { el, path, submit, fetcher, expectCleared } = consentPage([Promise.resolve(preview("before")), next]);
    await vi.waitFor(() => expect(el("oauth").hidden).toBe(false));
    path.value = "Notes";
    if (id === "change-password-form") submit(id);
    else el(id).click();
    expectCleared();
    await vi.waitFor(() => expect(el("login").hidden).toBe(false));
    expectCleared();
    submit("login-form");
    await vi.waitFor(() => expect(fetcher.mock.calls.filter(([url]) => url === "/oauth/preview")).toHaveLength(2));
    expectCleared();
    release(preview("after"));
    await vi.waitFor(() => expect(el("oauth").hidden).toBe(false));
    expect(el("oauth-details").textContent).toContain("after");
    expect(path.value).toBe("");
    expect((el("oauth-accept") as HTMLButtonElement).disabled).toBe(false);
  });

  it("ignores a late preview even after signing in again", async () => {
    let release!: (response: Response) => void;
    const pending = new Promise<Response>((resolve) => { release = resolve; });
    const { el, submit, fetcher, expectCleared } = consentPage([pending, Promise.resolve(preview("fresh"))]);
    await vi.waitFor(() => expect(fetcher).toHaveBeenCalledWith("/oauth/preview", expect.anything()));
    el("logout").click();
    await vi.waitFor(() => expect(el("login").hidden).toBe(false));
    expectCleared();
    submit("login-form");
    await vi.waitFor(() => expect(el("oauth-details").textContent).toContain("fresh"));
    release(preview("stale"));
    await new Promise((resolve) => setImmediate(resolve));
    expect(el("oauth-details").textContent).toContain("fresh");
  });

  it("does not continue a pending approval after sign-out", async () => {
    const { el, fetcher, expectCleared } = consentPage([Promise.resolve(preview("before"))]);
    await vi.waitFor(() => expect(el("oauth").hidden).toBe(false));
    let release!: (response: Response) => void;
    fetcher.mockReturnValueOnce(new Promise<Response>((resolve) => { release = resolve; }));
    el("oauth-accept").click();
    el("logout").click();
    await vi.waitFor(() => expect(el("login").hidden).toBe(false));
    release(Response.json({ success: true }));
    await new Promise((resolve) => setImmediate(resolve));
    expectCleared();
    expect(fetcher).not.toHaveBeenCalledWith("/oauth/consent", expect.anything());
  });
});

describe("minimal owner UI behavior independent from HTTP", () => {
  it("renders client grants as text and revokes only via a same-origin CSRF-protected POST", async () => {
    const { document, fetcher } = page({ hasOwner: true, recovering: false }, true, [{
      grantId: "local-grant", clientId: "<img src=x onerror=alert(1)>", revoked: false,
      clientPermissions: [{ path: "Notes", actions: ["readNote"], tools: ["obsidian_read_note"] }],
    }]);
    await ready();
    await vi.waitFor(() => expect(document.getElementById("grant-list")!.textContent).toContain("<img"));
    expect(document.querySelector("img")).toBeNull();
    document.getElementById("grant-list")!.querySelector("button")!.click();
    await vi.waitFor(() => expect(fetcher).toHaveBeenCalledWith("/oauth/grants/revoke", expect.objectContaining({
      method: "POST", credentials: "same-origin",
      headers: { "Content-Type": "application/json", "X-VaultBridge-CSRF": "1" },
      body: JSON.stringify({ grantId: "local-grant" }),
    })));
  });
  it("shows the insecure-bootstrap warning and submits password rotation without showing OAuth grants", async () => {
    const { document, window, fetcher } = page({ hasOwner: true, recovering: false }, true, [], true);
    await ready();
    expect(document.getElementById("rotation-warning")!.hidden).toBe(false);
    expect(document.getElementById("grants")!.hidden).toBe(true);
    const rotation = { currentPassword: randomUUID(), newPassword: randomUUID() };
    formData(document, "change-password-form", rotation)
      .dispatchEvent(new window.Event("submit", { cancelable: true }));
    await vi.waitFor(() => expect(fetcher).toHaveBeenCalledWith("/api/auth/change-password", expect.objectContaining({
      method: "POST", credentials: "same-origin",
      headers: { "Content-Type": "application/json", "X-VaultBridge-CSRF": "1" },
      body: JSON.stringify(rotation),
    })));
  });
  it("does not offer first-run registration", async () => {
    const { document, window, fetcher } = page({ hasOwner: false, recovering: false }); await ready();
    expect(document.getElementById("setup")!.hidden).toBe(true);
    expect(document.getElementById("login")!.hidden).toBe(true);
    expect(fetcher).not.toHaveBeenCalledWith("/recover-owner", expect.anything());
    expect(window.location.search).toBe(""); expect(window.localStorage.length).toBe(0);
  });

  it("shows recovery without email and submits only token and new password", async () => {
    const { document, window, fetcher } = page({ hasOwner: true, recovering: true }); await ready();
    expect(document.getElementById("setup")!.hidden).toBe(false);
    const recovery = { token: randomUUID(), password: randomUUID() };
    formData(document, "setup-form", recovery).dispatchEvent(new window.Event("submit", { cancelable: true }));
    await vi.waitFor(() => expect(fetcher).toHaveBeenCalledWith("/recover-owner", expect.objectContaining({
      body: JSON.stringify(recovery),
    })));
  });

  it("renders account identity as text, allows logout and all-session revocation", async () => {
    const { document, fetcher } = page({ hasOwner: true, recovering: false }, true); await ready();
    expect(document.getElementById("account")!.hidden).toBe(false);
    expect(document.getElementById("login")!.hidden).toBe(true);
    expect(document.getElementById("identity")!.textContent).toContain("<img src=x");
    expect(document.querySelector("img")).toBeNull();
    document.getElementById("logout")!.click();
    await vi.waitFor(() => expect(fetcher).toHaveBeenCalledWith("/api/auth/sign-out", expect.objectContaining({ method: "POST" })));
    document.getElementById("revoke")!.click();
    await vi.waitFor(() => expect(fetcher).toHaveBeenCalledWith("/api/auth/revoke-sessions", expect.objectContaining({ method: "POST" })));
  });

  it("shows login and rate-limit feedback without rendering server error HTML", async () => {
    const { document, window, fetcher } = page({ hasOwner: true, recovering: false }); await ready();
    expect(document.getElementById("login")!.hidden).toBe(false);
    fetcher.mockResolvedValueOnce(new Response("<script>bad</script>", { status: 429, headers: { "Retry-After": "900" } }));
    formData(document, "login-form", { username: "owner@example.test", password: randomUUID() })
      .dispatchEvent(new window.Event("submit", { cancelable: true }));
    await vi.waitFor(() => expect(document.getElementById("status")!.textContent).toContain("900 seconds"));
    expect(document.getElementById("status")!.innerHTML).not.toContain("<script>");
  });
});
