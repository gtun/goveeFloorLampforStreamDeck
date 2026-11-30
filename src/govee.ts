// Govee LAN API client (https://app-h5.govee.com/user-manual/wlan-guide).
// Commands go to <device ip>:4003 over UDP. Devices answer status queries on our port 4002, and
// answer discovery scans (sent to multicast 239.255.255.250:4001) to 239.255.255.250:4002.
// No cloud, no API key: the only requirement is "LAN Control" switched on for the device in the Govee app.
import dgram from "node:dgram";
import os from "node:os";
import type { Rgb } from "./color.js";

export interface GoveeStatus {
	on: boolean;
	brightness: number;
	color: Rgb;
	kelvin: number;
}

export interface GoveeDevice {
	ip: string;
	device: string;
	sku: string;
}

export interface GoveeLanOptions {
	listenPort?: number;
	commandPort?: number;
	scanPort?: number;
	scanAddress?: string;
	log?: (msg: string) => void;
}

type Waiter<T> = (value: T) => void;

export class GoveeLan {
	readonly opts: Required<GoveeLanOptions>;
	/** False when port 4002 couldn't be bound: commands still work, but status and discovery won't. */
	listening = false;
	#socket?: dgram.Socket;
	#ready?: Promise<void>;
	#statusWaiters = new Map<string, Waiter<GoveeStatus>[]>();
	#scanListeners = new Set<Waiter<GoveeDevice>>();

	constructor(opts: GoveeLanOptions = {}) {
		this.opts = {
			listenPort: 4002,
			commandPort: 4003,
			scanPort: 4001,
			scanAddress: "239.255.255.250",
			log: () => {},
			...opts,
		};
	}

