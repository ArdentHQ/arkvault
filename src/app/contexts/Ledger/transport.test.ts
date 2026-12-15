/* eslint-disable @typescript-eslint/require-await */
import { Contracts } from "@/app/lib/profiles";

import {
	supportedTransport,
	connectedTransport,
	openTransport,
	closeDevices,
	isLedgerTransportSupported,
} from "./transport";
import {
	env,
	getMainsailProfileId,
	mockNanoXTransport,
	mockLedgerTransportError,
	mockConnectedTransport,
	mockLedgerDevicesList,
} from "@/utils/testing-library";

describe("Ledger transport", () => {
	let profile: Contracts.IProfile;
	let ledgerListenSpy: vi.SpyInstance;

	beforeAll(async () => {
		profile = env.profiles().findById(getMainsailProfileId());

		await env.profiles().restore(profile);
		await profile.sync();
	});

	beforeEach(() => {
		ledgerListenSpy = mockNanoXTransport();
	});

	afterEach(() => {
		ledgerListenSpy.mockRestore();
	});

	it("should get supported transport", async () => {
		await expect(supportedTransport()).resolves.toHaveProperty("listen");
	});

	it("should get opened transport", async () => {
		await expect(connectedTransport()).resolves.toBeDefined();
	});

	it("should throw unkown error when connecting to transport", async () => {
		const deviceConnectedMock = mockConnectedTransport(
			vi.fn().mockImplementationOnce(async () => {
				throw new Error("unknown error");
			}),
		);

		await expect(connectedTransport()).rejects.toThrow("unknown error");

		deviceConnectedMock.mockRestore();
	});

	it("should retry connecting if device is already opened", async () => {
		const deviceConnectedMock = mockConnectedTransport(
			vi.fn().mockImplementationOnce(async () => {
				throw new Error("The device is already open.");
			}),
		);

		await expect(connectedTransport()).resolves.not.toThrow("The device is already open.");

		deviceConnectedMock.mockRestore();
	});

	it("should open transport transport", async () => {
		await expect(openTransport()).resolves.toStrictEqual({
			descriptor: "",
			deviceModel: { id: "nanoX", productName: "Nano X" },
		});
	});

	it("should ignore transport open for unkown action type", async () => {
		ledgerListenSpy.mockRestore();

		ledgerListenSpy = mockNanoXTransport({ type: "unknown" });

		await expect(openTransport()).resolves.toStrictEqual({});
	});

	it("should throw transport opening error", async () => {
		ledgerListenSpy.mockRestore();

		ledgerListenSpy = mockLedgerTransportError();

		await expect(openTransport()).rejects.toThrow("error");
	});

	it("should close all open devices", async () => {
		ledgerListenSpy.mockRestore();

		const mockDevices = mockLedgerDevicesList(
			vi.fn().mockImplementation(() => [
				{
					close: vi.fn(),
					open: vi.fn(),
				},
				{
					close: () => {
						throw new Error("error");
					},
					open: vi.fn(),
				},
			]),
		);

		await expect(closeDevices()).resolves.not.toThrow();

		mockDevices.mockRestore();
	});

	it("#isLedgerTransportSupported", async () => {
		ledgerListenSpy.mockRestore();

		process.env.REACT_APP_IS_UNIT = undefined;
		window.navigator.usb = "1";
		window.navigator.hid = "1";

		const mockDevices = mockLedgerDevicesList(
			vi.fn().mockImplementation(() => [
				{
					close: vi.fn(),
					open: vi.fn(),
				},
				{
					close: () => {
						throw new Error("error");
					},
					open: vi.fn(),
				},
			]),
		);

		expect(isLedgerTransportSupported()).toBe(true);

		window.navigator.hid = undefined;

		expect(isLedgerTransportSupported()).toBe(false);

		window.navigator.usb = undefined;

		expect(isLedgerTransportSupported()).toBe(false);

		mockDevices.mockRestore();
	});
});
