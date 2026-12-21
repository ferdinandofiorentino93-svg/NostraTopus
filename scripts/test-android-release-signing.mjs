import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const scriptPath = fileURLToPath(new URL("./configure-android-release-signing.mjs", import.meta.url));
const tempRoot = await mkdtemp(path.join(os.tmpdir(), "nostratopus-signing-test-"));

try {
  const appDir = path.join(tempRoot, "android", "app");
  await mkdir(appDir, { recursive: true });
  const keystorePath = path.join(tempRoot, "test-release.jks");
  await writeFile(keystorePath, "test-keystore-placeholder", "utf8");

  const gradlePath = path.join(appDir, "build.gradle");
  await writeFile(gradlePath, `plugins {
    id 'com.android.application'
}

android {
    namespace 'it.nostratopus.app'
    compileSdk 36

    defaultConfig {
        applicationId 'it.nostratopus.app'
    }

    buildTypes {
        release {
            minifyEnabled false
        }
        debug {
        }
    }
}
`, "utf8");

  const result = spawnSync(process.execPath, [scriptPath], {
    cwd: tempRoot,
    encoding: "utf8",
    env: {
      ...process.env,
      ANDROID_KEYSTORE_PATH: keystorePath,
      ANDROID_KEYSTORE_PASSWORD: "test-store-password",
      ANDROID_KEY_ALIAS: "nostratopus",
      ANDROID_KEY_PASSWORD: "test-key-password"
    }
  });

  assert.equal(result.status, 0, result.stderr || result.stdout);
  const updated = await readFile(gradlePath, "utf8");
  const configIndex = updated.indexOf("signingConfigs {");
  const buildTypesIndex = updated.indexOf("buildTypes {");
  const releaseSigningIndex = updated.indexOf("signingConfig signingConfigs.release");

  assert.ok(configIndex >= 0, "signingConfigs block was not added");
  assert.ok(configIndex < buildTypesIndex, "signingConfigs must precede buildTypes");
  assert.ok(releaseSigningIndex > buildTypesIndex, "release build type must reference signingConfigs.release");
  assert.ok(updated.includes('storePassword System.getenv("ANDROID_KEYSTORE_PASSWORD")'));
  assert.ok(!updated.includes("test-store-password"), "password must not be written into Gradle file");

  console.log("Android Release signing configuration test passed.");
} finally {
  await rm(tempRoot, { recursive: true, force: true });
}
