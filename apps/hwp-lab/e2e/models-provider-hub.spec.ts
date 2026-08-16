import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { z } from "zod";

const copilotModel = { provider: "copilot", id: "copilot-chat", label: "Copilot Chat", contextWindow: 128000, capabilities: { vision: false, webSearch: false } };
const openRouterModel = { id: "openrouter-text", name: "OpenRouter Text", contextWindow: 200000, inputModalities: ["text"], pricing: { prompt: "0.000001", completion: "0.000002" }, zdr: true };
const codexModel = { provider: "codex", id: "codex-chat", label: "Codex Chat", contextWindow: 128000, capabilities: { vision: false, webSearch: false } };
const selectionSchema = z.object({ version: z.literal(1), provider: z.string(), modelId: z.string() }).strict();
const baseURL = process.env.PW_BASE_URL ?? `http://localhost:${process.env.PW_PORT ?? "3100"}`;

async function installProviderFixture(page: Page, options: { readonly failOpenRouterOnce?: boolean } = {}): Promise<void> {
  let selection: z.infer<typeof selectionSchema> | null = { version: 1, provider: "copilot", modelId: "copilot-chat" };
  let openRouterFailures = options.failOpenRouterOnce === true ? 1 : 0;
  await page.route("**/api/models/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const json = (body: unknown, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    if (url.pathname.endsWith("/openrouter/connect") && request.method() === "POST") {
      await route.fulfill({ status: 303, headers: { location: "/models?openrouter=connected" } });
      return;
    }
    if (url.pathname.endsWith("/copilot/connect")) {
      await json({ device: { verificationUrl: "https://github.com/login/device", userCode: "ABCD-EFGH" } });
      return;
    }
    if (url.pathname.endsWith("/copilot/status")) {
      await json({ credential: { state: "connected", source: "stored_oauth" }, availability: { state: "denied", reason: "policy" } });
      return;
    }
    if (url.pathname.endsWith("/copilot/catalog")) {
      await json({ models: [copilotModel] });
      return;
    }
    if (url.pathname.endsWith("/openrouter/catalog")) {
      if (openRouterFailures > 0) {
        openRouterFailures -= 1;
        await json({ error: { code: "catalog_unavailable", message: "catalog_unavailable" } }, 503);
        return;
      }
      await json({ models: [openRouterModel] });
      return;
    }
    if (url.pathname.endsWith("/codex/login")) {
      await json({ provider: "codex", credential: "connected" });
      return;
    }
    if (url.pathname.endsWith("/codex/catalog")) {
      await json({ models: [codexModel] });
      return;
    }
    if (url.pathname.endsWith("/selection") && request.method() === "GET") {
      await json({ selection });
      return;
    }
    if (url.pathname.endsWith("/selection") && request.method() === "POST") {
      selection = selectionSchema.parse(JSON.parse(request.postData() ?? "null"));
      await json({ selection });
      return;
    }
    if (request.method() === "POST") {
      await json({ disconnected: true });
      return;
    }
    await json({ error: { code: "invalid_request", message: "invalid_request" } }, 400);
  });
}

async function completeFixtureFlow(page: Page): Promise<void> {
  await expect(page.getByLabel("GitHub Copilot").getByLabel("사용할 모델")).toHaveValue("copilot-chat");
  const start = page.getByRole("button", { name: /두 연결 시작|GitHub Copilot 다시 연결/ });
  await start.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByText("GitHub 기기 코드")).toBeVisible();
  await page.getByLabel("GitHub Copilot").getByRole("button", { name: "취소 또는 연결 해제" }).click();
  await expect(page.getByText("GitHub 기기 코드")).toHaveCount(0);
  await expect(page.getByLabel("GitHub Copilot").getByText("연결 안 됨")).toBeVisible();
  await start.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByText("GitHub 기기 코드")).toBeVisible();
  const refresh = page.getByRole("button", { name: "Copilot 상태 다시 확인" });
  await refresh.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByText("조직 정책으로 제한됨")).toBeVisible();
  const continueOpenRouter = page.getByRole("button", { name: "OpenRouter 승인 계속" });
  await continueOpenRouter.focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/models\/?$/);
  await expect(page.getByText("두 서비스의 승인은 독립적으로 확인되었습니다.")).toBeVisible();
  await expect(page.getByText("조직 정책으로 제한됨")).toBeVisible();
  await expect(page.getByLabel("OpenRouter").getByRole("option", { name: "OpenRouter Text" })).toBeAttached();
  await page.getByLabel("OpenRouter").getByLabel("사용할 모델").selectOption("openrouter-text");
  await expect(page.getByText("ZDR 표시")).toBeVisible();
  const codexLogin = page.getByLabel("ChatGPT / Codex").getByRole("button", { name: "새 Codex 로그인" });
  await codexLogin.focus();
  await page.keyboard.press("Enter");
  const codexPicker = page.getByLabel("ChatGPT / Codex").getByLabel("사용할 모델");
  await codexPicker.selectOption("codex-chat");
  await expect(codexPicker).toHaveValue("codex-chat");
}

