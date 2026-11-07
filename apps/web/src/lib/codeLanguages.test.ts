import { expect, test } from "bun:test";
import { isSupportedLanguage } from "@pierre/highlights";
import { CODE_LANGUAGES, codeLanguageId } from "./codeLanguages";

test("the Monaco language registration list has no duplicate ids", () => {
	const ids = CODE_LANGUAGES.map((language) => language.id);
	expect(new Set(ids).size).toBe(ids.length);
});

test("Scala is recognized for chat fences", () => {
	expect(codeLanguageId("Scala")).toBe("scala");
});

test("properties files comment with # while ini files comment with ;", () => {
	const byId = (id: string) => CODE_LANGUAGES.find((language) => language.id === id);
	expect(byId("properties")?.comments?.line).toBe("#");
	expect(byId("ini")?.extensions).not.toContain(".properties");
	expect(byId("ini")?.comments?.line).toBe(";");
	expect(codeLanguageId("properties")).toBe("properties");
});

test("every Monaco language id has a Pierre lexer", () => {
	for (const { id } of CODE_LANGUAGES) expect(isSupportedLanguage(id), id).toBe(true);
});
