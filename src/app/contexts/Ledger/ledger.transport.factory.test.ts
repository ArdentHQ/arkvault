import { of, throwError } from "rxjs";

import {
	DeviceManagementKitTransport,
	LedgerTransportFactory,
	WebHidTransport,
} from "@/app/contexts/Ledger/ledger.transport.factory";

vi.unmock("@/app/contexts/Ledger/ledger.transport.factory");

const dmk = vi.hoisted(() => ({
	connect: vi.fn(),
	disconnect: vi.fn(),
	isEnvironmentSupported: vi.fn(),
	listConnectedDevices: vi.fn(),
	listenToAvailableDevices: vi.fn(),
	sendApdu: vi.fn(),
	startDiscovering: vi.fn(),
}));

vi.mock("@ledgerhq/device-management-kit", () => ({
	DeviceManagementKitBuilder: class {
		addTransport() {
			return this;
		}

		build() {
			return dmk;
		}
	},
}));

vi.mock("@ledgerhq/device-transport-kit-web-hid", () => ({ webHidTransportFactory: vi.fn() }));

const LEDGER_VENDOR_ID = 0x2c97;

const discoveredDevice = {
	deviceModel: { id: "model-id", model: "nanoX", name: "Ledger Nano X" },
	id: "device-1",
	name: "Ledger Nano X",
	transport: "WEB-HID",
};

const mockGrantedDevices = (devices: Array<{ vendorId: number }>) => {
	Object.defineProperty(window.navigator, "hid", {
		configurable: true,
		value: { getDevices: vi.fn().mockResolvedValue(devices) },
	});
};

const listenOnce = () =>
	new Promise((resolve, reject) => {
		WebHidTransport.listen({ complete: vi.fn(), error: reject, next: resolve });
	});

describe("LedgerTransportFactory", () => {
	beforeEach(() => {
		for (const mock of Object.values(dmk)) {
			mock.mockReset();
		}

		dmk.listConnectedDevices.mockReturnValue([]);
		mockGrantedDevices([]);
	});

	afterAll(() => {
		Object.defineProperty(window.navigator, "hid", { configurable: true, value: undefined });
	});

	it("should return the web hid transport when supported", async () => {
		dmk.isEnvironmentSupported.mockReturnValue(true);

		await expect(new LedgerTransportFactory().supportedTransport()).resolves.toBe(WebHidTransport);
	});

	it("should throw when web hid is not supported", async () => {
		dmk.isEnvironmentSupported.mockReturnValue(false);

		await expect(new LedgerTransportFactory().supportedTransport()).rejects.toThrow(
			"No transports appear to be supported.",
		);
	});

	it("should throw when the support check fails", async () => {
		dmk.isEnvironmentSupported.mockImplementation(() => {
			throw new Error("unsupported");
		});

		await expect(new LedgerTransportFactory().supportedTransport()).rejects.toThrow(
			"No transports appear to be supported.",
		);
	});

	it("should list connected devices and close their sessions", async () => {
		dmk.listConnectedDevices.mockReturnValue([{ sessionId: "session-1" }]);

		const [device] = await WebHidTransport.list();
		await device.close();

		expect(dmk.disconnect).toHaveBeenCalledWith({ sessionId: "session-1" });
	});

	it("should emit a granted device without prompting", async () => {
		mockGrantedDevices([{ vendorId: LEDGER_VENDOR_ID }]);
		dmk.listenToAvailableDevices.mockReturnValue(of([], [discoveredDevice]));

		await expect(listenOnce()).resolves.toStrictEqual({
			descriptor: "device-1",
			deviceModel: { id: "nanoX", productName: "Ledger Nano X" },
			type: "add",
		});

		expect(dmk.startDiscovering).not.toHaveBeenCalled();
	});

	it("should prompt for a device when none was granted", async () => {
		mockGrantedDevices([{ vendorId: 0x1234 }]);
		dmk.startDiscovering.mockReturnValue(of(discoveredDevice));

		await expect(listenOnce()).resolves.toMatchObject({ descriptor: "device-1", type: "add" });

		expect(dmk.listenToAvailableDevices).not.toHaveBeenCalled();
	});

	it("should forward discovery errors", async () => {
		dmk.startDiscovering.mockReturnValue(throwError(() => new Error("No selected device")));

		await expect(listenOnce()).rejects.toThrow("No selected device");
	});

	it("should not emit after unsubscribing", async () => {
		dmk.startDiscovering.mockReturnValue(of(discoveredDevice));

		const observer = { complete: vi.fn(), error: vi.fn(), next: vi.fn() };
		WebHidTransport.listen(observer).unsubscribe();

		await new Promise((resolve) => setTimeout(resolve, 0));

		expect(observer.next).not.toHaveBeenCalled();
		expect(observer.error).not.toHaveBeenCalled();
	});

	it("should not forward errors after unsubscribing", async () => {
		dmk.startDiscovering.mockReturnValue(throwError(() => new Error("No selected device")));

		const observer = { complete: vi.fn(), error: vi.fn(), next: vi.fn() };
		WebHidTransport.listen(observer).unsubscribe();

		await new Promise((resolve) => setTimeout(resolve, 0));

		expect(observer.error).not.toHaveBeenCalled();
	});

	it("should reuse an existing session", async () => {
		dmk.listConnectedDevices.mockReturnValue([{ sessionId: "session-1" }]);

		await expect(WebHidTransport.openConnected()).resolves.toBeInstanceOf(DeviceManagementKitTransport);

		expect(dmk.connect).not.toHaveBeenCalled();
	});

	it("should return null when no device was granted", async () => {
		await expect(WebHidTransport.openConnected()).resolves.toBeNull();
	});

	it("should return null when web hid is unavailable", async () => {
		Object.defineProperty(window.navigator, "hid", { configurable: true, value: undefined });

		await expect(WebHidTransport.openConnected()).resolves.toBeNull();
	});

	it("should connect to a granted device", async () => {
		mockGrantedDevices([{ vendorId: LEDGER_VENDOR_ID }]);
		dmk.listenToAvailableDevices.mockReturnValue(of([discoveredDevice]));
		dmk.connect.mockResolvedValue("session-2");

		await expect(WebHidTransport.openConnected()).resolves.toBeInstanceOf(DeviceManagementKitTransport);

		expect(dmk.connect).toHaveBeenCalledWith({
			device: discoveredDevice,
			sessionRefresherOptions: { isRefresherDisabled: true },
		});
	});

	it("should exchange apdus through the device session", async () => {
		dmk.sendApdu.mockResolvedValue({
			data: new Uint8Array([0x01, 0x02]),
			statusCode: new Uint8Array([0x90, 0x00]),
		});

		const transport = new DeviceManagementKitTransport("session-1");
		const response = await transport.exchange(Buffer.from("e0010000", "hex"));

		expect(dmk.sendApdu).toHaveBeenCalledWith({
			apdu: new Uint8Array([0xe0, 0x01, 0x00, 0x00]),
			sessionId: "session-1",
		});
		expect(response.toString("hex")).toBe("01029000");
	});

	it("should disconnect the session on close and ignore failures", async () => {
		dmk.disconnect.mockRejectedValueOnce(new Error("already closed"));

		const transport = new DeviceManagementKitTransport("session-1");

		await expect(transport.close()).resolves.toBeUndefined();

		expect(dmk.disconnect).toHaveBeenCalledWith({ sessionId: "session-1" });
	});
});
