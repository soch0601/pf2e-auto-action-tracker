import { readdirSync, readFileSync } from "fs";
import { join, dirname } from "path";
import { fileURLToPath, pathToFileURL } from "url";

const __dirname = dirname(fileURLToPath(import.meta.url));

function flattenTranslations(obj, prefix = "", out = {}) {
    for (const [key, value] of Object.entries(obj)) {
        const fullKey = prefix ? `${prefix}.${key}` : key;
        if (typeof value === "string") {
            out[fullKey] = value;
        } else if (value && typeof value === "object") {
            flattenTranslations(value, fullKey, out);
        }
    }
    return out;
}

const enJsonPath = join(__dirname, "..", "lang", "en.json");
const enTranslations = flattenTranslations(JSON.parse(readFileSync(enJsonPath, "utf8")));

globalThis.__AAT_TEST_I18N__ = {
    has(key) {
        return Object.prototype.hasOwnProperty.call(enTranslations, key);
    },
    localize(key) {
        return Object.prototype.hasOwnProperty.call(enTranslations, key) ? enTranslations[key] : key;
    },
    format(key, data = {}) {
        const template = this.localize(key);
        return Object.entries(data).reduce(
            (acc, [k, v]) => acc.replace(new RegExp(`\\{${k}\\}`, "g"), String(v ?? "")),
            template
        );
    }
};

const files = readdirSync(__dirname).filter(file => file.endsWith("-test.mjs"));

console.log("Starting Test Suite...");

for (const file of files) {
    console.log(`\n Running ${file}...`);
    try {
        await import(pathToFileURL(join(__dirname, file)).href);
        console.log(`✅ ${file} passed!`);
    } catch (e) {
        console.error(`❌ ${file} failed!`);
        console.error(e);
        process.exit(1);
    }
}

console.log("\n Checking i18n translation keys...");
try {
    await import(pathToFileURL(join(__dirname, "i18n-check.mjs")).href);
} catch (e) {
    console.error("❌ i18n check failed!");
    console.error(e);
    process.exit(1);
}

console.log("\nAll tests passed successfully!");