	start(): Promise<void> {
		this.#ready ??= this.#bind(this.opts.listenPort).catch((err: Error) => {
			this.opts.log(`Could not listen on UDP ${this.opts.listenPort} (${err.message}); lamp status and discovery are unavailable, commands still work.`);
			return this.#bind(0);
		});
		return this.#ready;
	}

	#bind(port: number): Promise<void> {
		return new Promise((resolve, reject) => {
			const sock = dgram.createSocket({ type: "udp4", reuseAddr: true });
			const onError = (err: Error) => {
				sock.close();
				reject(err);
			};
			sock.once("error", onError);
			sock.on("message", (buf, rinfo) => this.#onMessage(buf, rinfo.address));
			sock.bind(port, () => {
				sock.off("error", onError);
				sock.on("error", (err) => this.opts.log(`UDP error: ${err.message}`));
				this.listening = port !== 0;
				if (this.listening && isMulticast(this.opts.scanAddress)) {
					for (const addr of lanAddresses()) {
						try {
							sock.addMembership(this.opts.scanAddress, addr);
						} catch {
							/* interface doesn't do multicast (VPN etc.) */
						}
					}
				}
				this.#socket = sock;
				resolve();
			});
		});
	}

	close() {
		this.#socket?.close();
		this.#socket = undefined;
		this.#ready = undefined;
		this.listening = false;
	}

	async send(ip: string, cmd: string, data: Record<string, unknown>): Promise<void> {
		await this.start();
		const msg = Buffer.from(JSON.stringify({ msg: { cmd, data } }));
		await new Promise<void>((resolve, reject) => this.#socket!.send(msg, this.opts.commandPort, ip, (err) => (err ? reject(err) : resolve())));
	}

	turn(ip: string, on: boolean) {
		return this.send(ip, "turn", { value: on ? 1 : 0 });
	}

	brightness(ip: string, percent: number) {
		return this.send(ip, "brightness", { value: Math.round(Math.max(1, Math.min(100, percent))) });
	}

	/**
	 * Solid color. Sent two ways: the documented `colorwk` command, and the same thing as a raw
	 * Bluetooth-protocol packet via `ptReal`. Newer firmware (e.g. the H6076 floor lamp) ignores
	 * `colorwk` but obeys `ptReal`; older devices do the opposite. Each ignores the one it doesn't know.
	 */
	async color(ip: string, rgb: Rgb) {
		await this.send(ip, "colorwk", { color: rgb, colorTemInKelvin: 0 });
		await this.ptReal(ip, [colorPacket(rgb, 0, { r: 0, g: 0, b: 0 })]);
	}

	/** White light at a color temperature; `hint` is the matching RGB, which some firmware uses. */
	async whiteKelvin(ip: string, kelvin: number, hint: Rgb) {
		const k = Math.round(kelvin);
		await this.send(ip, "colorwk", { color: hint, colorTemInKelvin: k });
		await this.ptReal(ip, [colorPacket({ r: 255, g: 255, b: 255 }, k, hint)]);
	}

	/** Raw 20-byte Govee BLE packets, tunneled over the LAN. */
	ptReal(ip: string, packets: Buffer[]) {
		return this.send(ip, "ptReal", { command: packets.map((p) => p.toString("base64")) });
	}

	/** Resolves with the device's state, or null if it doesn't answer in time. */
	async status(ip: string, timeoutMs = 1500): Promise<GoveeStatus | null> {
		await this.start();
		if (!this.listening) return null;
		return new Promise((resolve) => {
			const waiters = this.#statusWaiters.get(ip) ?? [];
			const done: Waiter<GoveeStatus | null> = (s) => {
				clearTimeout(timer);
				const list = this.#statusWaiters.get(ip);
				if (list) {
					const i = list.indexOf(done);
					if (i >= 0) list.splice(i, 1);
					if (!list.length) this.#statusWaiters.delete(ip);
				}
				resolve(s);
			};
			const timer = setTimeout(() => done(null), timeoutMs);
			waiters.push(done);
			this.#statusWaiters.set(ip, waiters);
			this.send(ip, "devStatus", {}).catch(() => done(null));
		});
	}

	/** Multicast discovery. Sent out of every LAN interface so Tailscale/VPN adapters don't swallow it. */
	async scan(timeoutMs = 2500): Promise<GoveeDevice[]> {
		await this.start();
		if (!this.listening) return [];
		const found = new Map<string, GoveeDevice>();
		const listener = (d: GoveeDevice) => found.set(d.ip, d);
		this.#scanListeners.add(listener);
		const msg = Buffer.from(JSON.stringify({ msg: { cmd: "scan", data: { account_topic: "reserve" } } }));
		const sock = this.#socket!;
		const sendOnce = () => new Promise<void>((r) => sock.send(msg, this.opts.scanPort, this.opts.scanAddress, () => r()));
		if (isMulticast(this.opts.scanAddress)) {
			for (const addr of lanAddresses()) {
				try {
					sock.setMulticastInterface(addr);
					await sendOnce();
				} catch {
					/* skip interfaces that refuse multicast */
				}
			}
		} else {
			await sendOnce();
		}
		await new Promise((r) => setTimeout(r, timeoutMs));
		this.#scanListeners.delete(listener);
		return [...found.values()].sort((a, b) => a.ip.localeCompare(b.ip, undefined, { numeric: true }));
	}

	#onMessage(buf: Buffer, from: string) {
		let msg: { cmd?: string; data?: Record<string, any> };
		try {
			msg = JSON.parse(buf.toString()).msg;
		} catch {
			return;
		}
		if (!msg?.data) return;
		if (msg.cmd === "devStatus") {
			const d = msg.data;
			const status: GoveeStatus = {
				on: Number(d.onOff) === 1,
				brightness: Number(d.brightness) || 0,
				color: { r: Number(d.color?.r) || 0, g: Number(d.color?.g) || 0, b: Number(d.color?.b) || 0 },
				kelvin: Number(d.colorTemInKelvin) || 0,
			};
			for (const w of [...(this.#statusWaiters.get(from) ?? [])]) w(status);
		} else if (msg.cmd === "scan") {
			const d = msg.data;
			const dev: GoveeDevice = { ip: String(d.ip || from), device: String(d.device ?? ""), sku: String(d.sku ?? "") };
			for (const l of this.#scanListeners) l(dev);
		}
	}
}

/** 20-byte BLE packet: bytes, zero padding, then an XOR checksum of the first 19 bytes. */
export function blePacket(bytes: number[]): Buffer {
	const b = Buffer.alloc(20);
	bytes.slice(0, 19).forEach((v, i) => (b[i] = v & 0xff));
	let x = 0;
	for (let i = 0; i < 19; i++) x ^= b[i];
	b[19] = x;
	return b;
}

/** "Set color" (33 05 15 01) for every segment: RGB, Kelvin (0 for color), white RGB, segment mask. */
export function colorPacket(rgb: Rgb, kelvin: number, white: Rgb): Buffer {
	return blePacket([0x33, 0x05, 0x15, 0x01, rgb.r, rgb.g, rgb.b, (kelvin >> 8) & 0xff, kelvin & 0xff, white.r, white.g, white.b, 0xff, 0xff]);
}

function isMulticast(addr: string) {
	const first = Number(addr.split(".")[0]);
	return first >= 224 && first <= 239;
}

/** IPv4 addresses of real LAN interfaces (skips loopback, Tailscale's 100.64/10 CGNAT range and link-local). */
export function lanAddresses(): string[] {
	const out: string[] = [];
	for (const list of Object.values(os.networkInterfaces())) {
		for (const a of list ?? []) {
			if (a.family !== "IPv4" || a.internal) continue;
			const [o1, o2] = a.address.split(".").map(Number);
			if (o1 === 169 && o2 === 254) continue;
			if (o1 === 100 && o2 >= 64 && o2 <= 127) continue;
			out.push(a.address);
		}
	}
	return out;
}
