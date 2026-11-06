import type { FileEditSession } from "./fileEditSession";

export interface EditingSession {
	text(): string;
	syncSaved(text: string): void;
	revert(text: string): void;
}

const held = new Map<string, { session: FileEditSession; release(): void }>();

export function holdEditingSession(
	key: string,
	session: FileEditSession,
	release: () => void,
): void {
	held.set(key, { session, release });
}

export function editingSession(key: string): EditingSession | undefined {
	return held.get(key)?.session;
}

export function releaseEditingSession(key: string): void {
	const entry = held.get(key);
	if (!entry) return;
	held.delete(key);
	entry.release();
}
