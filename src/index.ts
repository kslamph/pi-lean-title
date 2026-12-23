import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { loadTitleConfig } from "./config.ts";
import { buildTranscript, countUserPrompts, generateTitle } from "./title.ts";
import { openTitleConfigTui } from "./tui.ts";

/** Automatic LLM calls per session: the first, plus one retry on a later settle if it failed. */
const MAX_AUTO_ATTEMPTS = 2;

// pi re-evaluates extension modules on reload and session switches, so "once per process" lives on globalThis.
const SETTINGS_WARNED = Symbol.for("pi-lean-title.settingsErrorWarned");
const processState = globalThis as { [SETTINGS_WARNED]?: boolean };

interface AttemptResult {
	title?: string;
	/** The reason is an unreadable settings.json rather than a failed generation. */
	settingsError?: boolean;
	/** User-facing reason when no title was set; prefixed "failed:" for generation errors worth surfacing. */
	reason?: string;
}

export default function (pi: ExtensionAPI) {
	// Per session id: automatic LLM calls made, and whether one is still running.
	const attempts = new Map<string, number>();
	const inFlight = new Set<string>();

	function notify(ctx: ExtensionContext, message: string, level: "info" | "warning"): void {
		try {
			ctx.ui.notify(message, level);
		} catch {
			// Notification is best-effort (e.g. print mode); never fail generation over it.
		}
	}

	async function attempt(ctx: ExtensionContext, force: boolean): Promise<AttemptResult> {
		if (pi.getSessionName()) return { reason: "already named" };

		const config = loadTitleConfig();
		if (config.settingsError) return { reason: `failed:${config.settingsError}`, settingsError: true };
		if (!config.model) return { reason: "no model configured" };
		if (!config.enabled) return { reason: "disabled" };

		const entries = ctx.sessionManager.getBranch();
		if (!force && countUserPrompts(entries) < config.afterPrompts) return { reason: "waiting for more prompts" };

		const sessionId = ctx.sessionManager.getSessionId();
		const made = attempts.get(sessionId) ?? 0;
		if (!force && (inFlight.has(sessionId) || made >= MAX_AUTO_ATTEMPTS)) return { reason: "already attempted" };

		const transcript = buildTranscript(entries);
		if (!transcript) return { reason: "no conversation yet" };

		if (!force) attempts.set(sessionId, made + 1);
		inFlight.add(sessionId);
		try {
			const title = await generateTitle(ctx, config, transcript);
			// The session may have been named (e.g. /name) while the model was working.
			if (pi.getSessionName()) return { reason: "already named" };
			pi.setSessionName(title);
			return { title };
		} catch (err) {
			return { reason: `failed:${err instanceof Error ? err.message : String(err)}` };
		} finally {
			inFlight.delete(sessionId);
		}
	}

	async function autoTitle(ctx: ExtensionContext): Promise<void> {
		const result = await attempt(ctx, false);
		if (result.settingsError) {
			// Every run would hit the same broken file; /title now still reports it each time.
			if (processState[SETTINGS_WARNED]) return;
			processState[SETTINGS_WARNED] = true;
		}
		if (result.title) notify(ctx, `♪ title -> ${result.title}`, "info");
		else if (result.reason?.startsWith("failed:")) notify(ctx, `pi-lean-title: ${result.reason.slice("failed:".length)}`, "warning");
	}

	/** Auto path: after a run settles, name the session once it reaches the configured prompt count. */
	pi.on("agent_settled", async (_event, ctx) => {
		// pi holds new prompts until this handler returns, so only wait when there is no UI (print mode would exit first).
		const wait = !ctx.hasUI;
		const run = autoTitle(ctx).catch(() => {
			// The session was replaced or reloaded mid-call; there is nothing left to name.
		});
		if (wait) await run;
	});

	async function generateNowNotify(ctx: ExtensionContext): Promise<void> {
		const result = await attempt(ctx, true);
		if (result.title) {
			notify(ctx, `♪ title -> ${result.title}`, "info");
		} else if (result.reason === "no model configured") {
			notify(ctx, "pi-lean-title: no model configured — run /title to pick one.", "warning");
		} else if (result.reason === "disabled") {
			notify(ctx, 'pi-lean-title: disabled ("enabled": false) — run /title and pick a model to turn it on.', "warning");
		} else if (result.reason === "already named") {
			notify(ctx, `pi-lean-title: session already named "${pi.getSessionName()}" (use /name to change it).`, "info");
		} else if (result.reason === "no conversation yet") {
			notify(ctx, "pi-lean-title: no conversation yet — send a prompt first.", "warning");
		} else if (result.reason?.startsWith("failed:")) {
			notify(ctx, `pi-lean-title: ${result.reason.slice("failed:".length)}`, "warning");
		}
	}

	pi.registerCommand("title", {
		description: "Configure pi-lean-title: title model + prompt-count trigger (no args opens the config TUI; \"now\" generates immediately)",
		handler: async (args, ctx) => {
			const trimmed = args.trim();
			if (trimmed === "now") {
				await generateNowNotify(ctx);
			} else if (trimmed) {
				ctx.ui.notify('Usage: /title (config TUI) or /title now (generate from the conversation so far).', "warning");
			} else {
				await openTitleConfigTui(ctx, undefined, generateNowNotify);
			}
		},
	});
}