for (const viewport of [375, 768, 1280] as const) {
  test(`Models state showcase at ${viewport}px`, async ({ page }) => {
    await page.setViewportSize({ width: viewport, height: 960 });
    await installProviderFixture(page);
    await page.goto(new URL("/models", baseURL).toString());

    const nav = page.locator('header nav[aria-label="사이트"] a', { hasText: "Models" });
    await expect(nav).toHaveCount(1);
    await expect(nav).toHaveAttribute("aria-current", "page");
    await completeFixtureFlow(page);
    await expect(page.locator("text=ABCD-EFGH")).toHaveCount(0);
    const browserState = await page.evaluate(() => ({ href: location.href, selection: localStorage.getItem("auto-hwp:model-selection:v1") }));
    expect(JSON.stringify(browserState)).not.toMatch(/ABCD-EFGH|token|secret/i);
    expect(browserState.selection).toBe('{"version":1,"provider":"codex","modelId":"codex-chat"}');
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(viewport);

    const output = resolve(process.cwd(), "..", "..", ".omo", "evidence", "model-provider-hub", `task-9-models-${viewport}.png`);
    mkdirSync(dirname(output), { recursive: true });
    await page.screenshot({ path: output, fullPage: true });

    await page.getByLabel("OpenRouter").getByRole("button", { name: "로컬 연결 해제" }).click();
    await page.getByLabel("ChatGPT / Codex").getByRole("button", { name: "AutoHwp 로그인 해제" }).click();
    await page.getByLabel("GitHub Copilot").getByRole("button", { name: "취소 또는 연결 해제" }).click();
    await expect(page.getByLabel("OpenRouter").getByText("연결 안 됨")).toBeVisible();
    await expect(page.getByLabel("ChatGPT / Codex").getByText("연결 안 됨")).toBeVisible();
    await expect(page.getByLabel("GitHub Copilot").getByText("연결 안 됨")).toBeVisible();
  });
}

test("Models retries a failed provider catalog without resetting independent providers", async ({ page }) => {
  await installProviderFixture(page, { failOpenRouterOnce: true });
  await page.goto(new URL("/models", baseURL).toString());
  await expect(page.getByText("OpenRouter 카탈로그를 불러오지 못했습니다: catalog_unavailable")).toBeVisible();
  await expect(page.getByLabel("GitHub Copilot").getByLabel("사용할 모델")).toHaveValue("copilot-chat");
  await page.getByLabel("OpenRouter").getByRole("button", { name: "카탈로그 새로고침" }).click();
  await expect(page.getByLabel("OpenRouter").getByRole("option", { name: "OpenRouter Text" })).toBeAttached();
});

test("Models exposes a visible focus ring in light and dark themes", async ({ page }) => {
  await installProviderFixture(page);
  await page.goto(new URL("/models", baseURL).toString());
  const control = page.getByRole("button", { name: /두 연결 시작|GitHub Copilot 다시 연결/ });
  await control.focus();
  await expect(control).toBeFocused();
  const output = (name: string) => resolve(process.cwd(), "..", "..", ".omo", "evidence", "model-provider-hub", name);
  await page.locator("html").evaluate((element) => element.setAttribute("data-theme", "light"));
  await page.screenshot({ path: output("task-9-models-focus-light.png"), fullPage: false });
  await page.locator("html").evaluate((element) => element.setAttribute("data-theme", "dark"));
  await page.screenshot({ path: output("task-9-models-focus-dark.png"), fullPage: false });
});
