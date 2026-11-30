import commonjs from "@rollup/plugin-commonjs";
import nodeResolve from "@rollup/plugin-node-resolve";
import terser from "@rollup/plugin-terser";
import typescript from "@rollup/plugin-typescript";

const isWatching = !!process.env.ROLLUP_WATCH;
const sdPlugin = "com.gtun.goveelan.sdPlugin";

const plugins = () => [
	typescript({ noEmit: false, outDir: undefined }),
	nodeResolve({ browser: false, exportConditions: ["node"], preferBuiltins: true }),
	commonjs(),
];

/** @type {import('rollup').RollupOptions[]} */
export default [
	{
		input: "src/plugin.ts",
		output: { file: `${sdPlugin}/bin/plugin.js`, sourcemap: isWatching },
		plugins: [
			{
				name: "watch-externals",
				buildStart() {
					this.addWatchFile(`${sdPlugin}/manifest.json`);
				},
			},
			...plugins(),
			!isWatching && terser(),
			{
				name: "emit-module-package-file",
				generateBundle() {
					this.emitFile({ fileName: "package.json", source: `{ "type": "module" }`, type: "asset" });
				},
			},
		],
	},
	{
		// Pure logic (Govee LAN client, lamp state, rendering) as a plain module for the tests.
		input: "src/lib.ts",
		output: { file: "dist/lib.mjs" },
		plugins: plugins(),
	},
];
