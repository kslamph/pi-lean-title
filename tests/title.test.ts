import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, it } from "node:test";
import { loadTitleConfig, saveTitleConfig } from "../src/config.ts";
import { buildTranscript, cleanTitle, countUserPrompts, generateTitle, type SessionEntryLike } from "../src/title.ts";

function tmpAgentDir(): string {
	return fs.mkdtempSync(path.join(os.tmpdir(), "pi-lean-title-"));
}

function user(text: string): SessionEntryLike {
	return { type: "message", message: { role: "user", content: text } };
}

function assistant(text: string): SessionEntryLike {
	return { type: "message", message: { role: "assistant", content: [{ type: "text", text }] } };
}

describe("loadTitleConfig / saveTitleConfig", () => {
	it("defaults to off with afterPrompts 3 when nothing is configured", () => {
		const config = loadTitleConfig(tmpAgentDir());
		assert.equal(config.enabled, false);
		assert.equal(config.model, undefined);
		assert.equal(config.afterPrompts, 3);
	});

	it("expands ~ in PI_CODING_AGENT_DIR the way pi does", () => {
		const home = tmpAgentDir();
		fs.mkdirSync(path.join(home, "agent"));
		fs.writeFileSync(path.join(home, "agent", "settings.json"), JSON.stringify({ title: { model: "p/tilde" } }));
		const saved = { HOME: process.env.HOME, PI_CODING_AGENT_DIR: process.env.PI_CODING_AGENT_DIR };
		process.env.HOME = home;
		process.env.PI_CODING_AGENT_DIR = "~/agent";
		try {
			assert.equal(loadTitleConfig().model, "p/tilde");
		} finally {
			for (const [key, value] of Object.entries(saved)) {
				if (value === undefined) delete process.env[key];
				else process.env[key] = value;
			}
		}
	});

	it("round-trips a saved model and preserves unrelated settings", () => {
		const dir = tmpAgentDir();
		fs.writeFileSync(path.join(dir, "settings.json"), `${JSON.stringify({ theme: "keep-me" }, null, 2)}\n`);
		const saved = saveTitleConfig({ model: "cpa/muse-ember-1.1-free", afterPrompts: 5 }, dir);
		assert.equal(saved.enabled, true);
		assert.equal(saved.model, "cpa/muse-ember-1.1-free");
		assert.equal(saved.afterPrompts, 5);
		const raw = JSON.parse(fs.readFileSync(path.join(dir, "settings.json"), "utf8")) as Record<string, unknown>;
		assert.equal(raw.theme, "keep-me");
	});

	it("clamps afterPrompts to 1-10 and falls back to 3 for non-numbers", () => {
		const dir = tmpAgentDir();
		const write = (afterPrompts: unknown) =>
			fs.writeFileSync(path.join(dir, "settings.json"), JSON.stringify({ title: { model: "p/m", afterPrompts } }));
		write(99);
		assert.equal(loadTitleConfig(dir).afterPrompts, 10);
		write(0);
		assert.equal(loadTitleConfig(dir).afterPrompts, 1);
		write("soon");
		assert.equal(loadTitleConfig(dir).afterPrompts, 3);
	});

	it("keeps the mode of an existing settings file", () => {
		const dir = tmpAgentDir();
		const file = path.join(dir, "settings.json");
		fs.writeFileSync(file, "{}");
		for (const mode of [0o600, 0o666]) {
			fs.chmodSync(file, mode);
			saveTitleConfig({ model: "p/m" }, dir);
			assert.equal(fs.statSync(file).mode & 0o777, mode);
		}
	});

	it("writes through a symlinked settings file", () => {
		const dir = tmpAgentDir();
		const target = path.join(tmpAgentDir(), "real.json");
		const link = path.join(dir, "settings.json");
		fs.writeFileSync(target, "{}");
		fs.symlinkSync(target, link);
		saveTitleConfig({ model: "p/m" }, dir);
		assert.equal(fs.lstatSync(link).isSymbolicLink(), true);
		assert.equal(JSON.parse(fs.readFileSync(target, "utf8")).title.model, "p/m");
	});

	it("deleting the model disables the feature", () => {
		const dir = tmpAgentDir();
		saveTitleConfig({ model: "p/m" }, dir);
		assert.equal(loadTitleConfig(dir).enabled, true);
		saveTitleConfig({ model: undefined }, dir);
		assert.equal(loadTitleConfig(dir).enabled, false);
	});

	it("reads a :thinking suffix from the model spec", () => {
		const dir = tmpAgentDir();
		fs.writeFileSync(path.join(dir, "settings.json"), JSON.stringify({ title: { model: "p/m:low" } }));
		assert.equal(loadTitleConfig(dir).thinking, "low");
	});
});

describe("cleanTitle", () => {
	it("strips quotes, fences, labels and trailing punctuation", () => {
		assert.equal(cleanTitle('"Fix the login redirect loop."'), "Fix the login redirect loop");
		assert.equal(cleanTitle("Title: Refactor auth module"), "Refactor auth module");
		assert.equal(cleanTitle("```\nDeploy staging fix\n```"), "Deploy staging fix");
		assert.equal(cleanTitle("First line\nSecond line"), "First line");
	});

	it("returns undefined for empty replies and truncates long titles", () => {
		assert.equal(cleanTitle("   \n  "), undefined);
		assert.equal(cleanTitle('""'), undefined);
		const long = cleanTitle("word ".repeat(40));
		assert.ok(long && [...long].length <= 80);
	});
});

