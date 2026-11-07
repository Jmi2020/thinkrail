export interface CodeLanguage {
	id: string;
	extensions: readonly string[];
	aliases: readonly string[];
	filenames?: readonly string[];
	comments?: { line?: string; block?: readonly [string, string] };
}

const C_COMMENTS = { line: "//", block: ["/*", "*/"] } as const;
const HASH_COMMENTS = { line: "#" } as const;
const MARKUP_COMMENTS = { block: ["<!--", "-->"] } as const;

export const CODE_LANGUAGES: readonly CodeLanguage[] = [
	{
		id: "typescript",
		comments: C_COMMENTS,
		extensions: [],
		aliases: ["TypeScript", "ts", "cts", "mts"],
	},
	{
		id: "tsx",
		comments: C_COMMENTS,
		extensions: [],
		aliases: ["TSX"],
	},
	{
		id: "javascript",
		comments: C_COMMENTS,
		extensions: [],
		aliases: ["JavaScript", "js", "cjs", "mjs"],
	},
	{
		id: "jsx",
		comments: C_COMMENTS,
		extensions: [],
		aliases: ["JSX"],
	},
	{
		id: "json",
		extensions: [],
		aliases: ["JSON"],
	},
	{
		id: "jsonc",
		comments: C_COMMENTS,
		extensions: [".code-workspace"],
		aliases: ["JSON with Comments"],
	},
	{
		id: "shellscript",
		comments: HASH_COMMENTS,
		extensions: [".sh", ".bash", ".zsh"],
		aliases: ["Shell", "shell", "bash", "sh", "zsh"],
	},
	{
		id: "python",
		comments: { line: "#", block: ['"""', '"""'] },
		extensions: [],
		aliases: ["Python", "py"],
	},
	{
		id: "css",
		comments: { block: ["/*", "*/"] },
		extensions: [],
		aliases: ["CSS"],
	},
	{
		id: "scss",
		comments: C_COMMENTS,
		extensions: [],
		aliases: ["SCSS", "Sass"],
	},
	{
		id: "html",
		comments: MARKUP_COMMENTS,
		extensions: [".xhtml", ".shtml"],
		aliases: ["HTML", "htm", "xhtml"],
	},
	{
		id: "markdown",
		comments: MARKUP_COMMENTS,
		extensions: [".mdown", ".mkdn"],
		aliases: ["Markdown", "md"],
	},
	{
		id: "yaml",
		comments: HASH_COMMENTS,
		extensions: [".yml"],
		aliases: ["YAML", "yml"],
	},
	{
		id: "toml",
		comments: HASH_COMMENTS,
		extensions: [],
		aliases: ["TOML"],
	},
	{
		id: "rust",
		comments: C_COMMENTS,
		extensions: [],
		aliases: ["Rust", "rs"],
	},
	{
		id: "go",
		comments: C_COMMENTS,
		extensions: [],
		aliases: ["Go"],
	},
	{
		id: "java",
		comments: C_COMMENTS,
		extensions: [],
		aliases: ["Java"],
	},
	{
		id: "kotlin",
		comments: C_COMMENTS,
		extensions: [".kts"],
		aliases: ["Kotlin", "kt", "kts"],
	},
	{
		id: "scala",
		comments: C_COMMENTS,
		extensions: [],
		aliases: ["Scala"],
	},
	{
		id: "swift",
		comments: C_COMMENTS,
		extensions: [],
		aliases: ["Swift"],
	},
	{
		id: "c",
		comments: C_COMMENTS,
		extensions: [".h"],
		aliases: ["C"],
	},
	{
		id: "cpp",
		comments: C_COMMENTS,
		extensions: [".hxx"],
		aliases: ["C++", "c++"],
	},
	{
		id: "csharp",
		comments: C_COMMENTS,
		extensions: [".csx", ".cake"],
		aliases: ["C#", "c#", "cs"],
	},
	{
		id: "sql",
		comments: { line: "--", block: ["/*", "*/"] },
		extensions: [],
		aliases: ["SQL"],
	},
	{
		id: "xml",
		comments: MARKUP_COMMENTS,
		extensions: [".xsd", ".xsl", ".xslt", ".svg"],
		aliases: ["XML"],
	},
	{
		id: "docker",
		comments: HASH_COMMENTS,
		extensions: [".dockerfile"],
		aliases: ["Dockerfile", "dockerfile"],
		filenames: ["Dockerfile", "Containerfile"],
	},
	{
		id: "ini",
		comments: { line: ";" },
		extensions: [".gitconfig", ".editorconfig"],
		aliases: ["INI"],
	},
	{
		id: "properties",
		comments: HASH_COMMENTS,
		extensions: [],
		aliases: ["properties"],
	},
	{
		id: "diff",
		extensions: [],
		aliases: ["Diff", "Patch"],
	},
	{
		id: "graphql",
		comments: HASH_COMMENTS,
		extensions: [],
		aliases: ["GraphQL", "gql"],
	},
	{
		id: "vue",
		comments: MARKUP_COMMENTS,
		extensions: [],
		aliases: ["Vue"],
	},
	{
		id: "svelte",
		comments: MARKUP_COMMENTS,
		extensions: [],
		aliases: ["Svelte"],
	},
	{
		id: "astro",
		comments: MARKUP_COMMENTS,
		extensions: [],
		aliases: ["Astro"],
	},
	{
		id: "prisma",
		comments: { line: "//" },
		extensions: [],
		aliases: ["Prisma"],
	},
	{
		id: "lua",
		comments: { line: "--", block: ["--[[", "]]"] },
		extensions: [],
		aliases: ["Lua"],
	},
	{
		id: "ruby",
		comments: { line: "#", block: ["=begin", "=end"] },
		extensions: [".rbx"],
		aliases: ["Ruby", "rb"],
	},
	{
		id: "php",
		comments: C_COMMENTS,
		extensions: [".php4", ".php5"],
		aliases: ["PHP"],
	},
];

const CODE_LANGUAGE_BY_ALIAS = new Map(
	CODE_LANGUAGES.flatMap((language) =>
		[language.id, ...language.aliases].map((alias) => [alias.toLowerCase(), language.id] as const),
	),
);
export function codeLanguageId(value: string): string | null {
	return CODE_LANGUAGE_BY_ALIAS.get(value.trim().toLowerCase()) ?? null;
}
