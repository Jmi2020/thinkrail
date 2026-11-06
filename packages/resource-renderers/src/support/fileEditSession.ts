export interface EditableText {
	text(): string;
	version(): number;
	replace(text: string): void;
	onChange(listener: () => void): { dispose(): void };
}

export interface FileEditSession {
	readonly dirty: boolean;
	text(): string;
	syncSaved(text: string): void;
	revert(text: string): void;
	onDirtyChange(listener: (dirty: boolean) => void): void;
	dispose(): void;
}

export function createFileEditSession(model: EditableText, saved: string): FileEditSession {
	let savedText = saved;
	let savedVersion: number | null = model.version();
	let dirty = false;
	let quiet = false;
	let listener: (dirty: boolean) => void = () => {};
	const setDirty = (next: boolean) => {
		if (next === dirty) return;
		dirty = next;
		listener(next);
	};
	const replaceQuietly = (text: string) => {
		quiet = true;
		try {
			model.replace(text);
		} finally {
			quiet = false;
		}
	};
	const changes = model.onChange(() => {
		if (!quiet) setDirty(model.version() !== savedVersion);
	});
	return {
		get dirty() {
			return dirty;
		},
		text: () => model.text(),
		syncSaved(text) {
			const moved = text !== savedText;
			savedText = text;
			if (!dirty) {
				if (!moved) return;
				replaceQuietly(text);
				savedVersion = model.version();
			} else if (model.text() === text) {
				savedVersion = model.version();
				setDirty(false);
			} else if (moved) {
				savedVersion = null;
			}
		},
		revert(text) {
			savedText = text;
			if (model.text() !== text) replaceQuietly(text);
			savedVersion = model.version();
			setDirty(false);
		},
		onDirtyChange(next) {
			listener = next;
		},
		dispose: () => changes.dispose(),
	};
}
