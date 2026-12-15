// A stand-in Govee light that speaks the LAN protocol on loopback, for tests without real hardware.
import dgram from "node:dgram";

// firmware "new" mimics the H6076: ignores colorwk, obeys ptReal (33 05 15 01 …) color packets, and keeps
// reporting the color it had before (state.color/colorTemInKelvin) while `actual` holds what it shows.
export async function fakeGovee({ commandPort, replyPort, scanPort, firmware = "old" }) {
	const state = { onOff: 1, brightness: 50, color: { r: 255, g: 255, b: 255 }, colorTemInKelvin: 4000 };
	const actual = { color: { ...state.color }, kelvin: 4000 };
	const received = [];
	const cmd = dgram.createSocket({ type: "udp4", reuseAddr: true });
	const scan = dgram.createSocket({ type: "udp4", reuseAddr: true });
	const reply = (msg) => cmd.send(JSON.stringify({ msg }), replyPort, "127.0.0.1");

	cmd.on("message", (buf) => {
		const { msg } = JSON.parse(buf.toString());
		received.push(msg);
		if (msg.cmd === "turn") state.onOff = msg.data.value;
		else if (msg.cmd === "brightness") state.brightness = msg.data.value;
		else if (msg.cmd === "colorwk" && firmware === "old") {
			state.color = msg.data.color;
			state.colorTemInKelvin = msg.data.colorTemInKelvin;
			Object.assign(actual, { color: msg.data.color, kelvin: msg.data.colorTemInKelvin });
		} else if (msg.cmd === "ptReal" && firmware === "new") {
			for (const b64 of msg.data.command) {
				const b = Buffer.from(b64, "base64");
				let x = 0;
				for (let i = 0; i < 19; i++) x ^= b[i];
				if (b.length !== 20 || b[19] !== x) throw new Error("bad checksum");
				if (b[0] === 0x33 && b[1] === 0x05 && b[2] === 0x15 && b[3] === 0x01)
					Object.assign(actual, { color: { r: b[4], g: b[5], b: b[6] }, kelvin: (b[7] << 8) | b[8], scene: null });
				else if (b[0] === 0x33 && b[1] === 0x05 && b[2] === 0x04) actual.scene = b[3] | (b[4] << 8);
			}
		} else if (msg.cmd === "devStatus") reply({ cmd: "devStatus", data: { ...state } });
	});
	scan.on("message", () => reply({ cmd: "scan", data: { ip: "127.0.0.1", device: "AA:BB:CC:DD:EE:FF:11:22", sku: "H6076" } }));

	await new Promise((r) => cmd.bind(commandPort, "127.0.0.1", r));
	await new Promise((r) => scan.bind(scanPort, "127.0.0.1", r));
	return {
		state,
		actual,
		received,
		close() {
			cmd.close();
			scan.close();
		},
	};
}
