import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, it } from "node:test";
import extension from "../src/index.ts";

type Reply = { stopReason: string; errorMessage?: string; content: { type: "text"; text: string }[] };

const ok: Reply = { stopReason: "stop", content: [{ type: "text", text: "Fix login" }] };
const boom: Reply = { stopReason: "error", errorMessage: "boom", content: [] };
const tick = () => new Promise((resolve) => setImmediate(resolve));

function setup(title: Record<string, unknown>, reply: () => Promise<Reply>, hasUI = true) {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pi-lean-title-"));
	fs.writeFileSync(path.join(dir, "settings.json"), JSON.stringify({ title }));
	process.env.PI_CODING_AGENT_DIR = dir;

	const state = { name: undefined as string | undefined, calls: 0 };
	const notices: string[] = [];
	let settled: (event: unknown, ctx: unknown) => Promise<void>;
	let command: (args: string, ctx: unknown) => Promise<void>;
	const pi = {
		on: (_event: string, handler: typeof settled) => {
			settled = handler;
		},
		registerCommand: (_name: string, options: { handler: typeof command }) => {
			command = options.handler;
		},
		getSessionName: () => state.name,
		setSessionName: (name: string) => {
			state.name = name;
		},
	} as never;
	extension(pi);

	const model = { provider: "p", id: "m", maxTokens: 8192 };
	const ctx = {
		hasUI,
		ui: { notify: (message: string) => notices.push(message) },
		sessionManager: {
			getSessionId: () => "s1",
			getBranch: () => [{ type: "message", message: { role: "user", content: "fix it" } }],
		},
		modelRegistry: {
			find: () => model,
			getAll: () => [model],
			streamSimple: () => {
				state.calls++;
				return { result: reply };
			},
		},
	};
	return {
		dir,
		state,
		notices,
		settle: () => settled({}, ctx),
		now: () => command("now", ctx),
		reload: () => extension(pi),
	};
}

const config = { model: "p/m", afterPrompts: 1 };

describe("agent_settled auto title", () => {
	it("returns before the model replies and keeps a name set in the meantime", async () => {
		let finish!: (reply: Reply) => void;
		const { state, settle } = setup(config, () => new Promise((resolve) => (finish = resolve)));
		await settle();
		await settle(); // still in flight: no second call
		assert.equal(state.calls, 1);
		state.name = "mine";
		finish(ok);
		await tick();
		assert.equal(state.name, "mine");
	});

	it("waits for the title without a UI", async () => {
		const { state, settle } = setup(config, async () => ok, false);
		await settle();
		assert.equal(state.name, "Fix login");
	});

	it("retries a failed call once", async () => {
		const { state, settle } = setup(config, async () => boom, false);
		await settle();
		await settle();
		await settle();
		assert.equal(state.calls, 2);
	});

	it("warns about broken settings once per process, and again for /title now", async () => {
		const { dir, notices, settle, now, reload } = setup(config, async () => ok, false);
		fs.writeFileSync(path.join(dir, "settings.json"), '{"title":{},}');
		await settle();
		await settle();
		reload();
		await settle();
		assert.equal(notices.length, 1);
		assert.match(notices[0]!, /is not valid JSON/);
		await now();
		assert.equal(notices.length, 2);
	});

	it("makes no call when disabled", async () => {
		const { state, settle } = setup({ ...config, enabled: false }, async () => ok, false);
		await settle();
		assert.equal(state.calls, 0);
	});
});
