import { expect, test } from "bun:test";
import { createFileEditSession, type EditableText } from "./fileEditSession";

function fakeModel(initial: string) {
	let text = initial;
	let version = 1;
	let latest = 1;
	const undo: { text: string; version: number }[] = [];
	const listeners = new Set<() => void>();
	const fire = () => {
		for (const listener of listeners) listener();
	};
	const model: EditableText & {
		type(more: string): void;
		erase(count: number): void;
		undo(): void;
		replaced: number;
	} = {
		replaced: 0,
		text: () => text,
		version: () => version,
		replace(next) {
			model.replaced += 1;
			text = next;
			undo.length = 0;
			latest += 1;
			version = latest;
			fire();
		},
		onChange(listener) {
			listeners.add(listener);
			return { dispose: () => listeners.delete(listener) };
		},
		type(more) {
			undo.push({ text, version });
			text += more;
			latest += 1;
			version = latest;
			fire();
		},
		erase(count) {
			undo.push({ text, version });
			text = text.slice(0, -count);
			latest += 1;
			version = latest;
			fire();
		},
		undo() {
			const previous = undo.pop();
			if (!previous) return;
			text = previous.text;
			version = previous.version;
			fire();
		},
	};
	return model;
}

function watched(initial: string) {
	const model = fakeModel(initial);
	const session = createFileEditSession(model, initial);
	const reports: boolean[] = [];
	session.onDirtyChange((dirty) => reports.push(dirty));
	return { model, session, reports };
}

test("typing reports dirty once and undo back to the saved version reports clean", () => {
	const { model, session, reports } = watched("a\n");
	model.type("b");
	model.type("c");
	expect(session.dirty).toBe(true);
	model.undo();
	model.undo();
	expect(session.dirty).toBe(false);
	expect(reports).toEqual([true, false]);
});

test("a dirty model is never replaced by a saved-text sync, so a reconnect cannot wipe the draft", () => {
	const { model, session, reports } = watched("a\n");
	model.type("draft");
	session.syncSaved("a\n");
	session.syncSaved("agent\n");
	expect(model.text()).toBe("a\ndraft");
	expect(model.replaced).toBe(0);
	expect(session.dirty).toBe(true);
	model.type("!");
	expect(session.text()).toBe("a\ndraft!");
	expect(reports).toEqual([true]);
});

test("a save the user did not type past marks the model clean and keeps its undo history", () => {
	const { model, session, reports } = watched("a\n");
	model.type("b");
	session.syncSaved("a\nb");
	expect(session.dirty).toBe(false);
	expect(model.replaced).toBe(0);
	model.undo();
	expect(session.dirty).toBe(true);
	expect(reports).toEqual([true, false, true]);
});

test("a save the user typed past keeps the tab dirty", () => {
	const { model, session } = watched("a\n");
	model.type("b");
	const sent = session.text();
	model.type("c");
	session.syncSaved(sent);
	expect(session.dirty).toBe(true);
	expect(model.text()).toBe("a\nbc");
});

test("a clean model follows the saved text, and revert drops a draft for the text on disk", () => {
	const { model, session, reports } = watched("a\n");
	session.syncSaved("agent\n");
	expect(model.text()).toBe("agent\n");
	expect(session.dirty).toBe(false);

	model.type("mine");
	session.revert("disk\n");
	expect(model.text()).toBe("disk\n");
	expect(session.dirty).toBe(false);
	expect(reports).toEqual([true, false]);
});

test("saving text typed and then erased by hand back to the saved text marks the model clean", () => {
	const { model, session, reports } = watched("a\n");
	model.type("x");
	model.erase(1);
	expect(session.dirty).toBe(true);
	session.syncSaved("a\n");
	expect(session.dirty).toBe(false);
	expect(model.replaced).toBe(0);
	expect(reports).toEqual([true, false]);
});

test("re-announcing the unchanged saved text keeps a dirty model's way back to clean", () => {
	const { model, session } = watched("a\n");
	model.type("x");
	session.syncSaved("a\n");
	expect(session.dirty).toBe(true);
	model.undo();
	expect(session.dirty).toBe(false);
});
