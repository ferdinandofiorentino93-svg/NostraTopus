import { access, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

const required = [
  "ANDROID_KEYSTORE_PATH",
  "ANDROID_KEYSTORE_PASSWORD",
  "ANDROID_KEY_ALIAS",
  "ANDROID_KEY_PASSWORD"
];

for (const name of required) {
  if (!process.env[name]) {
    throw new Error(`Variabile di firma mancante: ${name}`);
  }
}

const keystorePath = path.resolve(process.env.ANDROID_KEYSTORE_PATH);
await access(keystorePath);

const gradlePath = path.resolve("android/app/build.gradle");
let gradle = await readFile(gradlePath, "utf8");

const defaultConfigMatch = /\\bdefaultConfig\\s*\\{/.exec(gradle);
if (!defaultConfigMatch) {
  throw new Error("Blocco defaultConfig { } non trovato nel progetto Android generato.");
}
const defaultConfigOpenBrace = gradle.indexOf("{", defaultConfigMatch.index);
let defaultConfigDepth = 1;
let defaultConfigCloseBrace = -1;
for (let index = defaultConfigOpenBrace + 1; index < gradle.length; index++) {
  if (gradle[index] === "{") defaultConfigDepth++;
  if (gradle[index] === "}") {
    defaultConfigDepth--;
    if (defaultConfigDepth === 0) {
      defaultConfigCloseBrace = index;
      break;
    }
  }
}
if (defaultConfigCloseBrace < 0) {
  throw new Error("Blocco defaultConfig { } non bilanciato.");
}
let defaultConfig = gradle.slice(defaultConfigOpenBrace + 1, defaultConfigCloseBrace);
if (/\\bversionCode\\s+\\d+/.test(defaultConfig)) {
  defaultConfig = defaultConfig.replace(/\\bversionCode\\s+\\d+/, "versionCode 2");
} else {
  defaultConfig = "\\n        versionCode 2" + defaultConfig;
}
if (/\\bversionName\\s+["'][^"']*["']/.test(defaultConfig)) {
  defaultConfig = defaultConfig.replace(/\\bversionName\\s+["'][^"']*["']/, 'versionName "1.0.1"');
} else {
  defaultConfig += '\\n        versionName "1.0.1"\\n    ';
}
gradle = gradle.slice(0, defaultConfigOpenBrace + 1)
  + defaultConfig
  + gradle.slice(defaultConfigCloseBrace);

if (!/\bandroid\s*\{/.test(gradle)) {
  throw new Error("Blocco android { } non trovato in android/app/build.gradle.");
}
if (!/\bbuildTypes\s*\{/.test(gradle)) {
  throw new Error("Blocco buildTypes { } non trovato nel progetto Android generato.");
}
if (/signingConfigs\s*\{/.test(gradle)) {
  throw new Error("Il progetto generato contiene già signingConfigs: controllo manuale richiesto per evitare firme duplicate.");
}

const signingConfig = `
    signingConfigs {
        release {
            storeFile file(System.getenv("ANDROID_KEYSTORE_PATH"))
            storePassword System.getenv("ANDROID_KEYSTORE_PASSWORD")
            keyAlias System.getenv("ANDROID_KEY_ALIAS")
            keyPassword System.getenv("ANDROID_KEY_PASSWORD")
        }
    }
`;

gradle = gradle.replace(/(\bandroid\s*\{)/, `$1${signingConfig}`);

const buildTypesMatch = /\bbuildTypes\s*\{/.exec(gradle);
const releaseMatch = /\brelease\s*\{/.exec(gradle.slice(buildTypesMatch.index));
if (!releaseMatch) {
  throw new Error("Build type release { } non trovato.");
}

const releaseOpenBrace = buildTypesMatch.index + releaseMatch.index + releaseMatch[0].lastIndexOf("{");
const insertAt = releaseOpenBrace + 1;
gradle = gradle.slice(0, insertAt)
  + "\n            signingConfig signingConfigs.release"
  + gradle.slice(insertAt);

await writeFile(gradlePath, gradle, "utf8");
console.log("Configurazione Release firmata applicata. La chiave privata e le password restano fuori dal repository.");
