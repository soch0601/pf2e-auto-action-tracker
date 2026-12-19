import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = join(__dirname, "..");
const enJsonPath = join(rootDir, "lang", "en.json");
const srcDir = join(rootDir, "src");

const enJson = JSON.parse(readFileSync(enJsonPath, "utf8"));
const definedKeys = new Set(Object.keys(enJson));

function getAllFiles(dir, ext = ".ts") {
    let results = [];
    const list = readdirSync(dir);
    for (const file of list) {
        const filePath = join(dir, file);
        const stat = statSync(filePath);
        if (stat && stat.isDirectory()) {
            results = results.concat(getAllFiles(filePath, ext));
        } else if (file.endsWith(ext)) {
            results.push(filePath);
        }
    }
    return results;
}

const tsFiles = getAllFiles(srcDir);
const usedKeys = new Set();
const missingKeys = [];

// 1. Matches translate("KEY") or translate('KEY') or hasTranslation("KEY")
const tCallRegex = /\b(?:translate|hasTranslation)\(\s*["']([^"']+)["']/g;

// 2. Matches string literals like "PF2E_ACTION_TRACKER.Settings.DebugMode.Name"
const literalRegex = /["'](PF2E_ACTION_TRACKER\.[A-Za-z0-9_.-]+)["']/g;

for (const file of tsFiles) {
    const content = readFileSync(file, "utf8");
    let match;
    while ((match = tCallRegex.exec(content)) !== null) {
        let key = match[1];
        if (!key.startsWith("PF2E_ACTION_TRACKER.")) {
            key = `PF2E_ACTION_TRACKER.${key}`;
        }
        usedKeys.add(key);
        if (!definedKeys.has(key)) {
            missingKeys.push({ file: file.replace(rootDir, ""), key });
        }
    }
    while ((match = literalRegex.exec(content)) !== null) {
        const key = match[1];
        usedKeys.add(key);
        if (!definedKeys.has(key)) {
            missingKeys.push({ file: file.replace(rootDir, ""), key });
        }
    }
}

if (missingKeys.length > 0) {
    console.error("❌ Missing localization keys in lang/en.json:");
    for (const m of missingKeys) {
        console.error(`  - [${m.file}] ${m.key}`);
    }
    process.exit(1);
}

console.log(`✅ All ${usedKeys.size} referenced localization keys are defined in lang/en.json!`);
