import { describe, expect, it } from "bun:test";
import type { ToolInteraction } from "@thinkrail/extension-api/web";
import { renderToStaticMarkup } from "react-dom/server";
import { ExitPlanModeCard } from "./ExitPlanModeCard";

const noop = () => undefined;
const interaction = (state: Partial<ToolInteraction["state"]> = {}): ToolInteraction => ({
	state: { superseded: false, ended: false, accepting: true, ...state },
	respond: async () => undefined,
	focusScope: {},
	prepareLayoutChange: () => noop,
	focusComposer: noop,
	focusTranscript: noop,
	mayClaimFocus: () => true,
	landingChord: "F6",
});

const render = (props: { result?: unknown; interaction?: ToolInteraction; status?: "done" }) =>
	renderToStaticMarkup(
		<ExitPlanModeCard
			toolCallId="plan-1"
			toolName="exit_plan_mode"
			args={{ plan: "1. Add the gate." }}
			result={props.result}
			status={props.status ?? "running"}
			streaming={false}
			interaction={props.interaction}
		/>,
	);

describe("ExitPlanModeCard", () => {
	it("asks for a decision while the host waits for one", () => {
		const html = render({ interaction: interaction() });
		expect(html).toContain('data-tone="active"');
		expect(html).toContain("1. Add the gate.");
		expect(html).toContain('data-testid="exit-plan-mode-approve"');
		expect(html).toContain('data-testid="exit-plan-mode-keep"');
		expect(html).toContain('data-testid="exit-plan-mode-feedback"');
	});

	it("shows the plan read-only when the host is not waiting or there is no interaction", () => {
		for (const html of [render({ interaction: interaction({ accepting: false }) }), render({})]) {
			expect(html).toContain('data-tone="idle"');
			expect(html).toContain("1. Add the gate.");
			expect(html).not.toContain('data-testid="exit-plan-mode-approve"');
		}
	});

	it("records an approval from the live result and a late response with its feedback", () => {
		const live = render({
			result: { details: { approved: true } },
			status: "done",
			interaction: interaction({ accepting: false, ended: true }),
		});
		expect(live).toContain('data-tone="approved"');
		expect(live).toContain('data-testid="exit-plan-mode-receipt"');
		const late = render({
			result: { details: { kind: "ack" } },
			interaction: interaction({
				accepting: false,
				response: { approved: false, feedback: "Split step one." },
			}),
		});
		expect(late).toContain('data-tone="kept"');
		expect(late).toContain("Split step one.");
	});

	it("marks a superseded plan closed instead of asking", () => {
		const html = render({ interaction: interaction({ superseded: true, accepting: false }) });
		expect(html).toContain('data-tone="closed"');
		expect(html).not.toContain('data-testid="exit-plan-mode-approve"');
	});
});
