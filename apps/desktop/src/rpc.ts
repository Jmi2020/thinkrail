import type {
	NativeClipboardContent,
	NativeCommand,
	NativeFileDrop,
	NativeNotificationInput,
	NativeOpenFileRequest,
	NativeQuitHint,
	NativeUpdateState,
	NativeWindowState,
} from "@thinkrail/contracts";
import type { DropProbeDrop } from "./nativeDrop";
import type {
	PageZoomAction,
	PageZoomGesture,
	PageZoomRequestSource,
	PageZoomSource,
} from "./pageZoom";
import type { WindowChromeGeometry } from "./windowChrome";

export type DesktopRpc = {
	bun: {
		requests: {
			getUpdateState: { params: undefined; response: NativeUpdateState };
			getWindowState: { params: undefined; response: NativeWindowState };
			minimizeWindow: { params: undefined; response: undefined };
			toggleMaximizeWindow: { params: undefined; response: undefined };
			closeWindow: { params: undefined; response: undefined };
			quitApp: { params: undefined; response: undefined };
			checkForUpdates: { params: undefined; response: undefined };
			downloadUpdate: { params: undefined; response: undefined };
			restartToUpdate: { params: undefined; response: undefined };
			dismissInstallResult: { params: undefined; response: undefined };
			showNotification: { params: NativeNotificationInput; response: undefined };
			readClipboard: { params: undefined; response: NativeClipboardContent };
			readDroppedPaths: { params: undefined; response: string[] };
		};
		messages: {
			routeChanged: { hash: string };
			preferenceWrite: { key: string; value: string };
			preferenceRemove: { key: string };
			pageZoomRequested: { action: PageZoomAction; source: PageZoomRequestSource };
			pageZoomGestureRequested: PageZoomGesture;
			menuLabelsChanged: { labels: Record<string, string> };
			dropProbed: DropProbeDrop;
		};
	};
	webview: {
		requests: Record<string, never>;
		messages: {
			openFile: NativeOpenFileRequest;
			updateStateChanged: NativeUpdateState;
			windowChromeChanged: WindowChromeGeometry;
			windowStateChanged: NativeWindowState;
			windowFocusChanged: { focused: boolean };
			quitHintChanged: { hint: NativeQuitHint };
			nativeCommand: { command: NativeCommand };
			pageZoomChanged: { zoom: number; source: PageZoomSource };
			nativeFileDrop: NativeFileDrop;
		};
	};
};
