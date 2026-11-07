export class PathsDropEvent extends Event {
	static readonly type = "thinkrail:paths-drop";
	readonly paths: readonly string[];
	readonly clientX: number;
	readonly clientY: number;

	constructor(paths: readonly string[], clientX: number, clientY: number) {
		super(PathsDropEvent.type, { bubbles: true, cancelable: true });
		this.paths = paths;
		this.clientX = clientX;
		this.clientY = clientY;
	}
}
