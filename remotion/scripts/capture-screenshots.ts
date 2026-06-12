import { chromium } from "playwright";
import { copyFileSync, mkdirSync } from "fs";
import { join } from "path";
import * as dotenv from "dotenv";

dotenv.config({ path: join(__dirname, "../.env") });

const EMAIL = process.env.DEMO_EMAIL;
const PASSWORD = process.env.DEMO_PASSWORD;

if (!EMAIL || !PASSWORD) {
  console.error("Missing DEMO_EMAIL or DEMO_PASSWORD in remotion/.env");
  console.error("Copy .env.example to .env and fill in your credentials.");
  process.exit(1);
}

const SCREENSHOTS_DIR = join(__dirname, "../src/assets/screenshots");
const ASSETS_DIR = join(__dirname, "../src/assets");
const PUBLIC_DIR = join(__dirname, "../../public");

async function main() {
  mkdirSync(SCREENSHOTS_DIR, { recursive: true });

  // Copy brand logos from the Next.js public folder
  copyFileSync(
    join(PUBLIC_DIR, "logo-white.png"),
    join(ASSETS_DIR, "logo-white.png")
  );
  copyFileSync(
    join(PUBLIC_DIR, "logo-red.png"),
    join(ASSETS_DIR, "logo-red.png")
  );
  console.log("✓ Copied logos");

  const browser = await chromium.launch({ headless: false });
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
  });
  const page = await context.newPage();

  // 1. Splash screen
  await page.goto("http://localhost:3000");
  await page.waitForTimeout(2500);
  await page.screenshot({ path: join(SCREENSHOTS_DIR, "01-splash.png") });
  console.log("✓ 01-splash.png");

  // 2. Login screen
  await page.waitForSelector('input[type="email"], input[placeholder="Email"]', {
    timeout: 8000,
  });
  await page.screenshot({ path: join(SCREENSHOTS_DIR, "02-login.png") });
  console.log("✓ 02-login.png");

  // Log in
  await page.fill(
    'input[type="email"], input[placeholder="Email"]',
    EMAIL as string
  );
  await page.fill(
    'input[type="password"], input[placeholder="Mot de passe"]',
    PASSWORD as string
  );
  await page.click('button[type="submit"], button:has-text("Se connecter")');

  // 3. Map screen
  await page.waitForSelector(".leaflet-container", { timeout: 10000 });
  await page.waitForTimeout(1500);
  await page.screenshot({ path: join(SCREENSHOTS_DIR, "03-map.png") });
  console.log("✓ 03-map.png");

  // 4. K-Zone popup — click the first tower marker
  const marker = page
    .locator(".leaflet-marker-icon, img[src*='telecom-tower']")
    .first();
  await marker.click();
  await page.waitForTimeout(800);
  await page.screenshot({ path: join(SCREENSHOTS_DIR, "04-kzone-popup.png") });
  console.log("✓ 04-kzone-popup.png");

  // 5. Bundles screen
  await page.click('button:has-text("Accéder"), button:has-text("Acceder")');
  await page.waitForTimeout(600);
  await page.screenshot({ path: join(SCREENSHOTS_DIR, "05-bundles.png") });
  console.log("✓ 05-bundles.png");

  // 6. Purchase confirm sheet — tap the first bundle card
  // The bundle cards show a price in XAF; click the first one
  const bundleCard = page
    .locator("button, [role='button']")
    .filter({ hasText: "XAF" })
    .first();
  await bundleCard.click();
  await page.waitForTimeout(700);
  await page.screenshot({
    path: join(SCREENSHOTS_DIR, "06-purchase-confirm.png"),
  });
  console.log("✓ 06-purchase-confirm.png");

  // 7. Usage screen — confirm purchase (requires wallet balance > bundle price)
  await page.click('button:has-text("Confirmer")');
  await page.waitForTimeout(4000); // edge function call + session start
  try {
    await page.waitForSelector(
      'text=Déconnecter, text=Deconnecter, text=session',
      { timeout: 12000 }
    );
    await page.screenshot({ path: join(SCREENSHOTS_DIR, "07-usage.png") });
    console.log("✓ 07-usage.png");
  } catch {
    console.warn(
      "⚠ Could not navigate to usage screen automatically.\n" +
        "  Navigate to the active session screen manually and\n" +
        "  copy a screenshot to src/assets/screenshots/07-usage.png"
    );
  }

  await browser.close();
  console.log("\nDone. Screenshots saved to src/assets/screenshots/");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
