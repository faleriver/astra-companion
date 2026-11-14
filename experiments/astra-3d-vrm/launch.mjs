import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const electron='/home/s/Projects/astra-companion/apps/desktop/node_modules/electron/dist/electron';
const env={...process.env};delete env.ELECTRON_RUN_AS_NODE;
const child=spawn(electron,[fileURLToPath(new URL('./main.cjs',import.meta.url)),...process.argv.slice(2)],{stdio:'inherit',env});
child.on('exit',code=>process.exit(code??1));
