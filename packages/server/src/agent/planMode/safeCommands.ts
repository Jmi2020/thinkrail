interface Word {
	value: string;
	glob: boolean;
}

type Check = (args: readonly Word[]) => boolean;

const META = new Set([";", "&", "<", ">", "(", ")", "`", "$", "{", "}", "\n", "\r"]);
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
		if (char === '"') {
			let text = "";
			let j = i + 1;
			for (; j < command.length && command[j] !== '"'; j++) {
				const inner = command[j] ?? "";
				if (inner === "$" || inner === "`") return null;
				if (inner === "\\") {
					const next = command[j + 1];
					if (next === undefined || next === "\n" || next === "$" || next === "`") return null;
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
			if (next === undefined || next === "\n" || next === "\r") return null;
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

function operands(args: readonly Word[]): string[] {
	const end = args.findIndex(({ value }) => value === "--");
	return args
		.filter((arg, index) => (end >= 0 && index > end) || !arg.value.startsWith("-"))
		.map(({ value }) => value);
}

function optionsAllowed(args: readonly Word[], long: readonly string[], short: string): boolean {
	for (const { value } of args) {
		if (value === "--") return true;
		if (value.startsWith("--")) {
			const name = value.slice(2).split("=", 1)[0] ?? "";
			if (long.some((option) => option.startsWith(name))) return false;
		} else if (value.startsWith("-") && [...value.slice(1)].some((flag) => short.includes(flag))) {
			return false;
		}
	}
	return true;
}

const any: Check = () => true;

function options(long: readonly string[], short = ""): Check {
	return (args) => !args.some(({ glob }) => glob) && optionsAllowed(args, long, short);
}

function subcommand(allowed: readonly string[]): Check {
	return (args) => allowed.includes(args[0]?.value ?? "") && !args.some(({ glob }) => glob);
}

const versionOnly: Check = (args) =>
	args.length === 1 && (args[0]?.value === "--version" || args[0]?.value === "-v");

const FIND_ACTIONS = new Set([
	"-delete",
	"-exec",
	"-execdir",
	"-ok",
	"-okdir",
	"-fprint",
	"-fprint0",
	"-fprintf",
	"-fls",
]);

const GIT_READS = new Set([
	"status",
	"log",
	"diff",
	"show",
	"blame",
	"grep",
	"shortlog",
	"describe",
	"rev-parse",
	"ls-files",
	"ls-tree",
	"cat-file",
	"merge-base",
]);
const GIT_DENIED_LONG = [
	"ext-diff",
	"textconv",
	"filters",
	"output",
	"open-files-in-pager",
	"paginate",
	"upload-pack",
];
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
const GIT_CONFIG_READS = new Set(["--get", "--get-all", "--get-regexp", "--list", "-l"]);
const GIT_CONFIG_WRITES = [
	"add",
	"unset",
	"unset-all",
	"replace-all",
	"rename-section",
	"remove-section",
	"edit",
];

const git: Check = (args) => {
	if (args.some(({ glob }) => glob)) return false;
	let at = 0;
	while (args[at]?.value === "--no-pager" || args[at]?.value === "-P") at++;
	const command = args[at]?.value ?? "";
	const rest = args.slice(at + 1);
	if (GIT_READS.has(command)) return optionsAllowed(rest, GIT_DENIED_LONG, "O");
	if (command === "branch") return rest.every(({ value }) => GIT_BRANCH_LISTING.has(value));
	if (command === "remote") {
		const [first, second, ...extra] = rest.map(({ value }) => value);
		if (first === undefined) return true;
		if (first === "-v" || first === "--verbose") return second === undefined;
		return first === "get-url" && !!second && !second.startsWith("-") && extra.length === 0;
	}
	if (command === "config") {
		return (
			GIT_CONFIG_READS.has(rest[0]?.value ?? "") &&
			optionsAllowed(rest.slice(1), GIT_CONFIG_WRITES, "e")
		);
	}
	return false;
};

const RULES: Readonly<Record<string, Check>> = {
	cat: any,
	head: any,
	tail: any,
	grep: any,
	ls: any,
	eza: any,
	pwd: any,
	echo: any,
	printf: any,
	wc: any,
	diff: any,
	stat: any,
	du: any,
	df: any,
	which: any,
	whereis: any,
	type: any,
	printenv: any,
	uname: any,
	whoami: any,
	id: any,
	cal: any,
	uptime: any,
	ps: any,
	free: any,
	jq: any,
	env: (args) => args.length === 0,
	uniq: (args) => !args.some(({ glob }) => glob) && operands(args).length <= 1,
	rg: options(["pre", "hostname-bin"]),
	fd: options(["exec", "exec-batch"], "xX"),
	sort: options(["output", "compress-program"], "o"),
	date: (args) =>
		options(["set"], "s")(args) && operands(args).every((operand) => operand.startsWith("+")),
	tree: options([], "o"),
	file: options(["compile"], "C"),
	bat: options(["pager"]),
	find: (args) => !args.some(({ glob, value }) => glob || FIND_ACTIONS.has(value)),
	git,
	npm: subcommand(["ls", "list", "view", "info", "outdated"]),
	yarn: subcommand(["list", "info", "why"]),
	node: versionOnly,
	python: versionOnly,
	python3: versionOnly,
	bun: versionOnly,
};

function stageAllowed([command, ...args]: readonly Word[]): boolean {
	if (!command || command.glob || !Object.hasOwn(RULES, command.value)) return false;
	return RULES[command.value]?.(args) ?? false;
}

export function isSafeCommand(command: string): boolean {
	return parsePipeline(command.trim())?.every(stageAllowed) ?? false;
}
