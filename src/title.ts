import { getSupportedThinkingLevels, type Model } from "@earendil-works/pi-ai";
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { parseModelSpec } from "./config.ts";
import type { TitleConfig } from "./types.ts";

export const TITLE_SYSTEM_PROMPT =
	"You name coding-agent sessions. Reply with ONLY a short session title for the terminal tab: " +
	"at most 8 words, plain text, no quotes, no markdown, no trailing punctuation, no explanation. " +
	"Say what the user is working on, e.g. \"Fix login redirect loop\".";

const TITLE_TIMEOUT_MS = 60_000;
const TITLE_MAX_TOKENS = 512;
const TRANSCRIPT_MAX_CHARS = 6000;
const PER_MESSAGE_MAX_CHARS = 1000;
const TITLE_MAX_CHARS = 80;

/** Minimal structural view of a session entry (compatible with pi's SessionEntry). */
export interface SessionEntryLike {
	type?: string;
	message?: { role?: string; content?: unknown };
}

function messageText(content: unknown): string {
	if (typeof content === "string") return content;
	if (!Array.isArray(content)) return "";
	const parts: string[] = [];
	for (const part of content as unknown[]) {
		if (part && typeof part === "object" && (part as { type?: unknown }).type === "text" && typeof (part as { text?: unknown }).text === "string") {
			parts.push((part as { text: string }).text);
		}
	}
	return parts.join("\n");
}

function oneLineTruncated(text: string, maxChars: number): string {
	const flat = text.replace(/\s+/g, " ").trim();
	const chars = [...flat];
	return chars.length > maxChars ? `${chars.slice(0, maxChars).join("").trimEnd()}…` : flat;
}

/** Count real user prompts in the session (survives reload/resume, unlike an in-memory counter). */
export function countUserPrompts(entries: readonly SessionEntryLike[]): number {
	let count = 0;
	for (const entry of entries) {
		if (entry.type === "message" && entry.message?.role === "user" && messageText(entry.message.content).trim()) count++;
	}
	return count;
}

/** Compact User/Assistant transcript for the title model; most recent tail wins when over budget. */
export function buildTranscript(entries: readonly SessionEntryLike[]): string {
	const lines: string[] = [];
	for (const entry of entries) {
		if (entry.type !== "message" || !entry.message) continue;
		const role = entry.message.role;
		if (role !== "user" && role !== "assistant") continue;
		const text = messageText(entry.message.content).trim();
		if (!text) continue;
		lines.push(`${role === "user" ? "User" : "Assistant"}: ${oneLineTruncated(text, PER_MESSAGE_MAX_CHARS)}`);
	}
	const joined = lines.join("\n");
	if ([...joined].length <= TRANSCRIPT_MAX_CHARS) return joined;
	return [...joined].slice(-TRANSCRIPT_MAX_CHARS).join("");
}

/** Normalize a raw model reply into a session title; undefined when nothing usable remains. */
export function cleanTitle(raw: string): string | undefined {
	const withoutFence = raw.replace(/```[a-z]*\n?/gi, " ");
	const line = withoutFence
		.split("\n")
		.map((s) => s.trim())
		.find(Boolean);
	if (!line) return undefined;
	let title = line.replace(/^title\s*[:\-–—]\s*/i, "").replace(/^[#>\-*•]\s*/, "").trim();
	if (
		title.length >= 2 &&
		((title.startsWith('"') && title.endsWith('"')) ||
			(title.startsWith("'") && title.endsWith("'")) ||
			(title.startsWith("`") && title.endsWith("`")))
	) {
		title = title.slice(1, -1).trim();
	}
	title = title.replace(/\s+/g, " ").trim().replace(/[.!?]+$/, "").trim();
	if (!title) return undefined;
	return oneLineTruncated(title, TITLE_MAX_CHARS);
}

/** Resolve a configured model spec (`provider/model[:thinking]` or bare model id) to a chat model. */
export function resolveTitleModel(
	ctx: Pick<ExtensionContext, "modelRegistry">,
	modelSpec: string | undefined,
): Model<any> | undefined {
	const parsed = parseModelSpec(modelSpec);
	if (!parsed.modelId) return undefined;
	if (parsed.provider) {
		const exact = ctx.modelRegistry.find(parsed.provider, parsed.modelId);
		if (exact) return exact;
		return ctx.modelRegistry
			.getAll()
			.find((m) => m.provider === parsed.provider && m.id === parsed.modelId && "maxTokens" in m);
	}
	return ctx.modelRegistry.getAll().find((m) => m.id === parsed.modelId && "maxTokens" in m);
}

/**
 * One small LLM call: configured model + transcript -> cleaned title.
 * Throws with a user-facing message on any failure (no model, provider error, empty reply).
 */
export async function generateTitle(
	ctx: Pick<ExtensionContext, "modelRegistry">,
	config: TitleConfig,
	transcript: string,
): Promise<string> {
	const model = resolveTitleModel(ctx, config.model);
	if (!model) throw new Error(`title model not found: ${config.model ?? "(none configured)"}`);

	const requested = config.thinking ?? parseModelSpec(config.model).thinking ?? "off";
	const supported = getSupportedThinkingLevels(model);
	const reasoning = supported.includes(requested) ? requested : (supported[0] ?? "off");

	const abort = new AbortController();
	const timer = setTimeout(() => abort.abort(), TITLE_TIMEOUT_MS);
	try {
		const stream = ctx.modelRegistry.streamSimple(
			model,
			{
				systemPrompt: TITLE_SYSTEM_PROMPT,
				messages: [{ role: "user", content: transcript, timestamp: Date.now() }],
			},
			// pi-ai's reasoning option excludes "off"; omitting it is the off/default behavior.
			{ reasoning: reasoning === "off" ? undefined : reasoning, maxTokens: TITLE_MAX_TOKENS, signal: abort.signal },
		);
		const message = await stream.result();
		if (message.stopReason === "error" || message.stopReason === "aborted") {
			throw new Error(message.errorMessage?.trim() || `title model stopped with "${message.stopReason}"`);
		}
		const text = message.content
			.filter((part) => part.type === "text")
			.map((part) => (part as { text: string }).text)
			.join("\n");
		const title = cleanTitle(text);
		if (!title) throw new Error("title model returned an empty title");
		return title;
	} finally {
		clearTimeout(timer);
	}
}
