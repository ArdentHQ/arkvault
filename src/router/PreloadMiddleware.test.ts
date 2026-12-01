import { PreloadMiddleware } from "./PreloadMiddleware";
import { DashboardRoutes } from "@/domains/dashboard/routing";
import { ProfileRoutes } from "@/domains/profile/routing";
import { SettingRoutes } from "@/domains/setting/routing";
import { ContactRoutes } from "@/domains/contact/routing";
import { ExchangeRoutes } from "@/domains/exchange/routing";
import { MessageRoutes } from "@/domains/message/routing";
import { VoteRoutes } from "@/domains/vote/routing";
import { WalletRoutes } from "@/domains/wallet/routing";
import { TransactionRoutes } from "@/domains/transaction/routing";

// several routes share a component, spy on each component only once
const spyOnPreload = (routes: { component: unknown }[]) =>
	[...new Set(routes.map((route) => route.component))].map((component) => vi.spyOn(component as any, "preload"));

describe("PreloadMiddleware", () => {
	let subject: PreloadMiddleware;

	beforeEach(() => {
		subject = new PreloadMiddleware();
	});

	it("returns true in test environment", () => {
		process.env.REACT_APP_IS_UNIT = "1";

		expect(subject.handler({ location: { pathname: "/some-path" } } as any)).toBe(true);

		process.env.REACT_APP_IS_UNIT = undefined;
	});

	it("returns true when current path is not root and does not start with /profiles", () => {
		expect(subject.handler({ location: { pathname: "/some-path" } } as any)).toBe(true);
	});

	it("preloads dashboard, profile, setting, and contact routes when path is root", () => {
		const rootSpies = spyOnPreload([...DashboardRoutes, ...ProfileRoutes, ...SettingRoutes, ...ContactRoutes]);

		const profileSpies = spyOnPreload([...ExchangeRoutes, ...WalletRoutes, ...VoteRoutes]);

		const commonSpies = spyOnPreload([...TransactionRoutes, ...MessageRoutes]);

		const canActivate = subject.handler({ location: { pathname: "/" } } as any);

		expect(canActivate).toBe(true);

		for (const spy of [...rootSpies, ...commonSpies]) {
			expect(spy).toHaveBeenCalledWith();
		}

		for (const spy of profileSpies) {
			expect(spy).not.toHaveBeenCalled();
		}

		for (const spy of [...rootSpies, ...profileSpies, ...commonSpies]) {
			spy.mockRestore();
		}
	});

	it("preloads exchange, wallet, transaction, and vote routes when path starts with /profile", () => {
		const rootSpies = spyOnPreload([...DashboardRoutes, ...ProfileRoutes, ...SettingRoutes, ...ContactRoutes]);

		const profileSpies = spyOnPreload([...ExchangeRoutes, ...WalletRoutes, ...VoteRoutes]);

		const commonSpies = spyOnPreload([...TransactionRoutes, ...MessageRoutes]);

		const canActivate = subject.handler({ location: { pathname: "/profiles" } } as any);

		expect(canActivate).toBe(true);

		for (const spy of rootSpies) {
			expect(spy).not.toHaveBeenCalled();
		}

		for (const spy of [...profileSpies, ...commonSpies]) {
			expect(spy).toHaveBeenCalledWith();
		}

		for (const spy of [...rootSpies, ...profileSpies, ...commonSpies]) {
			spy.mockRestore();
		}
	});
});
