const SAFE_PATTERNS: readonly RegExp[] = [
	/^(cat|head|tail|less|more|grep|rg|find|fd|ls|eza|tree|bat|pwd|cd|echo|printf|wc|sort|uniq|diff|file|stat|du|df|which|whereis|type|printenv|uname|whoami|id|date|cal|uptime|ps|free|jq)\b/,
	/^env\s*$/,
	/^sed\s+-n\b/,
	/^git\s+(status|log|diff|show|blame|grep|shortlog|describe|rev-parse|ls-files|ls-tree|ls-remote|cat-file|merge-base)\b/,
	/^git\s+branch(\s+(-a|-r|-v|-vv|--all|--remotes|--list|--show-current|--verbose))*\s*$/,
	/^git\s+remote(\s+(-v|--verbose|show(\s+[\w.-]+)?|get-url\s+[\w.-]+))?\s*$/,
	/^git\s+config\s+(--get|--get-all|--get-regexp|--list|-l)\b/,
	/^npm\s+(list|ls|view|info|outdated)\b/,
	/^yarn\s+(list|info|why)\b/,
	/^(node|python3?|bun)\s+(--version|-v)\s*$/,
];

const DESTRUCTIVE_PATTERNS: readonly RegExp[] = [
	/--output\b/,
	/^find\b.*\s-(delete|exec|execdir|ok|okdir|fprint0?|fprintf|fls)\b/,
	/^fd\b.*\s(-x|-X|--exec|--exec-batch)\b/,
	/^sed\b.*\s(-[a-zA-Z]*i|--in-place)\b/,
	/^sed\b.*[\s'";{}/\d][wWe]\s+\S/,
	/^sort\b.*\s-o/,
	/^rg\b.*\s--pre\b/,
	/^less\b.*\s(-o|-O|--log-file|--LOG-FILE)/,
	/^tree\b.*\s-o\b/,
	/^date\b.*\s(-s|--set)\b/,
	/^file\b.*\s-C\b/,
];

const BENIGN_REDIRECTS = /(?:\d*|&)>>?\s*\/dev\/null(?![\w/.-])|\d*[<>]&\d+/g;

interface Scan {
	segments: string[];
	substitution: boolean;
	redirect: boolean;
}

function scan(command: string): Scan {
	const segments: string[] = [];
	let current = "";
	let quote: "'" | '"' | null = null;
	let substitution = false;
	let redirect = false;
	const cut = (): void => {
		segments.push(current.trim());
		current = "";
	};
	for (let i = 0; i < command.length; i++) {
		const char = command[i] ?? "";
		const next = command[i + 1] ?? "";
		if (quote === "'") {
			if (char === "'") quote = null;
			current += char;
			continue;
		}
		if (char === "\\") {
			current += char + next;
			i++;
			continue;
		}
		if (char === "`" || (char === "$" && next === "(")) substitution = true;
		if (quote === '"') {
			if (char === '"') quote = null;
			current += char;
			continue;
		}
		if (char === "'" || char === '"') {
			quote = char;
			current += char;
			continue;
		}
		if ((char === "<" || char === ">") && next === "(") substitution = true;
		if (char === ">") redirect = true;
		if (char === ";" || char === "\n" || char === "|" || char === "&") {
			cut();
			continue;
		}
		current += char;
	}
	cut();
	return { segments: segments.filter((segment) => segment.length > 0), substitution, redirect };
}

function isSafeSegment(segment: string): boolean {
	return (
		SAFE_PATTERNS.some((pattern) => pattern.test(segment)) &&
		!DESTRUCTIVE_PATTERNS.some((pattern) => pattern.test(segment))
	);
}

export function isSafeCommand(command: string): boolean {
	const { segments, substitution, redirect } = scan(command.replace(BENIGN_REDIRECTS, " "));
	return !substitution && !redirect && segments.length > 0 && segments.every(isSafeSegment);
}
