import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, it } from "node:test";
import { loadTitleConfig, saveTitleConfig } from "../src/config.ts";
import { formatTitleSettingsRows, openTitleConfigTui } from "../src/tui.ts";

function tmpAgentDir(): string {
	return fs.mkdtempSync(path.join(os.tmpdir(), "pi-lean-title-tui-"));
}

interface FakeUi {
	ctx: never;
	notices: string[];
}

function fakeCtx(agentDir: string, customValues: unknown[], inputValues: unknown[]): FakeUi {
	const notices: string[] = [];
	const fakeModel = { provider: "cpa", id: "muse-ember-1.1-free", maxTokens: 8192 };
	const ctx = {
		hasUI: true,
		cwd: agentDir,
		scopedModels: [],
		modelRegistry: {
			getAvailable: () => [fakeModel],
			getAll: () => [fakeModel],
			find: () => fakeModel,
		},
		ui: {
			notify: (message: string) => notices.push(message),
			custom: async () => customValues.shift(),
			input: async () => inputValues.shift(),
			select: async () => undefined,
		},
	};
	return { ctx: ctx as never, notices };
}

describe("formatTitleSettingsRows", () => {
	it("shows off state and defaults when no model is configured", () => {
		const rows = formatTitleSettingsRows({ afterPrompts: 3, enabled: false });
		assert.match(rows[0]!.label, /\(off — no model configured\)/);
		assert.match(rows[1]!.label, /Generate after: 3 user prompt\(s\)/);
	});

	it("surfaces a settings error in the model row", () => {
		const rows = formatTitleSettingsRows({ afterPrompts: 3, enabled: false, settingsError: "settings.json is not valid JSON" });
		assert.match(rows[0]!.label, /unreadable/);
		assert.equal(rows[0]!.tip, "settings.json is not valid JSON");
	});

	it("shows the configured model", () => {
		const rows = formatTitleSettingsRows({ model: "cpa/muse-ember-1.1-free", afterPrompts: 1, enabled: true });
		assert.match(rows[0]!.label, /cpa\/muse-ember-1\.1-free/);
		assert.match(rows[1]!.label, /Generate after: 1 user prompt\(s\)/);
	});
});

describe("openTitleConfigTui", () => {
	it("picking a model saves it and enables titles", async () => {
		const dir = tmpAgentDir();
		const { ctx, notices } = fakeCtx(dir, ["model", "cpa/muse-ember-1.1-free", undefined], []);
		await openTitleConfigTui(ctx, dir, async () => {});
		assert.equal(loadTitleConfig(dir).model, "cpa/muse-ember-1.1-free");
		assert.equal(loadTitleConfig(dir).enabled, true);
		assert.ok(notices.some((n) => n.includes("♪ updated -> cpa/muse-ember-1.1-free")));
	});

	it("picking off removes the model", async () => {
		const dir = tmpAgentDir();
		saveTitleConfig({ model: "cpa/muse-ember-1.1-free" }, dir);
		const { ctx, notices } = fakeCtx(dir, ["model", "(off — no model configured)", undefined], []);
		await openTitleConfigTui(ctx, dir, async () => {});
		assert.equal(loadTitleConfig(dir).enabled, false);
		assert.ok(notices.some((n) => n.includes("title off")));
	});

	it("rejects out-of-range prompt counts, then saves a valid one", async () => {
		const dir = tmpAgentDir();
		const { ctx, notices } = fakeCtx(dir, ["after", "after", undefined], ["99", "4"]);
		await openTitleConfigTui(ctx, dir, async () => {});
		assert.equal(loadTitleConfig(dir).afterPrompts, 4);
		assert.ok(notices.some((n) => n.includes("Invalid prompt count 99")));
	});

	it("invokes the generate-now callback", async () => {
		const dir = tmpAgentDir();
		const { ctx } = fakeCtx(dir, ["now", undefined], []);
		let called = false;
		await openTitleConfigTui(ctx, dir, async () => {
			called = true;
		});
		assert.equal(called, true);
	});
});
