import { useT } from "@thinkrail/locales/react";
import { type ReactNode, useState } from "react";
import type { FileTab } from "../store";
import { ConfirmDialog } from "./ConfirmDialog";

interface PendingFileClose {
	tab: FileTab;
	close: () => void;
}

export function useFileTabClose(): {
	requestClose: (tab: FileTab, close: () => void) => void;
	confirmation: ReactNode;
} {
	const t = useT();
	const [pending, setPending] = useState<PendingFileClose | null>(null);
	const [open, setOpen] = useState(false);
	return {
		requestClose: (tab, close) => {
			if (!tab.edit) {
				close();
				return;
			}
			setPending({ tab, close });
			setOpen(true);
		},
		confirmation: (
			<ConfirmDialog
				open={open}
				onOpenChange={setOpen}
				title={t("panels.fileClose.title")}
				description={
					pending ? t("panels.fileClose.description", { name: pending.tab.name }) : undefined
				}
				confirmLabel={t("panels.fileClose.discard")}
				confirmTestId="file-close-discard"
				destructive
				onConfirm={() => pending?.close()}
			/>
		),
	};
}
