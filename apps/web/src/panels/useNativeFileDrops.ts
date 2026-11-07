import { useEffect } from "react";
import { useAppStore } from "../store";
import { notifyNativeFileDrop } from "./dragPathsStore";
import { readNativeDropBridge, subscribeNativeFileDrops } from "./osDrop";

export function useNativeFileDrops(): void {
	useEffect(
		() =>
			subscribeNativeFileDrops(
				readNativeDropBridge(),
				() => useAppStore.getState().hostPlatform,
				(x, y) => document.elementFromPoint(x, y),
				notifyNativeFileDrop,
			),
		[],
	);
}
