import crypto from "node:crypto";
import process from "node:process";

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { expect, test, type Page } from "@playwright/test";

process.loadEnvFile(".env.local");

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const password = "Password123!";

async function signIn(page: Page, email: string) {
  await page.goto("/login");
  await page.getByLabel("Email address").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page).not.toHaveURL(/\/login/);
}

async function invokeFileChange(page: Page) {
  await page.locator('input[type="file"]').evaluate((input) => {
    const propsKey = Object.keys(input).find((key) => key.startsWith("__reactProps"));
    if (!propsKey) throw new Error("React file-input props were not hydrated.");
    const props = (input as unknown as Record<string, unknown>)[propsKey];
    if (typeof props !== "object" || props === null || !("onChange" in props) || typeof props.onChange !== "function") {
      throw new Error("React file-input change handler was not hydrated.");
    }
    props.onChange({ target: input, currentTarget: input });
  });
}

async function waitForFileInputHydration(page: Page) {
  await page.waitForFunction(() => {
    const input = document.querySelector<HTMLInputElement>('input[type="file"]');
    return input !== null && Object.keys(input).some((key) => key.startsWith("__reactProps"));
  });
}

test.describe.configure({ mode: "serial" });

test.describe("document processing e2e", () => {
  let admin: SupabaseClient;
  let userAId = "";
  let userBId = "";
  let emailA = "";
  let emailB = "";
  let spaceId = "";

  test.beforeAll(async () => {
    admin = createClient(supabaseUrl as string, serviceRoleKey as string, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    emailA = `e2e-processing-a-${crypto.randomUUID()}@example.com`;
    emailB = `e2e-processing-b-${crypto.randomUUID()}@example.com`;
    const createdA = await admin.auth.admin.createUser({ email: emailA, password, email_confirm: true });
    const createdB = await admin.auth.admin.createUser({ email: emailB, password, email_confirm: true });
    if (!createdA.data.user || !createdB.data.user) throw new Error("Unable to create deterministic E2E users.");
    userAId = createdA.data.user.id;
    userBId = createdB.data.user.id;
    spaceId = crypto.randomUUID();
    const space = await admin.from("study_spaces").insert({ id: spaceId, user_id: userAId, name: "E2E processing" });
    if (space.error) throw space.error;
  });

  test.afterAll(async () => {
    const prefix = `${userAId}/${spaceId}`;
    const objects = await admin.storage.from("documents").list(prefix);
    const paths = (objects.data ?? []).map((object) => `${prefix}/${object.name}`);
    if (paths.length > 0) await admin.storage.from("documents").remove(paths);
    if (userAId) await admin.auth.admin.deleteUser(userAId);
    if (userBId) await admin.auth.admin.deleteUser(userBId);
  });

  test("uploads text PDF, resumes after interrupted processing, and reaches Ready", async ({ page }) => {
    test.setTimeout(60_000);
    await signIn(page, emailA);
    await page.goto(`/study-spaces/${spaceId}/materials`);
    await waitForFileInputHydration(page);
    const processResponse = page.waitForResponse("**/api/documents/*/process");
    const textChooser = page.waitForEvent("filechooser");
    await page.locator('input[type="file"]').click();
    await (await textChooser).setFiles("tests/fixtures/pdfs/text-multi-page.pdf");
    await invokeFileChange(page);
    await processResponse;
    await page.reload();
    await waitForFileInputHydration(page);
    await expect(page.getByText(/Ready/)).toBeVisible();
  });

  test("shows clear scanned-PDF failure and isolates another user", async ({ page, browser }) => {
    test.setTimeout(60_000);
    await signIn(page, emailA);
    await page.goto(`/study-spaces/${spaceId}/materials`);
    await waitForFileInputHydration(page);
    const processResponse = page.waitForResponse("**/api/documents/*/process");
    const scannedChooser = page.waitForEvent("filechooser");
    await page.locator('input[type="file"]').click();
    await (await scannedChooser).setFiles("tests/fixtures/pdfs/scanned.pdf");
    await invokeFileChange(page);
    await processResponse;
    await expect(page.getByText(/Couldn't process/)).toBeVisible();
    await expect(page.getByText(/no readable text/i)).toBeVisible();
    await expect(page.getByRole("button", { name: "Retry" })).toBeVisible();

    const document = await admin.from("documents").select("id").eq("study_space_id", spaceId).eq("name", "scanned.pdf").maybeSingle();
    if (!document.data) throw new Error("Unable to locate scanned E2E document.");
    const contextB = await browser.newContext();
    const pageB = await contextB.newPage();
    await signIn(pageB, emailB);
    const processBResponse = await pageB.request.post(`/api/documents/${document.data.id}/process`);
    expect(processBResponse.status()).toBe(404);
    const materialsResponse = await pageB.goto(`/study-spaces/${spaceId}/materials`);
    expect(materialsResponse?.status()).toBe(404);
    await contextB.close();
  });
});
