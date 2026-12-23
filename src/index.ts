import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { loadTitleConfig } from "./config.ts";
import { buildTranscript, countUserPrompts, generateTitle } from "./title.ts";
import { openTitleConfigTui } from "./tui.ts";

interface AttemptResult {
	title?: string;
	/** User-facing reason when no title was set; prefixed "failed:" for generation errors worth surfacing. */
	reason?: string;
}

export default function (pi: ExtensionAPI) {
	// Session ids for which an LLM title call was already made (auto path never retries within a session).
	const attempted = new Set<string>();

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
		if (config.settingsError) return { reason: `failed:${config.settingsError}` };
		if (!config.model) return { reason: "no model configured" };

		const entries = ctx.sessionManager.getEntries();
		if (!force && countUserPrompts(entries) < config.afterPrompts) return { reason: "waiting for more prompts" };

		const sessionId = ctx.sessionManager.getSessionId();
		if (!force && attempted.has(sessionId)) return { reason: "already attempted" };
		attempted.add(sessionId);

		const transcript = buildTranscript(entries);
		if (!transcript) return { reason: "no conversation yet" };

		try {
			const title = await generateTitle(ctx, config, transcript);
			pi.setSessionName(title);
			return { title };
		} catch (err) {
			return { reason: `failed:${err instanceof Error ? err.message : String(err)}` };
		}
	}

	/** Auto path: after a run settles, name the session once it reaches the configured prompt count. */
	pi.on("agent_settled", async (_event, ctx) => {
		const result = await attempt(ctx, false);
		if (result.title) notify(ctx, `♪ title -> ${result.title}`, "info");
		else if (result.reason?.startsWith("failed:")) notify(ctx, `pi-lean-title: ${result.reason.slice("failed:".length)}`, "warning");
	});

	async function generateNowNotify(ctx: ExtensionContext): Promise<void> {
		const result = await attempt(ctx, true);
		if (result.title) {
			notify(ctx, `♪ title -> ${result.title}`, "info");
		} else if (result.reason === "no model configured") {
			notify(ctx, "pi-lean-title: no model configured — run /title to pick one.", "warning");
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
