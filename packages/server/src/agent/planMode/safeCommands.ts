interface Word {
	value: string;
	glob: boolean;
}

type Check = (args: readonly Word[]) => boolean;

const META = new Set([";", "&", "<", ">", "(", ")", "`", "$", "{", "}"]);
const DOUBLE_QUOTE_ESCAPES = new Set(['"', "\\"]);

function parsePipeline(command: string): Word[][] | null {
	const stages: Word[][] = [[]];
	let word: Word | null = null;
	const end = (): void => {
		if (word) stages[stages.length - 1]?.push(word);
		word = null;
	};
	const append = (text: string, glob = false): void => {
		word ??= { value: "", glob: false };
		word.value += text;
		if (glob) word.glob = true;
	};
	for (let i = 0; i < command.length; i++) {
		const char = command[i] ?? "";
		if (char === " " || char === "\t") {
			end();
			continue;
		}
		if (char === "'") {
			const close = command.indexOf("'", i + 1);
			if (close < 0) return null;
			append(command.slice(i + 1, close));
			i = close;
			continue;
		}
		if (char > "\u007f") return null;
		if (char === '"') {
			let text = "";
			let j = i + 1;
			for (; j < command.length && command[j] !== '"'; j++) {
				const inner = command[j] ?? "";
				if (inner === "$" || inner === "`" || inner > "\u007f") return null;
				if (inner === "\\") {
					const next = command[j + 1];
					if (next === undefined || next === "$" || next === "`") return null;
					if (DOUBLE_QUOTE_ESCAPES.has(next)) {
						text += next;
						j++;
						continue;
					}
				}
				text += inner;
			}
			if (j >= command.length) return null;
			append(text);
			i = j;
			continue;
		}
		if (char === "\\") {
			const next = command[i + 1];
			if (next === undefined || next > "\u007f") return null;
			append(next);
			i++;
			continue;
		}
		if (char === "|") {
			if (command[i + 1] === "|" || command[i + 1] === "&") return null;
			end();
			stages.push([]);
			continue;
		}
		if (META.has(char) || (char === "#" && word === null)) return null;
		append(char, char === "*" || char === "?" || char === "[");
	}
	end();
	return stages.every((stage) => stage.length > 0) ? stages : null;
}

interface FlagSpec {
	short?: string;
	shortValue?: string;
	long?: readonly string[];
	longValue?: readonly string[];
	counts?: boolean;
	operands?: (operands: readonly string[]) => boolean;
}

function flagsAllowed(args: readonly Word[], spec: FlagSpec): boolean {
	const operands: string[] = [];
	const takeValue = (at: number): boolean => {
		const value = args[at];
		return value !== undefined && !value.glob && !value.value.startsWith("-");
	};
	for (let i = 0; i < args.length; i++) {
		const arg = args[i];
		if (!arg || arg.glob) return false;
		const { value } = arg;
		if (value === "--") continue;
		if (value === "-" || !value.startsWith("-")) {
			operands.push(value);
			continue;
		}
		if (value.startsWith("--")) {
			const equals = value.indexOf("=");
			const name = equals < 0 ? value.slice(2) : value.slice(2, equals);
			if (spec.longValue?.includes(name)) {
				if (equals < 0 && !takeValue(++i)) return false;
				continue;
			}
			if (!spec.long?.includes(name)) return false;
			continue;
		}
		const flags = value.slice(1);
		if (spec.counts && /^\d+$/.test(flags)) continue;
		for (let j = 0; j < flags.length; j++) {
			const flag = flags[j] ?? "";
			if (spec.shortValue?.includes(flag)) {
				if (j !== flags.length - 1 || !takeValue(++i)) return false;
				continue;
			}
			if (!spec.short?.includes(flag)) return false;
		}
	}
	return spec.operands?.(operands) ?? true;
}

const flags =
	(spec: FlagSpec): Check =>
	(args) =>
		flagsAllowed(args, spec);

const any: Check = () => true;

const RG: FlagSpec = {
	short: "nNiSswxFlcvoUuH",
	shortValue: "egtTABCmd",
	long: [
		"line-number",
		"no-line-number",
		"ignore-case",
		"smart-case",
		"case-sensitive",
		"word-regexp",
		"line-regexp",
		"fixed-strings",
		"files-with-matches",
		"files-without-match",
		"count",
		"invert-match",
		"only-matching",
		"multiline",
		"hidden",
		"no-ignore",
		"files",
		"no-heading",
		"heading",
		"with-filename",
		"no-filename",
		"follow",
	],
	longValue: [
		"regexp",
		"glob",
		"iglob",
		"type",
		"type-not",
		"after-context",
		"before-context",
		"context",
		"max-count",
		"max-depth",
		"color",
	],
};

const SORT: FlagSpec = {
	short: "nrufhV",
	shortValue: "kt",
	long: ["numeric-sort", "reverse", "unique", "ignore-case", "human-numeric-sort", "version-sort"],
	longValue: ["key", "field-separator"],
};

const TREE: FlagSpec = {
	short: "adfC",
	shortValue: "LIP",
	long: ["gitignore", "noreport", "dirsfirst"],
};

const UNIQ: FlagSpec = {
	short: "cdiu",
	long: ["count", "repeated", "ignore-case", "unique"],
	operands: (operands) => operands.length === 0,
};

