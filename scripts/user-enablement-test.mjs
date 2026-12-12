import assert from "node:assert/strict";
import { SCOPE } from "../src/globals.ts";
import { SettingsManager } from "../src/SettingsManager.ts";
import { SocketReceiver } from "../src/sockets/SocketReceiver.ts";
import { ActionHistoryApp } from "../src/ui/ActionHistoryApp.ts";

const mockSettings = new Map();
const usersById = new Map([
    ["player1", { id: "player1", role: 1, isGM: false }],
    ["trusted1", { id: "trusted1", role: 2, isGM: false }],
    ["assistant1", { id: "assistant1", role: 3, isGM: true }],
    ["gm1", { id: "gm1", role: 4, isGM: true }]
]);

let createdMessages = [];
let warnedMessages = [];

globalThis.game = {
    user: usersById.get("player1"),
    users: {
        get: (id) => usersById.get(id),
        filter: (fn) => Array.from(usersById.values()).filter((u) => fn(u))
    },
    settings: {
        get: (scope, key) => mockSettings.get(`${scope}.${key}`),
        set: async (scope, key, value) => {
            mockSettings.set(`${scope}.${key}`, value);
            return value;
        },
        settings: {
            has: (id) => mockSettings.has(id)
        }
    }
};

globalThis.ui = {
    notifications: {
        warn: (msg) => warnedMessages.push(msg)
    }
};

globalThis.ChatMessage = {
    create: async (data) => {
        createdMessages.push(data);
        return data;
    }
};

// 1. Role eligibility matrix (string choice values as stored by Foundry String setting)
mockSettings.set(`${SCOPE}.enabledRoleLevel`, "1");
mockSettings.set(`${SCOPE}.enableForClient`, true);
for (const u of usersById.values()) {
    assert.equal(SettingsManager.isUserRoleEligible(u), true, `Role ${u.role} should be eligible when minRole="1"`);
}

mockSettings.set(`${SCOPE}.enabledRoleLevel`, 2);
assert.equal(SettingsManager.isUserRoleEligible(usersById.get("player1")), false);
assert.equal(SettingsManager.isUserRoleEligible(usersById.get("trusted1")), true);
assert.equal(SettingsManager.isUserRoleEligible(usersById.get("assistant1")), true);
assert.equal(SettingsManager.isUserRoleEligible(usersById.get("gm1")), true);

mockSettings.set(`${SCOPE}.enabledRoleLevel`, 3);
assert.equal(SettingsManager.isUserRoleEligible(usersById.get("player1")), false);
assert.equal(SettingsManager.isUserRoleEligible(usersById.get("trusted1")), false);
assert.equal(SettingsManager.isUserRoleEligible(usersById.get("assistant1")), true);
assert.equal(SettingsManager.isUserRoleEligible(usersById.get("gm1")), true);

mockSettings.set(`${SCOPE}.enabledRoleLevel`, 4);
assert.equal(SettingsManager.isUserRoleEligible(usersById.get("player1")), false);
assert.equal(SettingsManager.isUserRoleEligible(usersById.get("trusted1")), false);
assert.equal(SettingsManager.isUserRoleEligible(usersById.get("assistant1")), false);
assert.equal(SettingsManager.isUserRoleEligible(usersById.get("gm1")), true);

// 2. Client opt-out + role override
mockSettings.set(`${SCOPE}.enabledRoleLevel`, 1);
mockSettings.set(`${SCOPE}.enableForClient`, false);
globalThis.game.user = usersById.get("player1");
assert.equal(SettingsManager.isTrackerEnabledForUser(), false, "Client opt-out should disable for current user");

mockSettings.set(`${SCOPE}.enabledRoleLevel`, 3);
mockSettings.set(`${SCOPE}.enableForClient`, true);
globalThis.game.user = usersById.get("trusted1");
assert.equal(SettingsManager.isTrackerEnabledForUser(), false, "Role below minRole should disable even if enableForClient=true");

globalThis.game.user = usersById.get("assistant1");
assert.equal(SettingsManager.isTrackerEnabledForUser(), true, "Assistant GM should be enabled when minRole=3 and enableForClient=true");

// 3. filterEligibleWhisperUserIds
mockSettings.set(`${SCOPE}.enabledRoleLevel`, 3);
mockSettings.set(`${SCOPE}.enableForClient`, false);
globalThis.game.user = usersById.get("gm1");
const filtered = SettingsManager.filterEligibleWhisperUserIds(["player1", "trusted1", "assistant1", "gm1"]);
assert.deepEqual(filtered, ["assistant1"], "Should exclude roles < 3 and current user who opted out");

// 4. SocketReceiver.handleSocketWhisper suppression
createdMessages = [];
warnedMessages = [];
mockSettings.set(`${SCOPE}.enabledRoleLevel`, 1);
mockSettings.set(`${SCOPE}.enableForClient`, false);
mockSettings.set(`${SCOPE}.whisperOverspend`, true);
globalThis.game.user = usersById.get("player1");

await SocketReceiver.handleSocketWhisper({
    targetPlayerIds: ["player1"],
    header: "Economy Alert",
    message: "Test overspend",
    setting: "whisperOverspend"
});
assert.equal(createdMessages.length, 0, "Should not create whisper ChatMessage when disabled for user");
assert.equal(warnedMessages.length, 0, "Should not trigger notifyWarn when disabled for user");

// Re-enable for user and verify whisper goes through
mockSettings.set(`${SCOPE}.enableForClient`, true);
await SocketReceiver.handleSocketWhisper({
    targetPlayerIds: ["player1"],
    header: "Economy Alert",
    message: "Test overspend",
    setting: "whisperOverspend"
});
assert.equal(createdMessages.length, 1, "Should create whisper ChatMessage when enabled for user");
assert.equal(warnedMessages.length, 1, "Should trigger notifyWarn when enabled for user");

// 5. ActionHistoryApp.openForCombatant suppression
mockSettings.set(`${SCOPE}.enableForClient`, false);
const opened = await ActionHistoryApp.openForCombatant({ id: "c1" });
assert.equal(opened, null, "ActionHistoryApp.openForCombatant should return null when disabled for user");

console.log("All user enablement tests passed!");
