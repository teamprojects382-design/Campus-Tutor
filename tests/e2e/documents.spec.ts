import { test } from "@playwright/test";

test.describe.skip("document upload e2e — awaiting deterministic test-account setup", () => {
  test("uploads, renames, downloads, and deletes a PDF", async () => {
    // TODO: seed a test user and study space, then exercise the materials route.
  });

  test("rejects non-PDF files and isolates another user's materials", async () => {
    // TODO: add once deterministic auth fixtures are available.
  });
});
