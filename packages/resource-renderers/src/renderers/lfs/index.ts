import type { ResourceRenderer } from "../../registry";

export const LFS_POINTER_MIME = "application/vnd.git-lfs";

export const lfsRenderer: ResourceRenderer = {
	id: "thinkrail/lfs",
	labelKey: "viewer.renderer.lfs",
	match: { mime: [LFS_POINTER_MIME], text: true },
	rank: 130,
	capabilities: {
		view: true,
		diff: true,
		anchors: { view: [], diff: [] },
		mobile: true,
		copy: false,
		layout: false,
		whitespace: false,
	},
	loadView: () => import("./View"),
	loadDiff: () => import("./Diff"),
};