describe("cleanTitle model reply variants", () => {
	it("strips think blocks, bold markers and CJK wrappers", () => {
		assert.equal(cleanTitle("**Title:** Fix login"), "Fix login");
		assert.equal(cleanTitle("**Fix login**"), "Fix login");
		assert.equal(cleanTitle("Title-case headings fix"), "Title-case headings fix");
		assert.equal(cleanTitle("<think>\nhmm\n</think>\nFix login"), "Fix login");
		assert.equal(cleanTitle("<think>never closed"), undefined);
		assert.equal(cleanTitle("“修复登录跳转”。"), "修复登录跳转");
		assert.equal(cleanTitle("标题：「修复登录跳转」"), "修复登录跳转");
	});
});

describe("cleanTitle control characters", () => {
	it("strips C0 and C1 characters", () => {
		assert.equal(cleanTitle("Fix\x1b]0;pwned\x07login"), "Fix ]0;pwned login");
		assert.equal(cleanTitle("Fix\tlogin\u009b"), "Fix login");
	});
});

describe("buildTranscript budget", () => {
	it("keeps the first prompt and user messages ahead of assistant text, on message boundaries", () => {
		const entries = [user("original goal")];
		for (let i = 0; i < 60; i++) entries.push(assistant("x".repeat(900)), user(`follow-up ${i}`));
		const lines = buildTranscript(entries).split("\n");
		assert.equal(lines[0], "User: original goal");
		assert.equal(lines.filter((l) => l.startsWith("User: ")).length, 61);
		assert.ok(lines.every((l) => /^(User|Assistant): /.test(l)));
		assert.ok(lines.join("\n").length <= 6000);
	});

	it("reduces a skill block to the command and its arguments", () => {
		const block = `<skill name="ship" location="/s/SKILL.md">\n${"body ".repeat(500)}\n</skill>`;
		assert.equal(buildTranscript([user(`${block}\n\nfix the login loop`)]), "User: /skill:ship fix the login loop");
		assert.equal(buildTranscript([user(block)]), "User: /skill:ship");
	});
});

describe("countUserPrompts / buildTranscript", () => {
	it("counts only non-empty user messages", () => {
		const entries: SessionEntryLike[] = [
			user("one"),
			assistant("reply"),
			{ type: "message", message: { role: "toolResult", content: "x" } },
			user("  "),
			user("two"),
		];
		assert.equal(countUserPrompts(entries), 2);
	});

	it("builds a User/Assistant transcript and skips other roles", () => {
		const entries: SessionEntryLike[] = [
			user("fix   the\nbug"),
			{ type: "message", message: { role: "toolResult", content: "noisy" } },
			assistant("done"),
			{ type: "session_info", message: undefined },
		];
		assert.equal(buildTranscript(entries), "User: fix the bug\nAssistant: done");
	});
});

describe("generateTitle", () => {
	const fakeModel = { provider: "cpa", id: "muse-ember-1.1-free", maxTokens: 8192 };

	it("calls streamSimple on the configured model and cleans the reply", async () => {
		let seenReasoning: unknown;
		let seenMaxTokens: unknown;
		const ctx = {
			modelRegistry: {
				find: () => fakeModel,
				getAll: () => [fakeModel],
				streamSimple: (_model: unknown, _context: unknown, options: { reasoning?: unknown; maxTokens?: unknown }) => {
					seenReasoning = options.reasoning;
					seenMaxTokens = options.maxTokens;
					return {
						result: async () => ({
							stopReason: "stop",
							content: [{ type: "text", text: '"Fix the login redirect loop."' }],
						}),
					};
				},
			},
		};
		const title = await generateTitle(ctx as never, { model: "cpa/muse-ember-1.1-free", afterPrompts: 3, enabled: true }, "User: fix it");
		assert.equal(title, "Fix the login redirect loop");
		assert.equal(seenReasoning, undefined); // "off" is passed by omitting reasoning
		assert.equal(seenMaxTokens, 512);
	});

	it("throws when the configured model cannot be resolved", async () => {
		const ctx = { modelRegistry: { find: () => undefined, getAll: () => [] } };
		await assert.rejects(
			generateTitle(ctx as never, { model: "nope/missing", afterPrompts: 3, enabled: true }, "User: hi"),
			/model not found: nope\/missing/,
		);
	});

	it("rejects a reply cut off at the token limit", async () => {
		const ctx = {
			modelRegistry: {
				find: () => fakeModel,
				getAll: () => [fakeModel],
				streamSimple: () => ({
					result: async () => ({ stopReason: "length", content: [{ type: "text", text: "Fix the log" }] }),
				}),
			},
		};
		await assert.rejects(
			generateTitle(ctx as never, { model: "cpa/muse-ember-1.1-free", afterPrompts: 3, enabled: true }, "User: hi"),
			/cut off/,
		);
	});

	it("propagates provider errors", async () => {
		const ctx = {
			modelRegistry: {
				find: () => fakeModel,
				getAll: () => [fakeModel],
				streamSimple: () => ({
					result: async () => ({ stopReason: "error", errorMessage: "boom", content: [] }),
				}),
			},
		};
		await assert.rejects(
			generateTitle(ctx as never, { model: "cpa/muse-ember-1.1-free", afterPrompts: 3, enabled: true }, "User: hi"),
			/boom/,
		);
	});
});