const FIND_FLAGS = new Set([
	"-L",
	"-not",
	"!",
	"(",
	")",
	"-o",
	"-or",
	"-a",
	"-and",
	"-print",
	"-print0",
	"-prune",
	"-empty",
]);
const FIND_VALUE_FLAGS = new Set([
	"-name",
	"-iname",
	"-path",
	"-ipath",
	"-regex",
	"-iregex",
	"-type",
	"-maxdepth",
	"-mindepth",
	"-newer",
	"-mtime",
	"-mmin",
	"-size",
]);
const SIGNED_NUMBER = /^[-+]?\d+[a-zA-Z]?$/;

const find: Check = (args) => {
	for (let i = 0; i < args.length; i++) {
		const arg = args[i];
		if (!arg || arg.glob) return false;
		if (FIND_VALUE_FLAGS.has(arg.value)) {
			const value = args[++i];
			if (!value || value.glob) return false;
			if (value.value.startsWith("-") && !SIGNED_NUMBER.test(value.value)) return false;
			continue;
		}
		if (arg.value.startsWith("-") && !FIND_FLAGS.has(arg.value)) return false;
	}
	return true;
};

const GIT_FORMAT = ["format", "pretty", "date"];
const GIT_SUBCOMMANDS: Readonly<Record<string, FlagSpec>> = {
	status: {
		short: "sb",
		long: ["short", "branch", "porcelain", "long", "ignored", "untracked-files"],
	},
	log: {
		short: "p",
		shortValue: "n",
		counts: true,
		long: [
			"oneline",
			"stat",
			"shortstat",
			"name-only",
			"name-status",
			"patch",
			"graph",
			"decorate",
			"all",
			"reverse",
			"follow",
			"no-merges",
			"merges",
			"first-parent",
			"abbrev-commit",
			"no-color",
			...GIT_FORMAT,
		],
		longValue: ["max-count", "since", "until", "after", "before", "author", "grep"],
	},
	diff: {
		short: "w",
		long: [
			"stat",
			"shortstat",
			"numstat",
			"name-only",
			"name-status",
			"cached",
			"staged",
			"ignore-all-space",
			"no-color",
			"word-diff",
			"unified",
		],
	},
	show: {
		short: "s",
		long: [
			"stat",
			"name-only",
			"name-status",
			"oneline",
			"no-patch",
			"no-color",
			"abbrev-commit",
			...GIT_FORMAT,
		],
	},
	blame: { short: "ws", shortValue: "L" },
	grep: {
		short: "niwvlcFEIhH",
		shortValue: "eABC",
		long: [
			"line-number",
			"ignore-case",
			"word-regexp",
			"invert-match",
			"files-with-matches",
			"count",
			"fixed-strings",
			"extended-regexp",
			"cached",
			"name-only",
		],
		longValue: ["max-depth"],
	},
	"ls-files": {
		short: "comd",
		long: ["cached", "others", "modified", "deleted", "exclude-standard"],
	},
	"rev-parse": {
		long: ["abbrev-ref", "short", "show-toplevel", "is-inside-work-tree", "verify"],
	},
};
const GIT_BRANCH_LISTING = new Set([
	"-a",
	"-r",
	"-v",
	"-vv",
	"--all",
	"--remotes",
	"--list",
	"--show-current",
	"--verbose",
]);
const GIT_CONFIG_READS = new Set(["--get", "--get-all", "--list", "-l"]);

const git: Check = (args) => {
	if (args.some(({ glob }) => glob)) return false;
	let at = 0;
	while (args[at]?.value === "--no-pager" || args[at]?.value === "-P") at++;
	const command = args[at]?.value ?? "";
	const rest = args.slice(at + 1);
	const values = rest.map(({ value }) => value);
	const spec = Object.hasOwn(GIT_SUBCOMMANDS, command) ? GIT_SUBCOMMANDS[command] : undefined;
	if (spec) return flagsAllowed(rest, spec);
	if (command === "branch") return values.every((value) => GIT_BRANCH_LISTING.has(value));
	if (command === "remote") {
		const [first, second, ...extra] = values;
		if (first === undefined) return true;
		if (first === "-v" || first === "--verbose") return second === undefined;
		return first === "get-url" && !!second && !second.startsWith("-") && extra.length === 0;
	}
	if (command === "config") {
		const [first, ...keys] = values;
		return GIT_CONFIG_READS.has(first ?? "") && keys.every((key) => !key.startsWith("-"));
	}
	return false;
};

const RULES: Readonly<Record<string, Check>> = {
	cat: any,
	head: any,
	tail: any,
	grep: any,
	ls: any,
	pwd: any,
	echo: any,
	wc: any,
	diff: any,
	stat: any,
	du: any,
	df: any,
	which: any,
	printenv: any,
	uname: any,
	whoami: any,
	jq: any,
	uniq: flags(UNIQ),
	sort: flags(SORT),
	tree: flags(TREE),
	rg: flags(RG),
	find,
	git,
};

function stageAllowed([command, ...args]: readonly Word[]): boolean {
	if (!command || command.glob || !Object.hasOwn(RULES, command.value)) return false;
	return RULES[command.value]?.(args) ?? false;
}

function hasControlCharacter(command: string): boolean {
	for (let i = 0; i < command.length; i++) {
		const code = command.charCodeAt(i);
		if ((code < 0x20 && code !== 0x09) || (code >= 0x7f && code <= 0x9f)) return true;
	}
	return false;
}

export function isSafeCommand(command: string): boolean {
	if (hasControlCharacter(command)) return false;
	return parsePipeline(command)?.every(stageAllowed) ?? false;
}
