import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const [serviceWorker, appSource, imageSource] = await Promise.all([
  readFile(new URL("../public/sw.js", import.meta.url), "utf8"),
  readFile(new URL("../src/App.jsx", import.meta.url), "utf8"),
  readFile(new URL("../src/lib/storageImages.js", import.meta.url), "utf8")
]);

test("la PWA mette in cache gli asset fingerprinted senza intercettare HTML o API", () => {
  assert.match(serviceWorker, /STATIC_ASSET_CACHE = "nostratopus:static-assets:v1"/);
  assert.match(serviceWorker, /function isCacheableAppAsset/);
  assert.match(serviceWorker, /request\.destination/);
  assert.match(serviceWorker, /url\.pathname\.startsWith\(assetsPrefix\)/);
  assert.match(serviceWorker, /handleAppAssetRequest\(event, request\)/);
  assert.doesNotMatch(serviceWorker, /request\.destination === "document"/);
});

test("le immagini private vengono restituite senza attendere la riscrittura della cache", () => {
  const localStart = serviceWorker.indexOf("async function handleLocalPrivateImageRequest");
  const localEnd = serviceWorker.indexOf("async function clearPrivateImageCacheForUser", localStart);
  const localHandler = serviceWorker.slice(localStart, localEnd);
  assert.match(localHandler, /privateImageCacheAccessedAt\.set\(key\.url, Date\.now\(\)\)/);
  assert.match(localHandler, /return cached;/);
  assert.doesNotMatch(localHandler, /cached\.clone\(\)\.arrayBuffer/);

  const privateStart = serviceWorker.indexOf("async function handlePrivateImageRequest");
  const privateEnd = serviceWorker.indexOf('self.addEventListener("fetch"', privateStart);
  const privateHandler = serviceWorker.slice(privateStart, privateEnd);
  assert.match(privateHandler, /event\.waitUntil\(\(async \(\) =>/);
  assert.match(privateHandler, /new Response\(copy\.body/);
  assert.match(privateHandler, /return response;/);
  assert.doesNotMatch(privateHandler, /await copy\.arrayBuffer\(\)/);
});

test("la firma delle immagini usa gruppi piccoli e limita le richieste concorrenti", () => {
  assert.match(imageSource, /const SHARED_URL_BATCH_SIZE = 32/);
  assert.match(imageSource, /Math\.min\(3, batches\.length\)/);
  assert.match(imageSource, /await signPaths\(/);
  assert.match(imageSource, /await requestSharedImageUrlBatch\(/);
});

test("l'attivazione push distingue i permessi negati e recupera la chiave VAPID al momento del clic", () => {
  const permissionIndex = appSource.indexOf("window.Notification.requestPermission()");
  const configIndex = appSource.indexOf('.from("notification_settings")', permissionIndex);
  const subscribeIndex = appSource.indexOf("activeRegistration.pushManager.subscribe", configIndex);
  assert.ok(permissionIndex > 0, "la richiesta di permesso deve avvenire nel gestore del clic");
  assert.ok(configIndex > permissionIndex, "la chiave VAPID viene letta dopo il consenso");
  assert.ok(subscribeIndex > configIndex, "la sottoscrizione viene creata con la chiave aggiornata");
  assert.match(appSource, /Notification\.permission/);
  assert.match(appSource, /Impostazioni → App → NostraTopus → Notifiche/);
  assert.match(appSource, /getSupabaseFunctionErrorMessage/);
  assert.match(appSource, /applicationServerKey/);
});
