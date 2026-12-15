import {
	type DeviceManagementKit,
	DeviceManagementKitBuilder,
	type DeviceSessionId,
	type DiscoveredDevice,
} from "@ledgerhq/device-management-kit";
import { webHidTransportFactory } from "@ledgerhq/device-transport-kit-web-hid";
import Transport, { type Observer, type Subscription } from "@ledgerhq/hw-transport";
import { filter, firstValueFrom, timeout } from "rxjs";

const LEDGER_VENDOR_ID = 0x2c97;
const AVAILABLE_DEVICES_TIMEOUT = 5000;

interface LedgerDescriptorEvent {
	type: "add";
	descriptor: string;
	deviceModel: { id: string; productName: string };
}

type HidNavigator = Navigator & {
	hid?: { getDevices: () => Promise<Array<{ vendorId: number }>> };
};

let deviceManagementKit: DeviceManagementKit | undefined;

const getDeviceManagementKit = (): DeviceManagementKit => {
	deviceManagementKit ??= new DeviceManagementKitBuilder().addTransport(webHidTransportFactory).build();

	return deviceManagementKit;
};

const hasGrantedDevices = async (): Promise<boolean> => {
	const devices = (await (navigator as HidNavigator).hid?.getDevices()) ?? [];

	return devices.some(({ vendorId }) => vendorId === LEDGER_VENDOR_ID);
};

const findGrantedDevice = async (): Promise<DiscoveredDevice | undefined> => {
	if (!(await hasGrantedDevices())) {
		return undefined;
	}

	const devices = await firstValueFrom(
		getDeviceManagementKit()
			.listenToAvailableDevices({})
			.pipe(
				filter((availableDevices) => availableDevices.length > 0),
				timeout({ first: AVAILABLE_DEVICES_TIMEOUT }),
			),
	);

	return devices[0];
};

const requestDevice = async (): Promise<DiscoveredDevice> =>
	(await findGrantedDevice()) ?? (await firstValueFrom(getDeviceManagementKit().startDiscovering({})));

const toDescriptorEvent = (device: DiscoveredDevice): LedgerDescriptorEvent => ({
	descriptor: device.id,
	deviceModel: {
		id: device.deviceModel.model,
		productName: device.deviceModel.name,
	},
	type: "add",
});

export class DeviceManagementKitTransport extends Transport {
	readonly #sessionId: DeviceSessionId;

	public constructor(sessionId: DeviceSessionId) {
		super();
		this.#sessionId = sessionId;
	}

	public override async exchange(apdu: Buffer): Promise<Buffer> {
		const response = await getDeviceManagementKit().sendApdu({
			apdu: new Uint8Array(apdu),
			sessionId: this.#sessionId,
		});

		return Buffer.concat([Buffer.from(response.data), Buffer.from(response.statusCode)]);
	}

	public override async close(): Promise<void> {
		try {
			await getDeviceManagementKit().disconnect({ sessionId: this.#sessionId });
		} catch {
			// Session is already closed.
		}
	}
}

export const WebHidTransport = {
	isSupported: async (): Promise<boolean> => getDeviceManagementKit().isEnvironmentSupported(),

	list: async (): Promise<Array<{ close: () => Promise<void> }>> =>
		getDeviceManagementKit()
			.listConnectedDevices()
			.map(({ sessionId }) => ({
				close: () => getDeviceManagementKit().disconnect({ sessionId }),
			})),

	// Must be called in the context of a UI click, as it may trigger the native permission dialog.
	listen: (observer: Observer<LedgerDescriptorEvent>): Subscription => {
		let isUnsubscribed = false;

		requestDevice().then(
			(device) => {
				if (!isUnsubscribed) {
					observer.next(toDescriptorEvent(device));
					observer.complete();
				}
			},
			(error) => {
				if (!isUnsubscribed) {
					observer.error(error);
				}
			},
		);

		return {
			unsubscribe: () => {
				isUnsubscribed = true;
			},
		};
	},

	openConnected: async (): Promise<DeviceManagementKitTransport | null> => {
		const dmk = getDeviceManagementKit();
		const [connectedDevice] = dmk.listConnectedDevices();

		if (connectedDevice) {
			return new DeviceManagementKitTransport(connectedDevice.sessionId);
		}

		const device = await findGrantedDevice();

		if (!device) {
			return null;
		}

		// The refresher polls the device in the background, which would interleave with multi-APDU flows of hw-app-eth.
		const sessionId = await dmk.connect({ device, sessionRefresherOptions: { isRefresherDisabled: true } });

		return new DeviceManagementKitTransport(sessionId);
	},
};

export class LedgerTransportFactory {
	public async supportedTransport(): Promise<typeof WebHidTransport> {
		if (await this.#supportsHID()) {
			return WebHidTransport;
		}

		throw new Error("No transports appear to be supported.");
	}

	async #supportsHID(): Promise<boolean> {
		try {
			return await WebHidTransport.isSupported();
		} catch {
			return false;
		}
	}
}
